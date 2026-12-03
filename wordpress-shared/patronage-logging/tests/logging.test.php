<?php

declare(strict_types=1);

define( 'PATRONAGE_LOGGING_TESTING', true );
require_once dirname( __DIR__ ) . '/patronage-logging.php';

$failures = 0;

function check( bool $condition, string $message ): void {
	global $failures;
	if ( ! $condition ) {
		++$failures;
		fwrite( STDERR, "FAIL: {$message}\n" );
	}
}

function temp_dir(): string {
	$dir = sys_get_temp_dir() . '/patronage-logging-test-' . bin2hex( random_bytes( 4 ) );
	mkdir( $dir, 0700, true );
	return $dir;
}

/**
 * @param list<string> $files
 */
function config( string $dir, array $files = array() ): Patronage_Logging_Config {
	return new Patronage_Logging_Config( 'https://stream.example/ingest', 'token', $dir . '/spool', 'demo.example', $files, false, 'staging' );
}

// Request context: no query strings, the right kind, Cloudflare's client IP.
$context = Patronage_Logging_Recorder::request_context(
	array(
		'HTTP_CF_CONNECTING_IP' => '203.0.113.9',
		'HTTP_CF_RAY'           => 'abc123-DFW',
		'REMOTE_ADDR'           => '10.0.0.1',
		'REQUEST_METHOD'        => 'post',
		'REQUEST_URI'           => '/wp-login.php?redirect_to=%2Fwp-admin%2F&secret=1',
	)
);
check( '/wp-login.php' === $context['path'], 'path keeps no query string' );
check( 'login' === $context['kind'], 'wp-login.php is a login request' );
check( 'POST' === $context['method'], 'method is upper-cased' );
check( '203.0.113.9' === $context['ip'], 'CF-Connecting-IP wins over REMOTE_ADDR' );
check( 'ajax' === Patronage_Logging_Recorder::kind( '/wp-admin/admin-ajax.php' ), 'admin-ajax is ajax' );
check( 'graphql' === Patronage_Logging_Recorder::kind( '/graphql' ), 'graphql kind' );
check( 'rest' === Patronage_Logging_Recorder::kind( '/wp-json/wp/v2/posts' ), 'rest kind' );

// Which requests are kept.
$read = array( 'kind' => 'graphql', 'method' => 'GET' );
check( ! Patronage_Logging_Recorder::worth_keeping( $read, 200, 0, 0 ), 'anonymous GraphQL reads are skipped' );
check( Patronage_Logging_Recorder::worth_keeping( $read, 500, 0, 0 ), 'server errors are kept' );
check( Patronage_Logging_Recorder::worth_keeping( $read, 200, 0, 1 ), 'requests with actions are kept' );
check( Patronage_Logging_Recorder::worth_keeping( array( 'kind' => 'rest', 'method' => 'POST' ), 200, 0, 0 ), 'REST writes are kept' );
check( Patronage_Logging_Recorder::worth_keeping( array( 'kind' => 'admin', 'method' => 'GET' ), 200, 3, 0 ), 'signed-in admin views are kept' );
check( ! Patronage_Logging_Recorder::worth_keeping( array( 'kind' => 'admin', 'method' => 'GET' ), 200, 0, 0 ), 'anonymous admin redirects are skipped' );
check( ! Patronage_Logging_Recorder::worth_keeping( array( 'kind' => 'front', 'method' => 'POST' ), 200, 0, 0 ), 'front-end posts without actions are skipped' );

check( ! Patronage_Logging_Recorder::worth_keeping( array( 'kind' => 'graphql', 'method' => 'POST' ), 200, 0, 0 ), 'GraphQL queries sent as POST are skipped' );
check( Patronage_Logging_Recorder::is_mutation( "# note\nmutation UpdatePost { updatePost { id } }" ), 'a mutation is detected' );
check( Patronage_Logging_Recorder::is_mutation( 'fragment F on Post { id } mutation { a }' ), 'a mutation after a fragment is detected' );
check( ! Patronage_Logging_Recorder::is_mutation( 'query Page { page(id: "mutation") { id } }' ), 'a query is not a mutation' );

// Failed-login names: emails are hashed, plain names kept.
check( 'admin' === Patronage_Logging_Recorder::login_identifier( 'admin' ), 'plain usernames are kept' );
$masked = Patronage_Logging_Recorder::login_identifier( 'Person@Example.org' );
check( str_starts_with( $masked, 'email-sha256:' ) && ! str_contains( $masked, 'example' ), 'emails are hashed' );
check( $masked === Patronage_Logging_Recorder::login_identifier( 'person@example.org ' ), 'the hash ignores case and spaces' );

// Spool: guarded file, claim moves it aside, read skips the guard.
$dir   = temp_dir();
$spool = new Patronage_Logging_Spool( $dir . '/spool' );
check( $spool->append( array( 'n' => 1 ) ), 'append writes' );
check( $spool->append( array( 'n' => 2 ) ), 'append writes again' );
$raw = (string) file_get_contents( $dir . '/spool/spool.php' );
check( str_starts_with( $raw, '<?php exit; ?>' ), 'spool starts with an exit guard' );
check( 1 === substr_count( $raw, '<?php' ), 'guard is written once' );
clearstatcache();
check( 02770 === ( fileperms( $dir . '/spool' ) & 07777 ), 'spool folder is group-writable with setgid' );
check( 0660 === ( fileperms( $dir . '/spool/spool.php' ) & 0777 ), 'spool file is group-writable' );
check( 0660 === ( fileperms( $dir . '/spool/spool.lock' ) & 0777 ), 'spool lock is group-writable' );
$claimed = $spool->claim();
check( 1 === count( $claimed ) && ! file_exists( $dir . '/spool/spool.php' ), 'claim moves the live spool aside' );
check( array( array( 'n' => 1 ), array( 'n' => 2 ) ) === Patronage_Logging_Spool::read( $claimed[0] ), 'read returns the records' );

// Shipper: sends spooled events, keeps them when sending fails.
$sent    = array();
$working = static function ( string $endpoint, string $body ) use ( &$sent ): bool {
	$sent[] = json_decode( $body, true );
	return true;
};
$failing = static fn (): bool => false;

$dir   = temp_dir();
$cfg   = config( $dir );
$spool = new Patronage_Logging_Spool( $cfg->spool_dir );
$spool->append( array( 'type' => 'a' ) );

$result = ( new Patronage_Logging_Shipper( $cfg, $failing ) )->run();
check( 0 === $result['events'] && 1 === count( $result['errors'] ), 'a failed send reports an error' );
check( 1 === count( glob( $cfg->spool_dir . '/claimed-*.php' ) ?: array() ), 'a failed send keeps the claimed file' );

$spool->append( array( 'type' => 'b' ) );
$result = ( new Patronage_Logging_Shipper( $cfg, $working ) )->run();
check( 2 === $result['events'], 'the retry sends the old and new events' );
check( array() === ( glob( $cfg->spool_dir . '/claimed-*.php' ) ?: array() ), 'sent files are removed' );
check( 'a' === ( json_decode( $sent[0][0]['raw'] ?? '', true )['type'] ?? null ) && 'b' === ( json_decode( $sent[1][0]['raw'] ?? '', true )['type'] ?? null ), 'oldest file goes first' );
check( 'request' === ( $sent[0][0]['type'] ?? null ) && 2 === $result['rows'], 'a spooled event with no actions is one request row' );

// Log files: only complete new lines, offsets kept, rotation restarts.
$sent = array();
$dir  = temp_dir();
$log  = $dir . '/app.access.log';
file_put_contents( $log, "one\ntwo\npartial" );
$cfg     = config( $dir, array( $dir . '/*.log' ) );
$shipper = new Patronage_Logging_Shipper( $cfg, $working );

$result = $shipper->run();
check( 2 === $result['lines'], 'ships complete lines only' );
check( 'one' === ( $sent[0][0]['message'] ?? null ) && 'log.line' === ( $sent[0][0]['type'] ?? null ), 'line rows carry type and text' );
check( 'app.access.log' === ( $sent[0][0]['file'] ?? null ) && Patronage_Logging_Rows::COLUMNS === array_keys( $sent[0][0] ), 'line rows have every column' );

file_put_contents( $log, " line\nthree\n", FILE_APPEND );
$sent   = array();
$result = $shipper->run();
check( 2 === $result['lines'] && 'partial line' === ( $sent[0][0]['message'] ?? null ), 'resumes from the saved offset' );

check( 0 === $shipper->run()['lines'], 'nothing new, nothing sent' );

unlink( $log );
file_put_contents( $log, "rotated\n" );
$sent   = array();
$result = $shipper->run();
check( 1 === $result['lines'] && 'rotated' === ( $sent[0][0]['message'] ?? null ), 'a rotated file starts again' );

$before = (string) file_get_contents( $cfg->spool_dir . '/files.json' );
file_put_contents( $log, "four\n", FILE_APPEND );
( new Patronage_Logging_Shipper( $cfg, $failing ) )->run();
check( $before === (string) file_get_contents( $cfg->spool_dir . '/files.json' ), 'a failed send keeps the old offset' );

// Batches stay under the size limit even when lines are long.
$sizes = array();
$dir   = temp_dir();
$big   = $dir . '/big.log';
file_put_contents( $big, str_repeat( str_repeat( '"', 8000 ) . "\n", 500 ) );
$sizer = static function ( string $endpoint, string $body ) use ( &$sizes ): bool {
	$sizes[] = strlen( $body );
	return true;
};
$result = ( new Patronage_Logging_Shipper( config( $dir, array( $big ) ), $sizer ) )->run();
check( 500 === $result['lines'], 'every long line is sent' );
check( count( $sizes ) > 1 && max( $sizes ) <= 3 * 1024 * 1024, 'long lines are split into batches under 3 MB' );

// Rows: one per action, with the request copied onto each, matching wordpress_events_v1.
$dir = temp_dir();
$cfg = config( $dir );

$event = array(
	'actions'    => array(
		array( 'type' => 'login.failed', 'username' => Patronage_Logging_Recorder::login_identifier( 'Editor@Example.org' ) ),
		array( 'from' => array( 'subscriber', 'author' ), 'to' => 'administrator', 'type' => 'user.role_changed', 'userId' => 12 ),
		array( 'plugin' => 'akismet/akismet.php', 'type' => 'plugin.activated' ),
		array( 'from' => 'draft', 'postId' => 44, 'postType' => 'page', 'to' => 'publish', 'type' => 'content.status' ),
		array( 'name' => 'deploy', 'type' => 'app_password.used', 'userId' => 9 ),
		array( 'name' => 'ci', 'type' => 'app_password.created', 'userId' => 15 ),
		array( 'option' => 'siteurl', 'type' => 'option.updated' ),
		array( 'action' => 'update', 'items' => array( 'a/a.php', 'b/b.php' ), 'kind' => 'plugin', 'type' => 'code.updated' ),
		array( 'operation' => 'UpdatePost', 'type' => 'graphql.mutation' ),
		array( 'type' => 'theme.switched', 'theme' => 'Twenty Twenty-Six' ),
		array( 'type' => 'logout', 'userId' => 0 ),
	),
	'durationMs' => 0,
	'request'    => array(
		'cfRay'     => 'abc123-DFW',
		'ip'        => '203.0.113.9',
		'kind'      => 'admin',
		'method'    => 'POST',
		'path'      => '/wp-admin/users.php',
		'userAgent' => 'Mozilla/5.0',
	),
	'site'       => 'cms.example.org',
	'source'     => 'wordpress',
	'status'     => 302,
	'timestamp'  => '2026-12-03T10:00:00.123Z',
	'userId'     => 3,
);
$rows = Patronage_Logging_Rows::from_event( $event, $cfg );
check( 11 === count( $rows ), 'one row per action' );

$every_column = true;
foreach ( $rows as $row ) {
	$every_column = $every_column && Patronage_Logging_Rows::COLUMNS === array_keys( $row );
}
check( $every_column, 'every row has exactly the table columns, in order' );

$failed = $rows[0];
check( 'login.failed' === $failed['type'], 'type is the action type' );
check( '2026-12-03T10:00:00.123Z' === $failed['ts'] && 'cms.example.org' === $failed['site'] && 'staging' === $failed['environment'], 'ts, site and environment' );
check( 'abc123-DFW' === $failed['request_id'] && 'POST' === $failed['method'] && 'admin' === $failed['kind'] && '/wp-admin/users.php' === $failed['path'], 'request context is copied onto the row' );
check( 302 === $failed['status'] && 0 === $failed['duration_ms'], 'status and duration are integers' );
check( '203.0.113.9' === $failed['ip'] && 'Mozilla/5.0' === $failed['user_agent'], 'ip and user agent' );
check( 3 === $failed['user_id'] && null === $failed['subject_user_id'], 'the request user acted' );
check( str_starts_with( (string) $failed['username'], 'email-sha256:' ), 'a tried email stays hashed' );
check( ! str_contains( strtolower( (string) json_encode( $rows ) ), 'editor@example.org' ), 'no row holds the email' );
check( null === $failed['message'] && null === $failed['file'], 'message and file are for log lines only' );
check( json_decode( $failed['raw'], true ) === $event['actions'][0], 'raw is the action as JSON' );

$role = $rows[1];
check( 3 === $role['user_id'] && 12 === $role['subject_user_id'], 'a role change names who did it and to whom' );
check( 'subscriber,author' === $role['from_value'] && 'administrator' === $role['to_value'], 'roles become from and to values' );

check( 'akismet/akismet.php' === $rows[2]['object'], 'a plugin is the object' );
check( 'page:44' === $rows[3]['object'] && 'draft' === $rows[3]['from_value'] && 'publish' === $rows[3]['to_value'], 'a post is the object, statuses the values' );
check( 9 === $rows[4]['user_id'] && null === $rows[4]['subject_user_id'] && 'deploy' === $rows[4]['object'], 'an app password used acts as its user' );
check( 3 === $rows[5]['user_id'] && 15 === $rows[5]['subject_user_id'] && 'ci' === $rows[5]['object'], 'an app password created belongs to its subject' );
check( 'siteurl' === $rows[6]['object'], 'an option is the object' );
check( 'a/a.php,b/b.php' === $rows[7]['object'], 'updated items are the object' );
check( 'UpdatePost' === $rows[8]['object'], 'a GraphQL operation is the object' );
check( 'Twenty Twenty-Six' === $rows[9]['object'], 'a theme is the object' );
check( 3 === $rows[10]['user_id'], 'a zero user id falls back to the request user' );

// A request kept with no actions is one request row; an anonymous one has no user.
$request_rows = Patronage_Logging_Rows::from_event(
	array(
		'actions'    => array(),
		'durationMs' => 812,
		'request'    => array( 'kind' => 'rest', 'method' => 'GET', 'path' => '/wp-json/wp/v2/posts' ),
		'site'       => 'cms.example.org',
		'status'     => 503,
		'timestamp'  => '2026-12-03T10:00:01.000Z',
		'userId'     => 0,
	),
	$cfg
);
check( 1 === count( $request_rows ) && 'request' === $request_rows[0]['type'], 'a kept request with no actions is one request row' );
check( null === $request_rows[0]['user_id'] && null === $request_rows[0]['request_id'] && null === $request_rows[0]['ip'], 'missing values are null' );
check( 503 === $request_rows[0]['status'] && 812 === $request_rows[0]['duration_ms'], 'a request row keeps status and duration' );

$dropped = Patronage_Logging_Rows::from_event(
	array( 'actions' => array( array( 'type' => 'logout', 'userId' => 4 ) ), 'actionsDropped' => 7, 'site' => '', 'timestamp' => '2026-12-03T10:00:02.000Z' ),
	$cfg
);
check( 2 === count( $dropped ) && 'actions.dropped' === $dropped[1]['type'] && '7' === $dropped[1]['to_value'], 'dropped actions are counted in their own row' );
check( 'demo.example' === $dropped[0]['site'], 'a spooled event without a site takes the configured one' );

// Log lines: one log.line row each, with the line's own time when it has one.
$line_row = Patronage_Logging_Rows::from_line( '203.0.113.9 - - [03/Dec/2026:10:00:00 -0500] "GET / HTTP/1.1" 200 12', 'nginx.access.log', $cfg );
check( 'log.line' === $line_row['type'] && 'nginx.access.log' === $line_row['file'] && Patronage_Logging_Rows::COLUMNS === array_keys( $line_row ), 'a log line is a log.line row' );
check( '2026-12-03T15:00:00.000Z' === $line_row['ts'], 'an access log time is read and moved to UTC' );
check( array( 'file' => 'nginx.access.log', 'line' => $line_row['message'] ) === json_decode( $line_row['raw'], true ), 'raw is the line as JSON' );
check( null === $line_row['request_id'] && null === $line_row['status'] && null === $line_row['user_id'], 'log lines carry no request columns' );
check( '2026-12-03T10:00:00.000Z' === Patronage_Logging_Rows::line_time( '[03-Dec-2026 10:00:00 UTC] PHP Warning: x' ), 'a PHP error log time is read' );
check( '2026-12-03T15:00:00.000Z' === Patronage_Logging_Rows::line_time( '[03-Dec-2026 10:00:00 America/New_York] PHP Notice: x' ), 'a PHP error log time zone is applied' );
check( null === Patronage_Logging_Rows::line_time( 'no time here' ) && null === Patronage_Logging_Rows::line_time( '[03-Dec-2026 10:00:00 Not/AZone] x' ), 'a line without a known time has none' );

// End to end: the recorder spools a request, the shipper sends its rows.
function add_action(): void {}
$dir  = temp_dir();
$cfg  = config( $dir );
$_SERVER['REQUEST_METHOD'] = 'POST';
$_SERVER['REQUEST_URI']    = '/wp-login.php?redirect_to=%2Fwp-admin%2F';
$_SERVER['HTTP_CF_RAY']    = 'ray-1';
Patronage_Logging_Recorder::register( $cfg );
Patronage_Logging_Recorder::on_login_failed( 'admin' );
Patronage_Logging_Recorder::on_login_failed( 'someone@example.org' );
Patronage_Logging_Recorder::flush();
$sent   = array();
$result = ( new Patronage_Logging_Shipper( $cfg, $working ) )->run();
check( 1 === $result['events'] && 2 === $result['rows'], 'one spooled request ships as one row per action' );
check( 'admin' === ( $sent[0][0]['username'] ?? null ) && 'login' === ( $sent[0][0]['kind'] ?? null ) && 'ray-1' === ( $sent[0][0]['request_id'] ?? null ), 'the shipped row carries the action and its request' );
check( '/wp-login.php' === ( $sent[0][1]['path'] ?? null ) && ! str_contains( (string) json_encode( $sent ), 'someone@' ), 'no query string or email is shipped' );

// Settings: PATRONAGE_LOGGING_ENVIRONMENT names the environment.
check( 'production' === ( new Patronage_Logging_Config( 'e', 't', $dir, 's', array(), false ) )->environment, 'environment defaults to production' );
define( 'PATRONAGE_LOGGING_ENDPOINT', 'https://stream.example/ingest' );
define( 'PATRONAGE_LOGGING_TOKEN', 'token' );
define( 'PATRONAGE_LOGGING_SPOOL_DIR', $dir . '/spool' );
define( 'PATRONAGE_LOGGING_ENVIRONMENT', 'staging' );
check( 'staging' === Patronage_Logging_Config::from_constants()?->environment, 'PATRONAGE_LOGGING_ENVIRONMENT sets the environment' );

if ( $failures > 0 ) {
	exit( 1 );
}

echo "logging.test.php: ok\n";
