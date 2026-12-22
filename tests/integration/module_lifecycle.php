<?php
declare(strict_types=1);

/**
 * The module's lifecycle through Omeka's own module manager. Each step runs
 * in its own process, as each admin request does: Omeka loads the classes of
 * the modules that are active when it boots and of no others, so uninstalling
 * a deactivated module runs Module.php alone. Up to v2.19.1 that was a fatal
 * error, and no single-process test could see it.
 *
 * Leaves the module as it found it: installed, active, its setting restored.
 */
// A warning or a deprecation the module raises fails the run, not just prints.
require dirname(__DIR__) . '/lib/strict-errors.php';

if (isset($argv[1])) {
    require rtrim((string) getenv('OMEKA_PATH'), '/\\') . '/bootstrap.php';
    $application = \Omeka\Mvc\Application::init(require OMEKA_PATH . '/application/config/application.config.php');
    $services = $application->getServiceManager();
    $manager = $services->get('Omeka\ModuleManager');
    $settings = $services->get('Omeka\Settings');
    $module = $manager->getModule('IwacVisualizations');
    // The manager asks the ACL, so the step needs an identity Omeka can read
    // back from the database: a user made for it and removed after it.
    $entityManager = $services->get('Omeka\EntityManager');
    $admin = new \Omeka\Entity\User();
    $admin->setEmail('module-lifecycle@example.org');
    $admin->setName('Module lifecycle');
    $admin->setRole('global_admin');
    $admin->setIsActive(true);
    $entityManager->persist($admin);
    $entityManager->flush();
    $services->get('Omeka\AuthenticationService')->getStorage()->write($admin);
    try {
        if ($argv[1] === 'set') {
            $settings->set('iwacvis_last_sync', json_decode($argv[2], true));
        } elseif ($argv[1] === 'age') {
            $services->get('Omeka\Connection')->update('module', ['version' => '2.0.0'], ['id' => 'IwacVisualizations']);
        } elseif ($argv[1] !== 'show') {
            $manager->{$argv[1]}($module);
        }
    } finally {
        $services->get('Omeka\AuthenticationService')->clearIdentity();
        $services->get('Omeka\Connection')->delete('user', ['email' => 'module-lifecycle@example.org']);
    }
    echo json_encode([$module->getState(), $settings->get('iwacvis_last_sync'),
        $services->get('Omeka\BlockLayoutManager')->has('iwac-timeline')]);
    exit;
}

$step = static function (string ...$arguments): array {
    $process = proc_open(array_merge([PHP_BINARY, __FILE__], $arguments), [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
    $output = stream_get_contents($pipes[1]);
    $errors = stream_get_contents($pipes[2]);
    $status = proc_close($process);
    $answer = json_decode((string) $output, true);
    if ($status !== 0 || !is_array($answer)) {
        fwrite(STDERR, 'the module could not ' . $arguments[0] . ': ' . trim($errors . $output) . "\n");
        exit(1);
    }
    return $answer;
};

[$state, $setting] = $step('show');
if ($state !== 'active') {
    fwrite(STDERR, "The module must be installed and active before this test.\n");
    exit(2);
}
$step('set', '{"generation":"","tag":"lifecycle"}');
$step('deactivate');
$deactivated = $step('show');
$step('uninstall');
$uninstalled = $step('show');
$step('install');
$installed = $step('show');
$step('age');
$aged = $step('show');
$step('upgrade');
$upgraded = $step('show');
$step('set', json_encode($setting));
$expected = [
    'deactivated' => [$deactivated, ['not_active', ['generation' => '', 'tag' => 'lifecycle'], false]],
    'uninstalled' => [$uninstalled, ['not_installed', null, false]],
    'installed again' => [$installed, ['active', null, true]],
    'files newer than the database' => [$aged, ['needs_upgrade', null, false]],
    'upgraded' => [$upgraded, ['active', null, true]],
];
$failed = false;
foreach ($expected as $when => [$got, $want]) {
    if ($got !== $want) {
        fwrite(STDERR, "$when: [state, setting, blocks offered] is " . json_encode($got) . ', not ' . json_encode($want) . "\n");
        $failed = true;
    }
}
if ($failed) {
    exit(1);
}
echo "Module lifecycle: deactivated, uninstalled, installed and upgraded.\n";
