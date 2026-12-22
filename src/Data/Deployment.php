<?php
declare(strict_types=1);

namespace IwacVisualizations\Data;

/**
 * Immutable data directories; the Omeka setting is the active-generation pointer.
 *
 * One instance describes one installation's data tree: the live directory
 * the browser fetches from (`files/iwac-visualizations/`) and its work
 * sibling (`files/iwac-visualizations.tmp/`, same filesystem, so a rename
 * between them is atomic). The sync job and the admin controller both build
 * it with `forStore()`, so the two paths cannot be derived differently.
 */
class Deployment
{
    /** Subdirectory of the Omeka file store; web-served at {basePath}/files/iwac-visualizations/. */
    const STORE_SUBDIR = 'iwac-visualizations';

    /** The setting that holds the active generation: the pointer every reader follows. */
    const SETTING_LAST_SYNC = 'iwacvis_last_sync';

    /**
     * The aggregate the store root keeps a copy of, for readers outside this
     * module. See `publishRootSnapshot()`.
     */
    const ROOT_SNAPSHOT = 'collection-overview.json';

    /** The work-root directory holding the per-generation timeline caches. */
    const TIMELINE_CACHE = 'timeline-cache';

    /**
     * How many generations stay on disk beside the active one and the one
     * before it, however recent the others are. One is ~27k files and
     * ~800 MB, so days with many pulls would otherwise fill the disk long
     * before the 30-day limit removed any.
     */
    const SPARE_GENERATIONS = 2;

    /** Work-root name of a damaged generation while its replacement moves in. */
    private const DAMAGED_PREFIX = 'damaged-';

    /** @var string */
    private $live;

    public function __construct(string $live)
    {
        $this->live = rtrim($live, '/\\');
    }

    /**
     * The deployment inside an Omeka file store. Throws when the store is not
     * a local one or its directory cannot be resolved: there is nothing to
     * publish into, and nothing to read back.
     */
    public static function forStore($store): self
    {
        if (!is_object($store) || !method_exists($store, 'getLocalPath')) {
            throw new \RuntimeException('The Omeka file store is not a local directory.');
        }
        $filesRoot = rtrim((string) $store->getLocalPath(''), '/\\');
        if ($filesRoot === '' || !is_dir($filesRoot)) {
            throw new \RuntimeException('Could not resolve the Omeka files directory.');
        }
        return new self($filesRoot . '/' . self::STORE_SUBDIR);
    }

    /** The web-served data root. */
    public function liveDir(): string
    {
        return $this->live;
    }

    /** Staging, downloads and the lock: a sibling of the live root. */
    public function workDir(): string
    {
        return $this->live . '.tmp';
    }

    /**
     * Deny web access to the work root. It lives under `files/`, which the
     * web server serves, and holds the downloaded archive and the staging
     * tree before either is verified. An Apache server (the live one) obeys
     * this `.htaccess`; on another server the same denial belongs in its
     * configuration. Written once, left in place: the stale-work sweep only
     * removes the job-scoped entries it recognises.
     */
    public function protectWorkDir(): void
    {
        $file = $this->workDir() . '/.htaccess';
        if (is_file($file)) {
            return;
        }
        @file_put_contents($file, implode("\n", [
            '# Written by the IwacVisualizations data sync. This directory holds downloads',
            '# and staging trees before they are verified; nothing in it is for the web.',
            '<IfModule mod_authz_core.c>',
            '    Require all denied',
            '</IfModule>',
            '<IfModule !mod_authz_core.c>',
            '    Order allow,deny',
            '    Deny from all',
            '</IfModule>',
            '',
        ]));
    }

    /**
     * Where page renders keep the purified timelines of one generation
     * (Timeline\Catalog): inside the deny-all work root, never inside the
     * generation itself, whose files must be exactly its manifest's
     * (Manifest::validate() refuses an unlisted one, and a re-sync of the
     * same generation runs it). prune() removes it with its generation.
     */
    public function timelineCacheDir(string $generation): string
    {
        if (!self::isGeneration($generation)) {
            throw new \RuntimeException('Invalid generation digest.');
        }
        return $this->workDir() . '/' . self::TIMELINE_CACHE . '/' . $generation;
    }

    /** The permanent lock inode the job holds and the recovery control probes. */
    public function lockPath(): string
    {
        return $this->workDir() . '/sync.lock';
    }

    /** True for a well-formed generation id: its manifest's SHA-256, in lower-case hex. */
    public static function isGeneration(string $name): bool
    {
        return Manifest::isDigest($name);
    }

    public static function generationPath(?array $sync): string
    {
        $generation = $sync['generation'] ?? '';
        return is_string($generation) && self::isGeneration($generation)
            ? '/generations/' . $generation : '';
    }

    /**
     * Finish what an interrupted run left between two renames: a repair of a
     * damaged generation (replaceDamaged()), or the swap releases before
     * generations/ made.
     */
    public function recover(): void
    {
        $live = $this->live;
        foreach (glob($this->workDir() . '/' . self::DAMAGED_PREFIX . '*', GLOB_ONLYDIR) ?: [] as $aside) {
            $generation = substr(basename($aside), strlen(self::DAMAGED_PREFIX));
            if (!self::isGeneration($generation)) {
                continue;
            }
            $target = $live . '/generations/' . $generation;
            // Killed before the replacement moved in: a damaged generation
            // still serves most of its files, an absent one serves none.
            if (is_dir($target) || !$this->move($aside, $target)) {
                self::removeTree($aside);
            }
        }
        if (is_file($live . '/' . self::ROOT_SNAPSHOT) || is_dir($live . '/generations')) {
            return;
        }
        $backups = glob($this->workDir() . '/old-*', GLOB_ONLYDIR) ?: [];
        usort($backups, static fn($a, $b) => filemtime($b) <=> filemtime($a));
        foreach ($backups as $backup) {
            if (!is_file($backup . '/' . self::ROOT_SNAPSHOT)) {
                continue;
            }
            if (file_exists($live) || !$this->move($backup, $live)) {
                throw new \RuntimeException('Recovery required; preserved data at ' . $backup);
            }
            return;
        }
    }

    /**
     * Publish a verified staging tree as its generation, without moving or
     * deleting any other generation or the legacy tree.
     *
     * A generation already on disk is kept as it is when its files still
     * match its manifest. When they do not (a deleted file, a disk error, a
     * stray file from a backup tool), the staged copy replaces it: pulling
     * again is how an admin repairs an installation, and it used to be
     * refused every time, with no way out but deleting the directory by hand.
     *
     * @param callable|null $onRepair given what was wrong with the copy on disk
     */
    public function promote(string $stage, string $generation, ?callable $onRepair = null): string
    {
        if (!self::isGeneration($generation)) {
            throw new \RuntimeException('Invalid generation digest.');
        }
        $root = $this->live . '/generations';
        if (!is_dir($root) && !@mkdir($root, 0775, true) && !is_dir($root)) {
            throw new \RuntimeException('Could not create generation directory.');
        }
        $target = $root . '/' . $generation;
        if (is_dir($target)) {
            try {
                self::assertIntact($target, $generation);
            } catch (\Throwable $e) {
                $this->replaceDamaged($stage, $target, $generation);
                if ($onRepair) {
                    $onRepair($e->getMessage());
                }
            }
            touch($target);
            return $target; // Same verified archive: immutable and idempotent.
        }
        if (!$this->move($stage, $target)) {
            throw new \RuntimeException('Could not publish generation; active data is unchanged.');
        }
        touch($target);
        return $target;
    }

    /** Throws unless a directory holds exactly what its generation's manifest lists. */
    private static function assertIntact(string $directory, string $generation): void
    {
        if (@hash_file('sha256', $directory . '/manifest.json') !== $generation) {
            throw new \RuntimeException('The generation\'s manifest is missing or differs from its digest.');
        }
        Manifest::validate($directory);
    }

    /**
     * Swap a damaged generation for the staged copy of the same one.
     *
     * The damaged tree may be the one pages are reading, so nothing touches
     * it before the staged copy has been verified, and it comes back if the
     * copy cannot be moved in. recover() covers a kill between the renames.
     */
    private function replaceDamaged(string $stage, string $target, string $generation): void
    {
        self::assertIntact($stage, $generation);
        $aside = $this->workDir() . '/' . self::DAMAGED_PREFIX . $generation;
        self::removeTree($aside);
        if (!$this->move($target, $aside)) {
            throw new \RuntimeException('Could not set the damaged generation aside; active data is unchanged.');
        }
        if (!$this->move($stage, $target)) {
            throw new \RuntimeException($this->move($aside, $target)
                ? 'Could not replace the damaged generation; active data is unchanged.'
                : 'Recovery required; preserved data at ' . $aside);
        }
        self::removeTree($aside);
        // Purified from the damaged files, perhaps.
        self::removeTree($this->timelineCacheDir($generation));
    }

    /**
     * Copy the active generation's `collection-overview.json` to the store
     * root, atomically.
     *
     * PUBLISHED CROSS-REPO CONTRACT. The IWAC theme's homepage banner
     * (`helper/BannerStats.php` in IWAC-theme) reads
     * `OMEKA_PATH/files/iwac-visualizations/collection-overview.json` — the
     * ROOT path, not a generation — for its `summary` figures (newspapers,
     * references, words, pages…). Before generations, the sync wrote that
     * file in place. Since v1.66 every sync publishes only under
     * `generations/<sha256>/`, so the root copy froze at its last pre-v1.66
     * snapshot on upgraded installs and never existed on fresh ones, and the
     * banner showed stale counts or hid its cards with no error anywhere.
     * Renaming, moving or no longer writing this file breaks the theme the
     * same way; change both repositories together or not at all.
     *
     * Written to a temporary file in the same directory and renamed over the
     * old copy, so a concurrent banner read sees the old file or the new one,
     * never half of either. Only this one file is touched: the rest of a
     * legacy root tree stays where it is for pages loaded before the upgrade.
     */
    public function publishRootSnapshot(string $generation): void
    {
        if (!self::isGeneration($generation)) {
            throw new \RuntimeException('Invalid generation digest.');
        }
        $source = $this->live . '/generations/' . $generation . '/' . self::ROOT_SNAPSHOT;
        $bytes = is_file($source) ? @file_get_contents($source) : false;
        if (!is_string($bytes)) {
            throw new \RuntimeException('The active generation has no ' . self::ROOT_SNAPSHOT . '.');
        }
        $temp = $this->live . '/.' . self::ROOT_SNAPSHOT . '.' . bin2hex(random_bytes(6)) . '.tmp';
        if (@file_put_contents($temp, $bytes) !== strlen($bytes)) {
            @unlink($temp);
            throw new \RuntimeException('Could not write a temporary copy of ' . self::ROOT_SNAPSHOT . '.');
        }
        if (!$this->move($temp, $this->live . '/' . self::ROOT_SNAPSHOT)) {
            @unlink($temp);
            throw new \RuntimeException('Could not replace the root ' . self::ROOT_SNAPSHOT . '.');
        }
    }

    /**
     * Stamp a generation that has just stopped serving pages with the time it
     * stopped, so prune()'s 30 days run from its retirement.
     *
     * A generation's directory mtime is set when it is published (promote()
     * touches it), so a generation that served for 40 days looked 40 days
     * expired the moment it was replaced: the switch kept it as the
     * "previous" generation, and the next pull, seconds later, deleted it
     * under any tab still lazy-loading its chart data.
     */
    public function retire(string $generation, int $now): void
    {
        if (!self::isGeneration($generation)) {
            return;
        }
        $directory = $this->live . '/generations/' . $generation;
        if (is_dir($directory) && !is_link($directory)) {
            @touch($directory, $now);
        }
    }

    /**
     * Delete the generations nothing needs. Those in `$keep` (the active one
     * and the one before it) always stay. Of the others, the
     * SPARE_GENERATIONS retired last stay for 30 days after they stopped
     * serving (retire() stamps that time), for tabs still open on them.
     */
    public function prune(array $keep, int $now): void
    {
        $spare = [];
        foreach (glob($this->live . '/generations/*', GLOB_ONLYDIR) ?: [] as $directory) {
            $name = basename($directory);
            if (self::isGeneration($name) && !is_link($directory) && !in_array($name, $keep, true)) {
                $spare[$directory] = (int) filemtime($directory);
            }
        }
        arsort($spare);
        $rank = 0;
        foreach ($spare as $directory => $retired) {
            if (++$rank > self::SPARE_GENERATIONS || $retired < $now - 30 * 86400) {
                self::removeTree($directory);
            }
        }
        // The purified-timeline caches of generations no longer on disk.
        foreach (glob($this->workDir() . '/' . self::TIMELINE_CACHE . '/*', GLOB_ONLYDIR) ?: [] as $cache) {
            $name = basename($cache);
            if (self::isGeneration($name) && !is_dir($this->live . '/generations/' . $name)) {
                self::removeTree($cache);
            }
        }
    }

    /**
     * What the generations hold on disk, for the admin page: how many there
     * are and their size in bytes, as their manifests state it. A walk of
     * 27k files per generation is too slow for a page view; a generation
     * whose manifest cannot be read counts for 0 bytes.
     *
     * @return array{count: int, bytes: int}
     */
    public function usage(): array
    {
        $usage = ['count' => 0, 'bytes' => 0];
        foreach (glob($this->live . '/generations/*', GLOB_ONLYDIR) ?: [] as $directory) {
            if (!self::isGeneration(basename($directory))) {
                continue;
            }
            $usage['count']++;
            $manifest = json_decode((string) @file_get_contents($directory . '/manifest.json'), true);
            if (is_array($manifest)) {
                $usage['bytes'] += Manifest::contentBytes($manifest);
            }
        }
        return $usage;
    }

    /**
     * Delete a directory tree, or a single file. No-op when nothing is there.
     *
     * Never follows a symlink: a link — to a file or to a directory, at the
     * top or anywhere inside — is unlinked itself, and whatever it points at
     * is left alone. The trees this removes are archive extractions and
     * generations under `files/`, and a link planted in one must not turn a
     * cleanup into a delete somewhere else. There used to be two deleters,
     * and only one of them knew that.
     */
    public static function removeTree(string $path): void
    {
        if (is_link($path) || is_file($path)) {
            // A directory link on Windows is removed with rmdir, not unlink.
            if (!@unlink($path) && is_link($path)) {
                @rmdir($path);
            }
            return;
        }
        if (!is_dir($path)) {
            return;
        }
        $entries = @scandir($path);
        foreach ($entries === false ? [] : $entries as $entry) {
            if ($entry === '.' || $entry === '..') {
                continue;
            }
            self::removeTree($path . '/' . $entry);
        }
        @rmdir($path);
    }

    protected function move(string $from, string $to): bool
    {
        return @rename($from, $to);
    }

    /** A permanent lock inode is shared by the job and the recovery control. */
    public function isLocked(): bool
    {
        if (!is_dir($this->workDir())) {
            return false;
        }
        $handle = @fopen($this->lockPath(), 'c');
        if (!$handle) {
            return true; // Cannot prove the worker is absent.
        }
        $available = flock($handle, LOCK_EX | LOCK_NB);
        if ($available) {
            flock($handle, LOCK_UN);
        }
        fclose($handle);
        return !$available;
    }
}
