<?php
declare(strict_types=1);

/**
 * The admin data page against Omeka's own ACL, router, CSRF and plugins:
 * who may open it, and what a submitted form dispatches. The unit tests stub
 * all four, which is how a site administrator could pull data for the whole
 * installation while the module's comments said otherwise.
 */
// A warning or a deprecation the module raises fails the run, not just prints.
require dirname(__DIR__) . '/lib/strict-errors.php';
require rtrim((string) getenv('OMEKA_PATH'), '/\\') . '/bootstrap.php';

use IwacVisualizations\Data\Manifest;
use IwacVisualizations\Job\SyncData;
use Laminas\Http\PhpEnvironment\Request;
use Laminas\Http\Response;
use Laminas\Mvc\MvcEvent;
use Laminas\Stdlib\Parameters;

$application = \Omeka\Mvc\Application::init(require OMEKA_PATH . '/application/config/application.config.php');
$services = $application->getServiceManager();
$failures = [];
$checks = 0;
$check = static function (bool $condition, string $message) use (&$failures, &$checks): void {
    $checks++;
    if (!$condition) {
        $failures[] = $message;
    }
};

$entityManager = $services->get('Omeka\EntityManager');
$auth = $services->get('Omeka\AuthenticationService');
$controllers = $services->get('ControllerManager');
$page = 'IwacVisualizations\Controller\Admin\Data';
$embed = 'IwacVisualizations\Controller\Site\Embed';

/** Stands in for Omeka's dispatcher: records what would have run. */
$dispatcher = new class extends \Laminas\Mvc\Controller\Plugin\AbstractPlugin {
    /** @var array[] */
    public $jobs = [];
    public function __invoke() { return $this; }
    public function dispatch($class, $args = null)
    {
        $this->jobs[] = [$class, $args];
        $job = new \Omeka\Entity\Job();
        $id = new \ReflectionProperty($job, 'id');
        $id->setValue($job, 77);
        return $job;
    }
};

/**
 * A request the way the application sees it: matched by the real router,
 * put to Omeka's controller authorization, then dispatched.
 *
 * @return array{allowed: bool, result: mixed, response: ?Response}
 */
$request = static function (string $path, ?array $post = null) use ($application, $services, $controllers, $dispatcher): array {
    $request = new Request();
    $request->setUri('http://127.0.0.1' . $path);
    if ($post !== null) {
        $request->setMethod(Request::METHOD_POST);
        $request->setPost(new Parameters($post));
    }
    $match = $services->get('Router')->match($request);
    if (!$match) {
        throw new RuntimeException('no route for ' . $path);
    }
    $event = new MvcEvent();
    $event->setApplication($application);
    $event->setRouter($services->get('Router'));
    $event->setRouteMatch($match);
    $event->setRequest($request);
    $event->setViewModel(new \Laminas\View\Model\ViewModel());
    // Routes name the controller by its alias within the module's namespace.
    $name = $match->getParam('controller');
    $namespace = (string) $match->getParam('__NAMESPACE__', '');
    if ($namespace !== '' && strpos($name, $namespace) !== 0) {
        $name = $namespace . '\\' . $name;
        $match->setParam('controller', $name);
    }
    try {
        (new \Omeka\Mvc\MvcListeners())->authorizeUserAgainstController($event);
    } catch (\Omeka\Mvc\Exception\PermissionDeniedException $e) {
        return ['allowed' => false, 'result' => null, 'response' => null];
    }
    $controller = $controllers->get($name);
    $controller->setEvent($event);
    $plugins = $controller->getPluginManager();
    $plugins->setAllowOverride(true);
    $plugins->setService('jobDispatcher', $dispatcher);
    // The shared redirect plugin keeps the first event it saw.
    $plugins->setService('redirect', new \Laminas\Mvc\Controller\Plugin\Redirect());
    $response = new Response();
    return ['allowed' => true, 'result' => $controller->dispatch($request, $response), 'response' => $response];
};
$location = static function (array $answer): string {
    $header = $answer['response'] ? $answer['response']->getHeaders()->get('Location') : false;
    return $header ? (string) $header->getFieldValue() : '';
};

// Everything below is written in one transaction and rolled back.
$entityManager->getConnection()->beginTransaction();
$messenger = new \Omeka\Mvc\Controller\Plugin\Messenger();
try {
    $users = ['anonymous' => null];
    foreach (['global_admin', 'site_admin', 'editor', 'reviewer', 'author', 'researcher'] as $role) {
        $user = new \Omeka\Entity\User();
        $user->setEmail($role . '@example.org');
        $user->setName($role);
        $user->setRole($role);
        $user->setIsActive(true);
        $entityManager->persist($user);
        $users[$role] = $user;
    }
    $entityManager->flush();

    $acl = $services->get('Omeka\Acl');
    foreach ($users as $role => $user) {
        $user ? $auth->getStorage()->write($user) : $auth->clearIdentity();
        $may = $role === 'global_admin';
        foreach (['index', 'sync'] as $action) {
            $check($acl->userIsAllowed($page, $action) === $may, "$role: the data page's $action is " . ($may ? 'denied' : 'allowed'));
        }
        foreach (['index', 'block', 'resource'] as $action) {
            $check($acl->userIsAllowed($embed, $action), "$role: the embed route's $action is denied");
        }
        foreach (['/admin/iwac-visualizations' => null, '/admin/iwac-visualizations/sync' => ['tag' => '']] as $path => $post) {
            $check($request($path, $post)['allowed'] === $may, "$role: $path was " . ($may ? 'refused' : 'served'));
        }
    }
    $check($dispatcher->jobs === [], 'a submission without a CSRF token dispatched a job');

    $auth->getStorage()->write($users['global_admin']);
    $index = $request('/admin/iwac-visualizations')['result'];
    $form = $index->getVariable('form');
    $form->prepare();
    $token = $form->get('sync_token')->getValue();
    $sync = '/admin/iwac-visualizations/sync';

    $check(substr($location($request($sync)), -26) === '/admin/iwac-visualizations' && $dispatcher->jobs === [],
        'a GET of the sync route did not go back to the page');
    $request($sync, ['tag' => '', 'sync_token' => 'forged']);
    $check($dispatcher->jobs === [], 'a forged CSRF token dispatched a job');
    foreach (['../latest', ['x'], 'a/b'] as $tag) {
        $request($sync, ['tag' => $tag, 'sync_token' => $token]);
        $check($dispatcher->jobs === [], 'the tag ' . json_encode($tag) . ' dispatched a job');
    }
    $answer = $request($sync, ['tag' => '', 'sync_token' => $token]);
    $check($dispatcher->jobs === [[SyncData::class, []]], 'a valid pull dispatched ' . json_encode($dispatcher->jobs));
    $check(substr($location($answer), -13) === '/admin/job/77', 'a valid pull did not lead to its job: ' . $location($answer));
    $request($sync, ['tag' => ' data-build-12-1 ', 'sync_token' => $token]);
    $check(($dispatcher->jobs[1] ?? null) === [SyncData::class, ['tag' => 'data-build-12-1']], 'a tag did not reach the job');

    // A pull is running: a second one is refused, whoever asks.
    $running = new \Omeka\Entity\Job();
    $running->setClass(SyncData::class);
    $running->setStatus('in_progress');
    $running->setArgs([]);
    $entityManager->persist($running);
    $entityManager->flush();
    $answer = $request($sync, ['tag' => '', 'sync_token' => $token]);
    $check(count($dispatcher->jobs) === 2 && strpos($location($answer), '/admin/job/' . $running->getId()) !== false,
        'a pull was dispatched while another runs');

    // The page as rendered: data of another contract is named, and so is
    // what the builds occupy.
    $settings = $services->get('Omeka\Settings');
    $last = $settings->get(SyncData::SETTING_LAST_SYNC);
    $settings->set(SyncData::SETTING_LAST_SYNC, ['time' => '2026-01-01T00:00:00Z', 'count' => 3, 'bytes' => 9, 'tag' => 'data-build-1-1',
        'dataContract' => Manifest::DATA_CONTRACT + 1]);
    $store = $services->get('Omeka\File\Store');
    $build = rtrim($store->getLocalPath(''), '/\\') . '/iwac-visualizations/generations/' . str_repeat('e', 64);
    mkdir($build, 0775, true);
    file_put_contents($build . '/manifest.json', json_encode(['files' => ['a.json' => ['bytes' => 1610612736]]]));
    try {
        $view = $request('/admin/iwac-visualizations')['result'];
        $services->get('ViewHelperManager')->get('url')->setRouteMatch($services->get('Router')->match((new Request())->setUri('http://127.0.0.1/admin/iwac-visualizations')));
        $html = html_entity_decode($services->get('ViewRenderer')->render($view), ENT_QUOTES | ENT_HTML5, 'UTF-8');
        $check(strpos($html, 'data contract ' . (Manifest::DATA_CONTRACT + 1) . '; this version reads ' . Manifest::DATA_CONTRACT) !== false,
            'the page does not say the data was built for another contract');
        $check(strpos($html, '1, using 1.5 GB') !== false, 'the page does not say what the builds occupy');
    } finally {
        // Only what this test made: the instance may hold real builds.
        \IwacVisualizations\Data\Deployment::removeTree($build);
        @rmdir(dirname($build));
        @rmdir(dirname($build, 2));
        $settings->set(SyncData::SETTING_LAST_SYNC, $last);
    }
} finally {
    $auth->clearIdentity();
    $entityManager->getConnection()->rollBack();
    $messenger->clear();
}

if ($failures) {
    fwrite(STDERR, implode("\n", $failures) . "\n");
    exit(1);
}
echo "Admin data page: $checks access and dispatch checks passed.\n";
