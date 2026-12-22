<?php
declare(strict_types=1);

namespace IwacVisualizations\Job;

use Omeka\Job\AbstractJob;
use IwacVisualizations\Data\Deployment;
use IwacVisualizations\Data\Manifest;
use ZipArchive;

/**
 * Pull the precomputed visualisation data into the Omeka file store.
 *
 * Python generators publish immutable archives in GitHub Actions. This job
 * verifies and stages an archive, publishes a content-addressed directory,
 * then activates it through one Omeka setting. Existing readers retain their
 * generation URLs; failed imports leave the active setting unchanged.
 *
 * Runs under Omeka's default PhpCli dispatch strategy (a detached CLI
 * process), so it resolves everything from the service locator and never
 * touches view helpers / the HTTP request context.
 */
class SyncData extends AbstractJob
{
    /** Subdirectory of the Omeka file store; web-served at {basePath}/files/iwac-visualizations/. */
    const STORE_SUBDIR = Deployment::STORE_SUBDIR;

    /** Release asset filename produced by .github/workflows/regenerate-data.yml. */
    const ASSET_NAME = 'iwac-data.zip';

    /** The `sha256sum` sidecar the same workflow publishes beside the archive. */
    const CHECKSUM_SUFFIX = '.sha256';

    /** Base for the repository's release downloads. */
    const RELEASE_BASE = 'https://github.com/fmadore/IwacVisualizations/releases/download/';

    /**
     * What a release tag may look like before it is spliced into the
     * download URL: one path segment of URL-unreserved characters, starting
     * and ending with a letter or digit, and never `..` (see isValidTag()).
     *
     * Not just the `data-build-<run>-<attempt>` shape the pointer names:
     * regenerate-data.yml also publishes a versioned snapshot under any tag
     * an operator types into its `tag` input, and the admin form's override
     * exists to pull exactly those — and to roll back to an older
     * `data-build-*`. `data` itself (the moving pointer release) matches.
     */
    const TAG_PATTERN = '/^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,98}[A-Za-z0-9])?$/D';

    /**
     * The entry checked for before extraction — guards against a
     * 404-HTML-as-zip or a truncation. The manifest, because nothing can be
     * published without it: it names and hashes every other entry.
     */
    const MANIFEST_ENTRY = 'manifest.json';

    /**
     * The aggregate every archive must carry (`Manifest::validate()` refuses
     * one without it), and the file the store root keeps a copy of for the
     * theme banner (`Deployment::publishRootSnapshot()`).
     */
    const MARKER_ENTRY = Deployment::ROOT_SNAPSHOT;

    /**
     * Extraction ceilings. The December 2026 bundle is ~27k entries and
     * ~760 MB expanded, and it grows with the collection, so a pull past
     * CEILING_WARNING of either logs it and the admin page repeats it: a
     * limit nobody saw coming would one day refuse a good archive.
     */
    const MAX_ARCHIVE_ENTRIES = 50000;
    const MAX_ENTRY_BYTES = 536870912;       // 512 MB for one expanded entry
    const MAX_EXTRACTED_BYTES = 2147483648;  // 2 GB expanded in total

    /** The share of a ceiling past which nearCeiling() speaks up. */
    const CEILING_WARNING = 0.8;

    /** How long to wait before the one retry of a failed download, in seconds. */
    const RETRY_DELAY = 5;

    /** Global setting holding the last successful sync (generation/time/count/bytes/tag…). */
    const SETTING_LAST_SYNC = Deployment::SETTING_LAST_SYNC;

    public function perform()
    {
        $services = $this->getServiceLocator();
        $logger   = $services->get('Omeka\Logger');

        if (!extension_loaded('zip')) {
            $logger->err('IWAC data sync: the PHP "zip" extension is not installed; cannot unpack the archive.');
            throw new \RuntimeException('Required PHP extension "zip" is missing.');
        }

        $settings   = $services->get('Omeka\Settings');
        // One instance for the whole run: the live root, its work sibling
        // (same filesystem ⇒ atomic rename()) and the lock all derive from it,
        // the same way the admin controller derives them.
        $deployment = $this->deploymentFor($services->get('Omeka\File\Store'));
        $workRoot   = $deployment->workDir();
        if (!is_dir($workRoot) && !@mkdir($workRoot, 0775, true) && !is_dir($workRoot)) {
            throw new \RuntimeException('Could not create work directory: ' . $workRoot);
        }
        // The work root sits beside the live tree under `files/`, which the
        // web server serves: downloads and staging trees must not be.
        $deployment->protectWorkDir();

        $jobId       = (int) $this->job->getId();
        $lockPath    = $deployment->lockPath();
        $zipPath     = $workRoot . '/download-' . $jobId . '.zip';
        $sidecarPath = $zipPath . self::CHECKSUM_SUFFIX;
        $stageDir    = $workRoot . '/stage-' . $jobId;

        // Concurrency guard: a non-blocking exclusive lock. The controller also
        // refuses to dispatch when a sync is running; this covers the residual race.
        $lock = fopen($lockPath, 'c');
        if ($lock === false) {
            throw new \RuntimeException('Could not open lock file: ' . $lockPath);
        }
        if (!flock($lock, LOCK_EX | LOCK_NB)) {
            fclose($lock);
            $logger->warn('IWAC data sync: another sync is already running — aborting.');
            return;
        }

        $tag = trim((string) $this->getArg('tag', ''));

        try {
            $deployment->recover();
            // Sweep whatever a previous run left behind. The temp trees are
            // job-scoped and cleaned in a `finally`, which does not run on SIGKILL
            // or an OOM kill — and the cleanup only ever removed the CURRENT job's
            // siblings, so every hard-killed sync left tens of thousands of files under
            // `files/iwac-visualizations.tmp/` forever. Safe to do here: the
            // exclusive lock above means no other sync is using them.
            $swept = $this->sweepStaleWork($deployment, $jobId, $logger);
            if ($swept > 0) {
                $logger->info(sprintf(
                    'IWAC data sync: removed %d orphaned work director%s from an '
                    . 'earlier run that was killed before it could clean up.',
                    $swept,
                    $swept === 1 ? 'y' : 'ies'
                ));
            }

            if ($this->stopRequested()) {
                $logger->info('IWAC data sync: stop requested before download — aborting.');
                return;
            }

            // 1. Resolve the repository-owned release URL. Do not accept an
            // arbitrary job argument here: background-job arguments can be
            // dispatched outside this controller and would otherwise create
            // a server-side request primitive. So the tag is validated again
            // here (resolveTag(), releaseUrlForTag()), not only in the form.
            $tag = $this->resolveTag($tag, $workRoot . '/release-' . $jobId . '.json', $logger);
            $url = self::releaseUrlForTag($tag);

            // 2. The checksum is mandatory and belongs to the resolved release.
            // Fetched FIRST: it is a few bytes, and a release without a usable
            // one should fail now, not after a several-hundred-megabyte download.
            $expectedDigest = $this->fetchDigest($url . self::CHECKSUM_SUFFIX, $sidecarPath, $logger);

            // 3. Stream the archive to a temp file (GitHub asset URLs 302 → CDN).
            $logger->info(sprintf('IWAC data sync: downloading %s', $url));
            $this->download($url, $zipPath, $logger);
            $bytes = is_file($zipPath) ? (int) filesize($zipPath) : 0;
            if ($bytes <= 0) {
                throw new \RuntimeException('Downloaded archive is empty.');
            }
            $logger->info(sprintf('IWAC data sync: downloaded %.1f MB.', $bytes / 1048576));
            $this->verifyDigest($expectedDigest, $zipPath, $logger);

            // 4. Inspect + extract into a fresh staging dir (never the live dir).
            if ($this->stopRequested()) {
                $logger->info('IWAC data sync: stop requested before extract — aborting.');
                return;
            }
            $zip = new ZipArchive();
            if ($zip->open($zipPath, ZipArchive::CHECKCONS) !== true) {
                throw new \RuntimeException('Downloaded file is not a valid ZIP archive.');
            }
            $count = $zip->numFiles;
            if ($count < 1 || $zip->locateName(self::MANIFEST_ENTRY) === false) {
                $zip->close();
                throw new \RuntimeException('Archive is missing the expected entry "' . self::MANIFEST_ENTRY . '".');
            }
            if ($count > self::MAX_ARCHIVE_ENTRIES) {
                $zip->close();
                throw new \RuntimeException(sprintf(
                    'Archive contains too many entries (%d; maximum %d).',
                    $count,
                    self::MAX_ARCHIVE_ENTRIES
                ));
            }
            // The allowlist, BEFORE extraction: the manifest inside the
            // archive names every file it may contain, and anything else is
            // refused here rather than unpacked into `files/` and refused
            // afterwards by Manifest::validate() (V-15).
            try {
                $allowed = Manifest::allowedEntries(
                    (string) $zip->getFromName(self::MANIFEST_ENTRY),
                    self::MANIFEST_ENTRY
                );
            } catch (\RuntimeException $e) {
                $zip->close();
                throw $e;
            }
            // Zip-slip guard: refuse any entry whose path could escape the
            // staging dir (absolute, drive-letter, backslash, or `..`
            // segments), any Unix special file/symlink, or an implausibly
            // large expanded payload. The archive comes from this repo's own
            // release, so this is defense-in-depth — but the job writes into
            // files/, so hostile-archive hygiene is cheap.
            $expandedBytes = 0;
            for ($i = 0; $i < $count; $i++) {
                $name = (string) $zip->getNameIndex($i);
                if (!self::isSafeArchiveEntryPath($name)) {
                    $zip->close();
                    throw new \RuntimeException('Archive contains an unsafe entry path: ' . $name);
                }
                if (!Manifest::mayExtract($name, $allowed)) {
                    $zip->close();
                    throw new \RuntimeException('Archive entry is not listed in its manifest: ' . $name);
                }

                $stat = $zip->statIndex($i);
                if ($stat === false) {
                    $zip->close();
                    throw new \RuntimeException('Could not inspect archive entry: ' . $name);
                }
                $size = (int) ($stat['size'] ?? 0);
                if ($size < 0 || $size > self::MAX_ENTRY_BYTES) {
                    $zip->close();
                    throw new \RuntimeException('Archive entry is too large: ' . $name);
                }
                $expandedBytes += $size;
                if ($expandedBytes > self::MAX_EXTRACTED_BYTES) {
                    $zip->close();
                    throw new \RuntimeException('Archive expands beyond the 2 GB safety limit.');
                }

                $opsys = 0;
                $attributes = 0;
                if ($zip->getExternalAttributesIndex($i, $opsys, $attributes)
                    && $opsys === ZipArchive::OPSYS_UNIX
                    && !self::isSafeUnixArchiveAttributes($attributes)
                ) {
                    $zip->close();
                    throw new \RuntimeException(
                        'Archive contains a symlink or special-file entry: ' . $name
                    );
                }
            }
            foreach (self::nearCeiling($count, $expandedBytes) as [$message, $values]) {
                $logger->warn('IWAC data sync: ' . vsprintf($message, $values));
            }
            // Existing generations already occupy disk; reserve staging plus 10% margin.
            $free = @disk_free_space($workRoot);
            if ($free !== false && $expandedBytes > 0 && $free < $expandedBytes * 1.1) {
                $zip->close();
                throw new \RuntimeException(sprintf(
                    'Not enough free space to extract: %.1f MB available, %.1f MB needed '
                    . '(expanded size plus 10%% margin).',
                    $free / 1048576,
                    ($expandedBytes * 1.1) / 1048576
                ));
            }

            Deployment::removeTree($stageDir);
            if (!@mkdir($stageDir, 0775, true) && !is_dir($stageDir)) {
                $zip->close();
                throw new \RuntimeException('Could not create staging directory: ' . $stageDir);
            }
            if (!$zip->extractTo($stageDir)) {
                $zip->close();
                throw new \RuntimeException('Failed to extract the archive into the staging directory.');
            }
            $zip->close();
            @unlink($zipPath);
            $logger->info(sprintf('IWAC data sync: extracted %d entries.', $count));

            // 5. Validate and publish the content-addressed generation.
            if ($this->stopRequested()) {
                $logger->info('IWAC data sync: stop requested before publication.');
                return;
            }
            $generation = hash_file('sha256', $stageDir . '/' . self::MANIFEST_ENTRY);
            if (!is_string($generation)) {
                throw new \RuntimeException('Missing data manifest.');
            }
            $manifest = Manifest::validate($stageDir);
            $deployment->promote($stageDir, $generation, static function (string $damage) use ($logger) {
                $logger->warn('IWAC data sync: the copy of this build already on disk was damaged ('
                    . $damage . ') and has been replaced.');
            });

            // 6. Activate: record success for the admin status panel + the
            // client cache-buster. This setting IS the active-generation pointer.
            $last = $settings->get(self::SETTING_LAST_SYNC);
            $outgoing = (string) ($last['generation'] ?? '');
            // Pulling the active build again leaves the one before it in place.
            $rollback = $outgoing === $generation ? (string) ($last['previous'] ?? '') : $outgoing;
            $settings->set(self::SETTING_LAST_SYNC, [
                'generation' => $generation,
                'previous' => $rollback,
                'dataContract' => Manifest::contractOf($manifest),
                'time'  => gmdate('Y-m-d\TH:i:s\Z'),
                'count' => $count,
                'bytes' => $bytes,
                'expanded' => $expandedBytes,
                'tag'   => $tag,
            ]);
            // The outgoing generation stops serving now: retention counts
            // from here, not from when it was published.
            if ($outgoing !== '' && $outgoing !== $generation) {
                $deployment->retire($outgoing, time());
            }

            // 7. Refresh the root collection-overview.json the IWAC theme's
            // homepage banner reads — a cross-repo contract, see
            // Deployment::publishRootSnapshot(). Also on the idempotent
            // same-generation path, so a re-run repairs a stale or missing
            // copy. Activation has already succeeded: a failure here costs the
            // banner fresh figures, not the sync, so it warns and moves on.
            try {
                $deployment->publishRootSnapshot($generation);
            } catch (\Throwable $e) {
                $logger->warn(
                    'IWAC data sync: activated successfully; could not refresh the root '
                    . self::MARKER_ENTRY . ' the theme banner reads: ' . $e->getMessage()
                );
            }

            // 8. Retention.
            try {
                $deployment->prune([$generation, $rollback], time());
            } catch (\Throwable $e) {
                $logger->warn('IWAC data sync: activated successfully; retention cleanup failed: ' . $e->getMessage());
            }
            $logger->info('IWAC data sync: complete.');
        } finally {
            Deployment::removeTree($stageDir); // no-op once renamed into place
            if (is_file($zipPath)) {
                @unlink($zipPath);
            }
            if (is_file($sidecarPath)) {
                @unlink($sidecarPath);
            }
            flock($lock, LOCK_UN);
            fclose($lock);
            // Keep the lock inode: unlinking it permits competing locks.
        }
    }

    /**
     * Whether an admin asked this job to stop.
     *
     * `shouldStop()` re-reads the job's status every call, so a second check
     * after a long download or extraction can answer differently from the
     * first. PHPStan cannot know that and remembers the earlier `false`
     * across a stretch with no other call on `$this` — which is how the
     * check before publication came to be reported as "always false".
     *
     * @phpstan-impure
     */
    protected function stopRequested(): bool
    {
        return $this->shouldStop();
    }

    /** The data tree this job publishes into. A seam for the fixture tests. */
    protected function deploymentFor($store): Deployment
    {
        return Deployment::forStore($store);
    }

    /**
     * True when a ZIP entry is a relative forward-slash path that cannot
     * escape the staging directory. Kept public and side-effect-free so the
     * security boundary is covered by the dependency-free PHP test runner.
     */
    public static function isSafeArchiveEntryPath(string $name): bool
    {
        return $name !== ''
            && $name[0] !== '/'
            && strpos($name, "\0") === false
            && strpos($name, '\\') === false
            && !preg_match('#(?:^|/)\.\.(?:/|$)#', $name)
            && !preg_match('#^[A-Za-z]:#', $name);
    }

    /**
     * The SHA-256 a `sha256sum` sidecar declares for the archive, or null.
     *
     * Accepts only a well-formed 64-hex digest whose filename column names
     * this archive (`<hex>  iwac-data.zip`, or `*iwac-data.zip` in binary
     * mode), so an HTML error page, a truncated file or a digest for some
     * other asset can never pass as a verification. Public and pure so the
     * dependency-free PHP test runner covers the boundary.
     */
    public static function expectedDigestFromSidecar(string $contents, string $assetName = self::ASSET_NAME): ?string
    {
        foreach (preg_split('/\R/', trim($contents)) ?: [] as $line) {
            if (preg_match('/^([0-9a-f]{64})\s+\*?(\S+)\s*$/i', trim($line), $m)
                && basename($m[2]) === $assetName
            ) {
                return strtolower($m[1]);
            }
        }
        return null;
    }

    /** Whether `$tag` may name a release (TAG_PATTERN, and no `..`). */
    public static function isValidTag(string $tag): bool
    {
        return preg_match(self::TAG_PATTERN, $tag) === 1 && strpos($tag, '..') === false;
    }

    /**
     * Build the only permitted download origin for a release tag. Refuses a
     * tag isValidTag() does not accept: the pattern admits only characters
     * a URL path carries as they are, so the tag is one segment of the
     * repository's own release path and nothing else.
     */
    public static function releaseUrlForTag(string $tag): string
    {
        if (!self::isValidTag($tag)) {
            throw new \RuntimeException('Invalid data release tag.');
        }
        return self::RELEASE_BASE . $tag . '/' . self::ASSET_NAME;
    }

    /**
     * The release to pull: an explicit tag as given, once validated, or —
     * for a blank tag or the moving `data` release, which contains only a
     * pointer — the immutable pair `data/latest.json` names.
     */
    protected function resolveTag(string $tag, string $path, $logger): string
    {
        if ($tag !== '' && $tag !== 'data') {
            if (!self::isValidTag($tag)) {
                throw new \RuntimeException('Invalid data release tag.');
            }
            return $tag;
        }
        try {
            $this->download(self::RELEASE_BASE . 'data/latest.json', $path, $logger);
            return self::tagFromPointer((string) @file_get_contents($path));
        } finally {
            @unlink($path);
        }
    }

    /**
     * What a 404 means, by the file that was missing. The moving `data`
     * release holds only the `latest.json` pointer; the archive and its
     * checksum live on the immutable release the pointer (or the admin's
     * tag) names. The message used to send operators looking for
     * `iwac-data.zip` on the `data` release, where it never is.
     */
    public static function notFoundHint(string $url): string
    {
        if ($url === self::RELEASE_BASE . 'data/latest.json') {
            return ' — the `data` release has no latest.json pointer. Run the regenerate-data'
                . ' workflow to publish a build and its pointer, then retry.';
        }
        $file = substr($url, strlen(self::RELEASE_BASE));
        return ' — ' . $file . ' was not found. Check that the release exists and carries'
            . ' that file, or leave the tag blank to pull the build latest.json names.';
    }

    /**
     * The immutable `data-build-<run>-<attempt>` tag a `data/latest.json`
     * pointer names, or a RuntimeException for anything else — malformed
     * JSON, a missing key, or a tag outside the pattern the workflow writes.
     *
     * Pure, and separate from `resolveTag()`, because the fixture job
     * replaces `resolveTag()` to stay off the network — which meant the
     * parsing, the one part with a security boundary (the tag ends up in a
     * download URL), never ran under test.
     */
    public static function tagFromPointer(string $json): string
    {
        try {
            $pointer = json_decode($json, true, 16, JSON_THROW_ON_ERROR);
        } catch (\JsonException $e) {
            throw new \RuntimeException('Invalid data release pointer.', 0, $e);
        }
        $resolved = is_array($pointer) ? ($pointer['tag'] ?? '') : '';
        if (!is_string($resolved) || !preg_match('/^data-build-[0-9]+-[0-9]+$/D', $resolved)) {
            throw new \RuntimeException('Invalid data release pointer.');
        }
        return $resolved;
    }

    /**
     * Accept a Unix ZIP entry only when its mode describes a regular file,
     * directory, or carries no file-type bits. The last form is emitted by
     * some ordinary ZIP creators; explicit symlinks/devices/sockets are not.
     */
    public static function isSafeUnixArchiveAttributes(int $attributes): bool
    {
        $type = ($attributes >> 16) & 0170000;
        return $type === 0 || $type === 0100000 || $type === 0040000;
    }

    /**
     * The digest the release's checksum sidecar declares for the archive.
     * Throws when the sidecar cannot be fetched or does not name this
     * archive: an unverifiable archive is never installed. Protected for the
     * fixture tests, which supply the fixture's own digest.
     */
    protected function fetchDigest(string $sidecarUrl, string $sidecarPath, $logger): string
    {
        try {
            $this->download($sidecarUrl, $sidecarPath, $logger);
        } catch (\RuntimeException $e) {
            @unlink($sidecarPath);
            throw new \RuntimeException('Checksum could not be fetched; active data is unchanged.', 0, $e);
        }
        $expected = self::expectedDigestFromSidecar((string) @file_get_contents($sidecarPath));
        @unlink($sidecarPath);
        if ($expected === null) {
            throw new \RuntimeException(
                'The checksum sidecar is malformed; refusing to install an unverified archive.'
            );
        }
        return $expected;
    }

    /** Require the downloaded archive to match the digest `fetchDigest()` returned. */
    protected function verifyDigest(string $expected, string $zipPath, $logger): void
    {
        $actual = hash_file('sha256', $zipPath);
        if (!is_string($actual) || !hash_equals($expected, strtolower($actual))) {
            throw new \RuntimeException(
                'The archive\'s SHA-256 does not match the published checksum; nothing was installed.'
            );
        }
        $logger->info('IWAC data sync: archive SHA-256 verified.');
    }

    /**
     * One message per extraction ceiling this archive comes close to; none
     * for a comfortable one. The job logs them, the admin page translates
     * them: each is a msgid and the values it takes.
     *
     * @return list<array{0: string, 1: array}>
     */
    public static function nearCeiling(int $entries, int $expandedBytes): array
    {
        $warnings = [];
        if ($entries > self::MAX_ARCHIVE_ENTRIES * self::CEILING_WARNING) {
            $warnings[] = [
                'The data archive holds %1$d files, close to the %2$d this version of the module accepts. Upgrade the module before the archive outgrows it.', // @translate
                [$entries, self::MAX_ARCHIVE_ENTRIES],
            ];
        }
        if ($expandedBytes > self::MAX_EXTRACTED_BYTES * self::CEILING_WARNING) {
            $warnings[] = [
                'The data archive unpacks to %1$.1f GB, close to the %2$.1f GB this version of the module accepts. Upgrade the module before the archive outgrows it.', // @translate
                [$expandedBytes / 1073741824, self::MAX_EXTRACTED_BYTES / 1073741824],
            ];
        }
        return $warnings;
    }

    /**
     * The curl errors that say nothing about the file asked for, so a second
     * attempt may succeed: 6 could not resolve, 7 could not connect, 16 and
     * 92 HTTP/2 stream errors, 18 body cut short, 28 timed out, 35 TLS
     * handshake cut off, 52 empty reply, 55 and 56 send and receive errors.
     * A certificate that does not verify (60) is not one of them.
     */
    const TRANSIENT_CURL_ERRORS = [6, 7, 16, 18, 28, 35, 52, 55, 56, 92];

    /**
     * Whether a failed attempt is worth repeating: one of the errors above,
     * or a server that answered 429 or 5xx. A 404 will be a 404 again.
     */
    public static function isTransient(int $curlErrno, int $httpStatus): bool
    {
        return $httpStatus === 429 || $httpStatus >= 500
            || ($httpStatus < 400 && in_array($curlErrno, self::TRANSIENT_CURL_ERRORS, true));
    }

    /**
     * Stream a URL to a destination file, retrying once on a transient
     * failure (isTransient()). The job's one network seam — protected so the
     * fixture tests can replace it with a local copy.
     *
     * A download of this size over a CDN fails sometimes for reasons that
     * have nothing to do with the archive, and a single blip used to mean a
     * red job and a manual re-run.
     */
    protected function download(string $url, string $dest, $logger): void
    {
        try {
            $this->downloadOnce($url, $dest, $logger);
            return;
        } catch (\RuntimeException $e) {
            if (!self::isTransient($this->lastCurlErrno, $this->lastHttpStatus)) {
                throw $e;
            }
            $logger->warn(sprintf(
                'IWAC data sync: download failed (%s) — retrying once.',
                $e->getMessage()
            ));
        }
        self::discard($dest);
        $this->pauseBeforeRetry();
        $this->downloadOnce($url, $dest, $logger);
    }

    /** A server that just answered 503 needs a moment. A seam for the tests. */
    protected function pauseBeforeRetry(): void
    {
        sleep(self::RETRY_DELAY);
    }

    /** Remove a partial download — a regular file only, never a device node. */
    private static function discard(string $path): void
    {
        if (is_file($path)) {
            @unlink($path);
        }
    }

    /**
     * curl errno of the most recent attempt, so `download()` can decide.
     * Protected, with `downloadOnce()`, so the retry policy can be tested
     * against scripted failures instead of a real flaky network.
     */
    protected int $lastCurlErrno = 0;

    /** HTTP status of the most recent attempt, 0 when no response arrived. */
    protected int $lastHttpStatus = 0;

    /** One transfer attempt; records its curl errno and HTTP status. */
    protected function downloadOnce(string $url, string $dest, $logger): void
    {
        $this->lastCurlErrno = 0;
        $this->lastHttpStatus = 0;
        if (function_exists('curl_init')) {
            $fp = fopen($dest, 'wb');
            if ($fp === false) {
                throw new \RuntimeException('Could not open temp file for writing: ' . $dest);
            }
            $ch = curl_init($url);
            curl_setopt_array($ch, [
                CURLOPT_FILE           => $fp,
                CURLOPT_FOLLOWLOCATION => true,   // GitHub release asset → objects.githubusercontent.com
                CURLOPT_MAXREDIRS      => 5,
                // HTTPS only, on the first request and every redirect: a
                // redirect must never downgrade to http or reach file://,
                // ftp:// or any other scheme curl was built with.
                CURLOPT_PROTOCOLS      => CURLPROTO_HTTPS,
                CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTPS,
                CURLOPT_CONNECTTIMEOUT => 30,
                CURLOPT_TIMEOUT        => 600,
                CURLOPT_FAILONERROR    => true,   // HTTP >= 400 becomes a curl error
                CURLOPT_SSL_VERIFYPEER => true,
                CURLOPT_SSL_VERIFYHOST => 2,
                CURLOPT_USERAGENT      => 'IwacVisualizations SyncData',
            ]);
            $ok     = curl_exec($ch);
            $errNo  = curl_errno($ch);
            $this->lastCurlErrno = $errNo;
            $errMsg = curl_error($ch);
            $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
            $this->lastHttpStatus = $status;
            // No curl_close(): the CurlHandle is freed by GC when it goes out of
            // scope. curl_close() is a deprecated no-op since PHP 8.0 (warns on 8.5).
            fclose($fp);
            // Check the HTTP status first so a 4xx yields a clear message rather
            // than the cryptic "curl 22" that CURLOPT_FAILONERROR produces.
            if ($status >= 400) {
                self::discard($dest);
                $hint = $status === 404 ? self::notFoundHint($url) : '';
                throw new \RuntimeException('Download failed: HTTP ' . $status . $hint);
            }
            if ($ok === false || $errNo !== 0) {
                self::discard($dest);
                throw new \RuntimeException(sprintf('Download failed (curl %d): %s', $errNo, $errMsg ?: 'unknown error'));
            }
            return;
        }

        // No stream-wrapper fallback: PHP's http wrapper follows a redirect to
        // http:// as readily as to https://, and has no equivalent of
        // CURLOPT_REDIR_PROTOCOLS. The archive is digest-checked, but a
        // download that cannot pin the scheme is refused rather than trusted.
        throw new \RuntimeException(
            'Download failed: the PHP curl extension (ext-curl) is required to pull the data archive.'
        );
    }

    /**
     * The work-directory entries a sync creates, by kind, with the suffixes
     * each may carry. The sweep below recognises exactly these; anything
     * else under the work root is not this job's to delete.
     */
    const WORK_ENTRY_SUFFIXES = [
        'stage'    => [''],
        'old'      => [''],
        'download' => ['.zip', '.zip' . self::CHECKSUM_SUFFIX],
        'release'  => ['.json'],
    ];

    /**
     * Remove work directories and downloads left by a run that never reached
     * its `finally` — a SIGKILL, an OOM kill, a fatal restart.
     *
     * Only entries matching the job-scoped names this class creates are
     * touched, and only ones belonging to a DIFFERENT job id than the current
     * one; the work root is a sibling of the live tree and must never be
     * swept indiscriminately. The exclusive lock held by the caller is what
     * makes this safe: no other sync can be using them.
     *
     * An `old-<id>` holding a `collection-overview.json` is the backup the
     * legacy two-rename swap left, and `Deployment::recover()` can still
     * restore it — but only while no `generations/` exists, since recovery
     * stands down once one does. From then on it is unreachable, so it is
     * swept like any other orphan rather than kept forever.
     *
     * @return int how many entries were removed
     */
    private function sweepStaleWork(Deployment $deployment, int $jobId, $logger): int
    {
        $workRoot = $deployment->workDir();
        $entries = @scandir($workRoot);
        if ($entries === false) {
            return 0;
        }
        $recoverable = !is_dir($deployment->liveDir() . '/generations');
        $removed = 0;
        foreach ($entries as $entry) {
            if (!preg_match('~^(stage|old|download|release)-(\d+)(.*)$~D', $entry, $m)
                || !in_array($m[3], self::WORK_ENTRY_SUFFIXES[$m[1]], true)
            ) {
                continue;   // `.`, `..`, sync.lock, and anything not ours
            }
            if ((int) $m[2] === $jobId) {
                continue;   // this run's own, cleaned by the finally below
            }
            $path = $workRoot . '/' . $entry;
            if ($m[1] === 'old' && $recoverable && is_file($path . '/' . self::MARKER_ENTRY)) {
                continue;   // a legacy backup recover() could still restore
            }
            Deployment::removeTree($path);
            if (!file_exists($path) && !is_link($path)) {
                $removed++;
            } else {
                $logger->warn('IWAC data sync: could not remove stale work entry ' . $path);
            }
        }
        return $removed;
    }
}
