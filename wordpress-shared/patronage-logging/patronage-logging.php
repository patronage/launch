<?php
/**
 * Plugin Name: Patronage Logging
 * Description: Records security-relevant WordPress events and ships them, with the host's log files, as rows of the wordpress_events_v1 table to a Basin Pipelines stream. Does nothing unless configured.
 * Version: 2.0.0
 * License: MIT
 */

declare(strict_types=1);

if ( ! defined( 'ABSPATH' ) && ! defined( 'PATRONAGE_LOGGING_TESTING' ) ) {
	exit;
}

/**
 * Settings, read from constants. Logging is on only when both the endpoint and
 * the token are set; everything else has a default.
 */
final class Patronage_Logging_Config {
	public function __construct(
		public readonly string $endpoint,
		public readonly string $token,
		public readonly string $spool_dir,
		public readonly string $site,
		/** @var list<string> */
		public readonly array $files,
		public readonly bool $wp_cron,
		public readonly string $environment = 'production',
	) {}

	public static function from_constants(): ?self {
		$endpoint = defined( 'PATRONAGE_LOGGING_ENDPOINT' ) ? (string) PATRONAGE_LOGGING_ENDPOINT : '';
		$token    = defined( 'PATRONAGE_LOGGING_TOKEN' ) ? (string) PATRONAGE_LOGGING_TOKEN : '';

		if ( '' === $endpoint || '' === $token ) {
			return null;
		}

		$files = defined( 'PATRONAGE_LOGGING_FILES' ) ? PATRONAGE_LOGGING_FILES : array();

		return new self(
			$endpoint,
			$token,
			defined( 'PATRONAGE_LOGGING_SPOOL_DIR' ) ? rtrim( (string) PATRONAGE_LOGGING_SPOOL_DIR, '/' ) : self::default_spool_dir(),
			defined( 'PATRONAGE_LOGGING_SITE' ) ? (string) PATRONAGE_LOGGING_SITE : self::default_site(),
			array_values( array_map( 'strval', is_array( $files ) ? $files : array( $files ) ) ),
			defined( 'PATRONAGE_LOGGING_WP_CRON' ) && true === PATRONAGE_LOGGING_WP_CRON,
			defined( 'PATRONAGE_LOGGING_ENVIRONMENT' ) && '' !== (string) PATRONAGE_LOGGING_ENVIRONMENT ? (string) PATRONAGE_LOGGING_ENVIRONMENT : self::default_environment(),
		);
	}

	/** WordPress's own environment type (`WP_ENVIRONMENT_TYPE`), production by default. */
	private static function default_environment(): string {
		return function_exists( 'wp_get_environment_type' ) ? (string) wp_get_environment_type() : 'production';
	}

	/**
	 * Outside the web root when the host has a private folder beside it, as
	 * Cloudways does (`private_html`); otherwise the system temp folder.
	 */
	private static function default_spool_dir(): string {
		$root    = defined( 'ABSPATH' ) ? dirname( rtrim( (string) ABSPATH, '/' ) ) : sys_get_temp_dir();
		$private = $root . '/private_html';

		if ( is_dir( $private ) && is_writable( $private ) ) {
			return $private . '/patronage-logging';
		}

		// One folder per install, so sites that share a server never share a spool.
		return rtrim( sys_get_temp_dir(), '/' ) . '/patronage-logging-' . substr( hash( 'sha256', $root ), 0, 12 );
	}

	private static function default_site(): string {
		if ( function_exists( 'home_url' ) ) {
			$host = wp_parse_url( home_url(), PHP_URL_HOST );
			if ( is_string( $host ) && '' !== $host ) {
				return $host;
			}
		}
		return 'wordpress';
	}
}

/**
 * Newline-delimited JSON on disk, so a request never waits on the network.
 * Files end in .php and start with an exit line, so a web server that can
 * reach the folder runs them instead of serving them.
 */
final class Patronage_Logging_Spool {
	private const GUARD = "<?php exit; ?>\n";

	public function __construct( private readonly string $dir ) {}

	public function dir(): string {
		return $this->dir;
	}

	/**
	 * The folder and its files are shared with the group, because on most
	 * hosts the cron or SSH user that runs the shipper is not the PHP-FPM
	 * user that writes events, and whichever runs first creates them. The
	 * setgid bit keeps new files in the folder's group.
	 */
	public function ensure_dir(): bool {
		if ( is_dir( $this->dir ) ) {
			return true;
		}
		if ( ! @mkdir( $this->dir, 0770, true ) && ! is_dir( $this->dir ) ) { // phpcs:ignore WordPress.PHP.NoSilencedErrors
			return false;
		}
		@chmod( $this->dir, 02770 ); // phpcs:ignore WordPress.PHP.NoSilencedErrors
		return true;
	}

	/**
	 * Open (creating if needed) a lock file in the spool folder.
	 *
	 * @return resource|null
	 */
	public function open_lock( string $name ) {
		$path    = $this->dir . '/' . $name;
		$created = ! file_exists( $path );
		$handle  = @fopen( $path, 'c' ); // phpcs:ignore WordPress.PHP.NoSilencedErrors
		if ( false === $handle ) {
			return null;
		}
		if ( $created ) {
			self::share( $path );
		}
		return $handle;
	}

	/** Make a file this process created writable by the group. */
	private static function share( string $path ): void {
		@chmod( $path, 0660 ); // phpcs:ignore WordPress.PHP.NoSilencedErrors
	}

	/**
	 * @param array<string,mixed> $record
	 */
	public function append( array $record ): bool {
		if ( ! $this->ensure_dir() ) {
			return false;
		}

		$lock = $this->lock( LOCK_SH );
		if ( null === $lock ) {
			return false;
		}

		$path  = $this->dir . '/spool.php';
		$line  = json_encode( $record, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE );
		$guard = file_exists( $path ) ? '' : self::GUARD;

		$written = false !== $line
			&& false !== @file_put_contents( $path, $guard . $line . "\n", FILE_APPEND | LOCK_EX ); // phpcs:ignore WordPress.PHP.NoSilencedErrors

		if ( $written && '' !== $guard ) {
			self::share( $path );
		}

		self::unlock( $lock );
		return $written;
	}

	/**
	 * Writers hold the spool lock shared and the shipper holds it exclusive
	 * while it moves the live file aside, so no request can still be writing
	 * to a file the shipper has claimed.
	 *
	 * @return resource|null
	 */
	private function lock( int $mode ) {
		if ( ! $this->ensure_dir() ) {
			return null;
		}
		$handle = $this->open_lock( 'spool.lock' );
		if ( null === $handle ) {
			return null;
		}
		if ( ! flock( $handle, $mode ) ) {
			fclose( $handle );
			return null;
		}
		return $handle;
	}

	/** @param resource $handle */
	private static function unlock( $handle ): void {
		flock( $handle, LOCK_UN );
		fclose( $handle );
	}

	/**
	 * Move the live spool aside so new events start a fresh file, and return
	 * every claimed file, oldest first, including any a failed run left.
	 *
	 * @return list<string>
	 */
	public function claim(): array {
		$live = $this->dir . '/spool.php';
		$lock = $this->lock( LOCK_EX );
		clearstatcache( true, $live );
		if ( null !== $lock && file_exists( $live ) && filesize( $live ) > strlen( self::GUARD ) ) {
			@rename( $live, sprintf( '%s/claimed-%016d-%s.php', $this->dir, (int) ( microtime( true ) * 1000000 ), bin2hex( random_bytes( 4 ) ) ) ); // phpcs:ignore WordPress.PHP.NoSilencedErrors
		}
		if ( null !== $lock ) {
			self::unlock( $lock );
		}

		$claimed = glob( $this->dir . '/claimed-*.php' );
		if ( false === $claimed ) {
			return array();
		}
		sort( $claimed );
		return array_values( $claimed );
	}

	/**
	 * @return list<array<string,mixed>>
	 */
	public static function read( string $path ): array {
		$records = array();
		$handle  = @fopen( $path, 'rb' ); // phpcs:ignore WordPress.PHP.NoSilencedErrors
		if ( false === $handle ) {
			return $records;
		}
		while ( false !== ( $line = fgets( $handle ) ) ) {
			$line = trim( $line );
			if ( '' === $line || str_starts_with( $line, '<?php' ) ) {
				continue;
			}
			$record = json_decode( $line, true );
			if ( is_array( $record ) ) {
				$records[] = $record;
			}
		}
		fclose( $handle );
		return $records;
	}
}

/**
 * Collects what happened during one request and writes it as one wide event
 * at shutdown, when anything worth keeping happened.
 */
final class Patronage_Logging_Recorder {
	/** Options whose change is worth a record. */
	public const WATCHED_OPTIONS = array(
		'admin_email',
		'default_role',
		'home',
		'siteurl',
		'users_can_register',
	);

	private const MAX_ACTIONS = 50;

	/** @var list<array<string,mixed>> */
	private static array $actions = array();
	private static int $dropped   = 0;
	private static float $started = 0.0;
	private static ?Patronage_Logging_Config $config = null;

	public static function register( Patronage_Logging_Config $config ): void {
		self::$config  = $config;
		self::$started = isset( $_SERVER['REQUEST_TIME_FLOAT'] ) ? (float) $_SERVER['REQUEST_TIME_FLOAT'] : microtime( true );

		add_action( 'wp_login', array( self::class, 'on_login' ), 10, 2 );
		add_action( 'wp_login_failed', array( self::class, 'on_login_failed' ), 10, 1 );
		add_action( 'wp_logout', array( self::class, 'on_logout' ), 10, 1 );
		add_action( 'user_register', array( self::class, 'on_user_register' ), 10, 1 );
		add_action( 'delete_user', array( self::class, 'on_delete_user' ), 10, 1 );
		add_action( 'set_user_role', array( self::class, 'on_set_user_role' ), 10, 3 );
		add_action( 'activated_plugin', array( self::class, 'on_plugin' ), 10, 1 );
		add_action( 'deactivated_plugin', array( self::class, 'on_plugin_deactivated' ), 10, 1 );
		add_action( 'deleted_plugin', array( self::class, 'on_plugin_deleted' ), 10, 1 );
		add_action( 'switch_theme', array( self::class, 'on_switch_theme' ), 10, 1 );
		add_action( 'upgrader_process_complete', array( self::class, 'on_upgrade' ), 10, 2 );
		add_action( 'updated_option', array( self::class, 'on_updated_option' ), 10, 1 );
		add_action( 'wp_create_application_password', array( self::class, 'on_app_password_created' ), 10, 2 );
		add_action( 'wp_delete_application_password', array( self::class, 'on_app_password_deleted' ), 10, 2 );
		add_action( 'application_password_did_authenticate', array( self::class, 'on_app_password_used' ), 10, 2 );
		add_action( 'transition_post_status', array( self::class, 'on_post_status' ), 10, 3 );
		add_action( 'do_graphql_request', array( self::class, 'on_graphql_request' ), 10, 2 );
		add_action( 'shutdown', array( self::class, 'flush' ), 1000 );
	}

	/**
	 * @param array<string,mixed> $fields
	 */
	public static function record( string $type, array $fields = array() ): void {
		if ( count( self::$actions ) >= self::MAX_ACTIONS ) {
			++self::$dropped;
			return;
		}
		self::$actions[] = array( 'type' => $type ) + $fields;
	}

	/** @param mixed $user */
	public static function on_login( string $login, $user = null ): void {
		self::record( 'login.success', array( 'userId' => self::user_id( $user ) ) );
	}

	/** @param mixed $username */
	public static function on_login_failed( $username ): void {
		self::record( 'login.failed', array( 'username' => self::login_identifier( is_string( $username ) ? $username : '' ) ) );
	}

	public static function on_logout( int $user_id = 0 ): void {
		self::record( 'logout', array( 'userId' => $user_id ) );
	}

	public static function on_user_register( int $user_id ): void {
		self::record( 'user.created', array( 'userId' => $user_id ) );
	}

	public static function on_delete_user( int $user_id ): void {
		self::record( 'user.deleted', array( 'userId' => $user_id ) );
	}

	/**
	 * @param array<int,string> $old_roles
	 */
	public static function on_set_user_role( int $user_id, string $role, array $old_roles = array() ): void {
		self::record(
			'user.role_changed',
			array(
				'from'   => array_values( $old_roles ),
				'to'     => $role,
				'userId' => $user_id,
			)
		);
	}

	public static function on_plugin( string $plugin ): void {
		self::record( 'plugin.activated', array( 'plugin' => $plugin ) );
	}

	public static function on_plugin_deactivated( string $plugin ): void {
		self::record( 'plugin.deactivated', array( 'plugin' => $plugin ) );
	}

	public static function on_plugin_deleted( string $plugin ): void {
		self::record( 'plugin.deleted', array( 'plugin' => $plugin ) );
	}

	public static function on_switch_theme( string $name ): void {
		self::record( 'theme.switched', array( 'theme' => $name ) );
	}

	/**
	 * @param mixed               $upgrader
	 * @param array<string,mixed> $extra
	 */
	public static function on_upgrade( $upgrader, array $extra = array() ): void {
		$items = array();
		foreach ( array( 'plugins', 'themes' ) as $key ) {
			if ( isset( $extra[ $key ] ) && is_array( $extra[ $key ] ) ) {
				$items = array_merge( $items, array_map( 'strval', $extra[ $key ] ) );
			}
		}
		self::record(
			'code.updated',
			array(
				'action' => isset( $extra['action'] ) ? (string) $extra['action'] : '',
				'items'  => array_slice( $items, 0, 20 ),
				'kind'   => isset( $extra['type'] ) ? (string) $extra['type'] : '',
			)
		);
	}

	public static function on_updated_option( string $option ): void {
		$watched = function_exists( 'apply_filters' )
			? (array) apply_filters( 'patronage_logging_watched_options', self::WATCHED_OPTIONS )
			: self::WATCHED_OPTIONS;
		if ( in_array( $option, $watched, true ) ) {
			self::record( 'option.updated', array( 'option' => $option ) );
		}
	}

	/** @param array<string,mixed> $item */
	public static function on_app_password_created( int $user_id, array $item = array() ): void {
		self::record( 'app_password.created', array( 'name' => self::item_name( $item ), 'userId' => $user_id ) );
	}

	/** @param array<string,mixed> $item */
	public static function on_app_password_deleted( int $user_id, array $item = array() ): void {
		self::record( 'app_password.deleted', array( 'name' => self::item_name( $item ), 'userId' => $user_id ) );
	}

	/**
	 * @param mixed               $user
	 * @param array<string,mixed> $item
	 */
	public static function on_app_password_used( $user, array $item = array() ): void {
		self::record( 'app_password.used', array( 'name' => self::item_name( $item ), 'userId' => self::user_id( $user ) ) );
	}

	/** @param mixed $post */
	public static function on_post_status( string $new_status, string $old_status, $post ): void {
		if ( $new_status === $old_status || 'auto-draft' === $new_status || 'inherit' === $new_status ) {
			return;
		}
		self::record(
			'content.status',
			array(
				'from'     => $old_status,
				'postId'   => is_object( $post ) && isset( $post->ID ) ? (int) $post->ID : 0,
				'postType' => is_object( $post ) && isset( $post->post_type ) ? (string) $post->post_type : '',
				'to'       => $new_status,
			)
		);
	}

	/**
	 * WPGraphQL reads arrive as POST too, so a GraphQL request counts as a
	 * write only when its operation is a mutation.
	 *
	 * @param mixed $query
	 * @param mixed $operation
	 */
	public static function on_graphql_request( $query, $operation = null ): void {
		if ( is_string( $query ) && self::is_mutation( $query ) ) {
			self::record( 'graphql.mutation', array( 'operation' => is_string( $operation ) ? substr( $operation, 0, 100 ) : '' ) );
		}
	}

	public static function is_mutation( string $query ): bool {
		$without_comments = (string) preg_replace( '/#[^\n]*/', '', $query );
		return 1 === preg_match( '/(?:^|\})\s*mutation\b/i', $without_comments );
	}

	public static function flush(): void {
		if ( null === self::$config ) {
			return;
		}

		$request = self::request_context( $_SERVER );
		$status  = http_response_code();
		$status  = is_int( $status ) ? $status : 200;
		$user_id = function_exists( 'get_current_user_id' ) ? (int) get_current_user_id() : 0;

		if ( ! self::worth_keeping( $request, $status, $user_id, count( self::$actions ) ) ) {
			return;
		}

		$event = array(
			'actions'    => self::$actions,
			'durationMs' => (int) round( ( microtime( true ) - self::$started ) * 1000 ),
			'request'    => $request,
			'site'       => self::$config->site,
			'source'     => 'wordpress',
			'status'     => $status,
			'timestamp'  => gmdate( 'Y-m-d\TH:i:s.v\Z' ),
			'userId'     => $user_id,
		);
		if ( self::$dropped > 0 ) {
			$event['actionsDropped'] = self::$dropped;
		}

		( new Patronage_Logging_Spool( self::$config->spool_dir ) )->append( $event );
		self::$actions = array();
		self::$dropped = 0;
	}

	/**
	 * Keep requests that did something, wrote something, failed, or were a
	 * signed-in person in wp-admin. Skip the stream of anonymous reads (the
	 * headless front end's WPGraphQL queries), which Cloudflare's own logs cover.
	 *
	 * @param array<string,mixed> $request
	 */
	public static function worth_keeping( array $request, int $status, int $user_id, int $actions ): bool {
		if ( $actions > 0 || $status >= 500 ) {
			return true;
		}
		$write = ! in_array( $request['method'] ?? 'GET', array( 'GET', 'HEAD', 'OPTIONS' ), true );
		$kind  = $request['kind'] ?? 'front';
		// GraphQL writes are recorded as actions by on_graphql_request().
		if ( $write && in_array( $kind, array( 'admin', 'ajax', 'login', 'rest', 'xmlrpc' ), true ) ) {
			return true;
		}
		return 'admin' === $kind && $user_id > 0;
	}

	/**
	 * Method, kind and path without the query string, plus where it came from.
	 * No bodies, cookies or headers beyond these.
	 *
	 * @param array<string,mixed> $server
	 * @return array<string,mixed>
	 */
	public static function request_context( array $server ): array {
		$cli    = defined( 'WP_CLI' ) && WP_CLI;
		$uri    = isset( $server['REQUEST_URI'] ) ? (string) $server['REQUEST_URI'] : '';
		$path   = substr( (string) strtok( $uri, '?' ), 0, 200 );
		$method = $cli ? 'CLI' : strtoupper( isset( $server['REQUEST_METHOD'] ) ? (string) $server['REQUEST_METHOD'] : 'GET' );

		$context = array(
			'kind'   => $cli ? 'cli' : self::kind( $path ),
			'method' => $method,
			'path'   => $path,
		);

		$ip = $server['HTTP_CF_CONNECTING_IP'] ?? $server['REMOTE_ADDR'] ?? '';
		if ( is_string( $ip ) && '' !== $ip ) {
			$context['ip'] = $ip;
		}
		if ( isset( $server['HTTP_CF_RAY'] ) && is_string( $server['HTTP_CF_RAY'] ) ) {
			$context['cfRay'] = substr( $server['HTTP_CF_RAY'], 0, 64 );
		}
		if ( isset( $server['HTTP_USER_AGENT'] ) && is_string( $server['HTTP_USER_AGENT'] ) ) {
			$context['userAgent'] = substr( $server['HTTP_USER_AGENT'], 0, 200 );
		}
		return $context;
	}

	public static function kind( string $path ): string {
		return match ( true ) {
			str_contains( $path, '/wp-admin/admin-ajax.php' ) => 'ajax',
			str_contains( $path, '/wp-admin' ) => 'admin',
			str_contains( $path, '/wp-login.php' ) => 'login',
			str_contains( $path, '/wp-json' ) => 'rest',
			str_contains( $path, '/graphql' ) => 'graphql',
			str_contains( $path, '/xmlrpc.php' ) => 'xmlrpc',
			str_contains( $path, '/wp-cron.php' ) => 'cron',
			default => 'front',
		};
	}

	/**
	 * The name tried at login, kept so repeated attempts can be grouped. An
	 * email address is replaced by a short hash, because events hold no emails.
	 */
	public static function login_identifier( string $username ): string {
		$username = trim( $username );
		if ( str_contains( $username, '@' ) ) {
			return 'email-sha256:' . substr( hash( 'sha256', strtolower( $username ) ), 0, 16 );
		}
		return substr( $username, 0, 60 );
	}

	/** @param mixed $user */
	private static function user_id( $user ): int {
		return is_object( $user ) && isset( $user->ID ) ? (int) $user->ID : 0;
	}

	/** @param array<string,mixed> $item */
	private static function item_name( array $item ): string {
		return isset( $item['name'] ) ? substr( (string) $item['name'], 0, 60 ) : '';
	}
}

/**
 * Flattens spooled request events and host log lines into rows of the
 * `wordpress_events_v1` table (ADR 0028): one row per action, with the
 * request's context copied onto it, one `request` row for a request kept with
 * no actions, and one `log.line` row per log line. Every row has every column,
 * null where it does not apply. Rows are built when shipping, not when
 * spooling, so a spool written by an older version ships the same way.
 */
final class Patronage_Logging_Rows {
	/** The table's columns, in the order ADR 0028 lists them. */
	public const COLUMNS = array(
		'ts',
		'site',
		'environment',
		'type',
		'request_id',
		'method',
		'kind',
		'path',
		'status',
		'duration_ms',
		'ip',
		'user_agent',
		'user_id',
		'subject_user_id',
		'username',
		'object',
		'from_value',
		'to_value',
		'message',
		'file',
		'raw',
	);

	/**
	 * Actions done to a user, where the action's userId is that user and the
	 * request's signed-in user is the one who acted. In every other action a
	 * userId is the one who acted.
	 */
	private const SUBJECT_TYPES = array(
		'app_password.created',
		'app_password.deleted',
		'user.created',
		'user.deleted',
		'user.role_changed',
	);

	/** Action fields that name the thing acted on, first match wins. */
	private const OBJECT_FIELDS = array( 'plugin', 'theme', 'option', 'name', 'operation' );

	private const FLAGS = JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE;

	/**
	 * @param array<string,mixed> $event A spooled request event.
	 * @return list<array<string,mixed>>
	 */
	public static function from_event( array $event, Patronage_Logging_Config $config ): array {
		$request = isset( $event['request'] ) && is_array( $event['request'] ) ? $event['request'] : array();
		$actor   = self::id_or_null( $event['userId'] ?? null );
		$base    = self::empty_row(
			array(
				'duration_ms' => self::int_or_null( $event['durationMs'] ?? null ),
				'environment' => $config->environment,
				'ip'          => self::string_or_null( $request['ip'] ?? null ),
				'kind'        => self::string_or_null( $request['kind'] ?? null ),
				'method'      => self::string_or_null( $request['method'] ?? null ),
				'path'        => self::string_or_null( $request['path'] ?? null ),
				'request_id'  => self::string_or_null( $request['cfRay'] ?? null ),
				'site'        => is_string( $event['site'] ?? null ) && '' !== $event['site'] ? $event['site'] : $config->site,
				'status'      => self::int_or_null( $event['status'] ?? null ),
				'ts'          => is_string( $event['timestamp'] ?? null ) ? $event['timestamp'] : self::now(),
				'user_agent'  => self::string_or_null( $request['userAgent'] ?? null ),
				'user_id'     => $actor,
			)
		);

		$actions = isset( $event['actions'] ) && is_array( $event['actions'] ) ? array_values( array_filter( $event['actions'], 'is_array' ) ) : array();
		$rows    = array();

		foreach ( $actions as $action ) {
			$rows[] = self::action_row( $base, $action, $actor );
		}

		$dropped = self::int_or_null( $event['actionsDropped'] ?? null );
		if ( null !== $dropped && $dropped > 0 ) {
			$rows[] = array_merge(
				$base,
				array(
					'raw'      => self::json( array( 'count' => $dropped, 'type' => 'actions.dropped' ) ),
					'to_value' => (string) $dropped,
					'type'     => 'actions.dropped',
				)
			);
		}

		if ( array() === $rows ) {
			$rows[] = array_merge(
				$base,
				array(
					'raw'  => self::json( $event ),
					'type' => 'request',
				)
			);
		}

		return $rows;
	}

	/**
	 * @param array<string,mixed> $base
	 * @param array<string,mixed> $action
	 * @return array<string,mixed>
	 */
	private static function action_row( array $base, array $action, ?int $actor ): array {
		$type    = is_string( $action['type'] ?? null ) && '' !== $action['type'] ? $action['type'] : 'unknown';
		$user_id = self::id_or_null( $action['userId'] ?? null );
		$subject = in_array( $type, self::SUBJECT_TYPES, true );

		$row = array(
			'from_value'      => self::value( $action['from'] ?? null ),
			'object'          => self::object( $action ),
			'raw'             => self::json( $action ),
			'subject_user_id' => $subject ? $user_id : null,
			'to_value'        => self::value( $action['to'] ?? null ),
			'type'            => $type,
			'user_id'         => $subject ? $actor : ( $user_id ?? $actor ),
			'username'        => self::string_or_null( $action['username'] ?? null ),
		);

		return array_merge( $base, $row );
	}

	/**
	 * The plugin, theme, option, app password name or GraphQL operation an
	 * action names; a post as `<post type>:<id>`; updated plugins and themes
	 * as a comma-separated list.
	 *
	 * @param array<string,mixed> $action
	 */
	private static function object( array $action ): ?string {
		foreach ( self::OBJECT_FIELDS as $field ) {
			$value = self::string_or_null( $action[ $field ] ?? null );
			if ( null !== $value ) {
				return $value;
			}
		}
		$post_id = self::id_or_null( $action['postId'] ?? null );
		if ( null !== $post_id ) {
			$type = self::string_or_null( $action['postType'] ?? null ) ?? 'post';
			return $type . ':' . $post_id;
		}
		if ( isset( $action['items'] ) && is_array( $action['items'] ) ) {
			return self::value( $action['items'] );
		}
		return null;
	}

	/**
	 * One row per line of a host log file.
	 */
	public static function from_line( string $line, string $file, Patronage_Logging_Config $config ): array {
		$ts = self::line_time( $line ) ?? self::now();
		return self::empty_row(
			array(
				'environment' => $config->environment,
				'file'        => $file,
				'message'     => $line,
				'raw'         => self::json( array( 'file' => $file, 'line' => $line ) ),
				'site'        => $config->site,
				'ts'          => $ts,
				'type'        => 'log.line',
			)
		);
	}

	/**
	 * The time a line starts with, in the formats Cloudways' logs use: the
	 * common log format (`[03/Dec/2026:10:00:00 +0000]`, access logs) and
	 * PHP's error log (`[03-Dec-2026 10:00:00 UTC]`). Null when it has neither,
	 * and the row takes the time it was shipped.
	 */
	public static function line_time( string $line ): ?string {
		$head = substr( $line, 0, 300 );
		if ( 1 === preg_match( '/\[(\d{2}\/[A-Za-z]{3}\/\d{4}:\d{2}:\d{2}:\d{2} [+-]\d{4})\]/', $head, $match ) ) {
			$time = DateTimeImmutable::createFromFormat( '!d/M/Y:H:i:s O', $match[1] );
		} elseif ( 1 === preg_match( '/^\[(\d{2}-[A-Za-z]{3}-\d{4} \d{2}:\d{2}:\d{2}) ([A-Za-z_\/+-]+)\]/', $head, $match ) ) {
			try {
				$time = DateTimeImmutable::createFromFormat( '!d-M-Y H:i:s', $match[1], new DateTimeZone( $match[2] ) );
			} catch ( Exception ) {
				$time = false;
			}
		} else {
			return null;
		}
		if ( false === $time ) {
			return null;
		}
		return $time->setTimezone( new DateTimeZone( 'UTC' ) )->format( 'Y-m-d\TH:i:s.v\Z' );
	}

	/**
	 * @param array<string,mixed> $values
	 * @return array<string,mixed>
	 */
	private static function empty_row( array $values ): array {
		$row = array_fill_keys( self::COLUMNS, null );
		foreach ( $values as $column => $value ) {
			$row[ $column ] = $value;
		}
		return $row;
	}

	/** A role list joins with commas; anything else is a string, or null when empty. */
	private static function value( mixed $value ): ?string {
		if ( is_array( $value ) ) {
			$value = implode( ',', array_map( 'strval', array_filter( $value, 'is_scalar' ) ) );
		}
		return self::string_or_null( $value );
	}

	private static function string_or_null( mixed $value ): ?string {
		if ( ! is_scalar( $value ) || is_bool( $value ) ) {
			return null;
		}
		$value = (string) $value;
		return '' === $value ? null : $value;
	}

	private static function int_or_null( mixed $value ): ?int {
		if ( is_int( $value ) ) {
			return $value;
		}
		return is_string( $value ) && ctype_digit( $value ) ? (int) $value : null;
	}

	/** A user or post id; zero means none (an anonymous request), so it is null too. */
	private static function id_or_null( mixed $value ): ?int {
		$value = self::int_or_null( $value );
		return null === $value || $value <= 0 ? null : $value;
	}

	private static function json( array $value ): string {
		return (string) json_encode( $value, self::FLAGS );
	}

	private static function now(): string {
		return gmdate( 'Y-m-d\TH:i:s.v\Z' );
	}
}

/**
 * Sends spooled events and new lines from the host's log files to the stream,
 * as rows of the `wordpress_events_v1` table.
 * Runs from `wp patronage-logging ship` on a server cron, or from WP-Cron when
 * PATRONAGE_LOGGING_WP_CRON is true.
 */
final class Patronage_Logging_Shipper {
	private const BATCH_RECORDS   = 500;
	/** Basin takes requests up to 5 MB; stay well under it. */
	private const BATCH_BYTES     = 3 * 1024 * 1024;
	private const MAX_FILE_BYTES  = 5 * 1024 * 1024;
	private const MAX_LINE_LENGTH = 8192;

	/** @var callable(string,string):bool */
	private $send;

	/**
	 * @param callable(string,string):bool|null $send Posts a JSON body; true on success.
	 */
	public function __construct( private readonly Patronage_Logging_Config $config, ?callable $send = null ) {
		$this->send = $send ?? array( $this, 'post' );
	}

	/**
	 * @return array{events:int,lines:int,rows:int,errors:list<string>}
	 */
	public function run(): array {
		$spool  = new Patronage_Logging_Spool( $this->config->spool_dir );
		$result = array(
			'errors' => array(),
			'events' => 0,
			'lines'  => 0,
			'rows'   => 0,
		);

		if ( ! $spool->ensure_dir() ) {
			$result['errors'][] = 'spool folder is not writable';
			return $result;
		}

		$lock = $spool->open_lock( 'ship.lock' );
		if ( null === $lock || ! flock( $lock, LOCK_EX | LOCK_NB ) ) {
			$result['errors'][] = 'another ship run is in progress';
			return $result;
		}

		try {
			foreach ( $spool->claim() as $file ) {
				$events = Patronage_Logging_Spool::read( $file );
				$rows   = array();
				foreach ( $events as $event ) {
					array_push( $rows, ...Patronage_Logging_Rows::from_event( $event, $this->config ) );
				}
				if ( ! $this->send_all( $rows ) ) {
					$result['errors'][] = 'sending events failed; will retry';
					break;
				}
				$result['events'] += count( $events );
				$result['rows']   += count( $rows );
				@unlink( $file ); // phpcs:ignore WordPress.PHP.NoSilencedErrors
			}

			foreach ( $this->log_files() as $path ) {
				$sent = $this->ship_file( $path );
				if ( null === $sent ) {
					$result['errors'][] = 'sending ' . basename( $path ) . ' failed; will retry';
					continue;
				}
				$result['lines'] += $sent;
				$result['rows']  += $sent;
			}
		} finally {
			flock( $lock, LOCK_UN );
			fclose( $lock );
		}

		return $result;
	}

	/**
	 * @return list<string>
	 */
	public function log_files(): array {
		$paths = array();
		foreach ( $this->config->files as $pattern ) {
			$matches = glob( $pattern );
			if ( false !== $matches ) {
				foreach ( $matches as $match ) {
					if ( is_file( $match ) && is_readable( $match ) ) {
						$paths[] = $match;
					}
				}
			}
		}
		$paths = array_values( array_unique( $paths ) );
		sort( $paths );
		return $paths;
	}

	/**
	 * Send the complete lines added since the last run. A file that shrank or
	 * was replaced (log rotation) starts again from the top.
	 */
	public function ship_file( string $path ): ?int {
		$state_path = $this->config->spool_dir . '/files.json';
		$state      = is_file( $state_path ) ? json_decode( (string) file_get_contents( $state_path ), true ) : array();
		$state      = is_array( $state ) ? $state : array();
		$stat       = @stat( $path ); // phpcs:ignore WordPress.PHP.NoSilencedErrors

		if ( false === $stat ) {
			return 0;
		}

		$previous = isset( $state[ $path ] ) && is_array( $state[ $path ] ) ? $state[ $path ] : array();
		$offset   = (int) ( $previous['offset'] ?? 0 );
		if ( (int) ( $previous['inode'] ?? $stat['ino'] ) !== (int) $stat['ino'] || $stat['size'] < $offset ) {
			$offset = 0;
		}
		if ( $stat['size'] === $offset ) {
			return 0;
		}

		$handle = @fopen( $path, 'rb' ); // phpcs:ignore WordPress.PHP.NoSilencedErrors
		if ( false === $handle ) {
			return 0;
		}
		fseek( $handle, $offset );
		$chunk = (string) fread( $handle, self::MAX_FILE_BYTES );
		fclose( $handle );

		$end = strrpos( $chunk, "\n" );
		if ( false === $end ) {
			return 0;
		}
		$chunk = substr( $chunk, 0, $end + 1 );

		$records = array();
		foreach ( explode( "\n", rtrim( $chunk, "\n" ) ) as $line ) {
			if ( '' === trim( $line ) ) {
				continue;
			}
			$records[] = Patronage_Logging_Rows::from_line( substr( rtrim( $line, "\r" ), 0, self::MAX_LINE_LENGTH ), basename( $path ), $this->config );
		}

		if ( ! $this->send_all( $records ) ) {
			return null;
		}

		$state[ $path ] = array(
			'inode'  => (int) $stat['ino'],
			'offset' => $offset + strlen( $chunk ),
		);
		file_put_contents( $state_path, (string) json_encode( $state ), LOCK_EX );
		return count( $records );
	}

	/**
	 * @param list<array<string,mixed>> $records
	 */
	private function send_all( array $records ): bool {
		$flags = JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE;
		$batch = array();
		$bytes = 2;

		foreach ( $records as $record ) {
			$encoded = json_encode( $record, $flags );
			if ( false === $encoded ) {
				continue;
			}
			$size = strlen( $encoded ) + 1;
			if ( array() !== $batch && ( count( $batch ) >= self::BATCH_RECORDS || $bytes + $size > self::BATCH_BYTES ) ) {
				if ( ! $this->send_batch( $batch ) ) {
					return false;
				}
				$batch = array();
				$bytes = 2;
			}
			$batch[] = $encoded;
			$bytes  += $size;
		}

		return array() === $batch || $this->send_batch( $batch );
	}

	/**
	 * @param list<string> $encoded Records already encoded as JSON.
	 */
	private function send_batch( array $encoded ): bool {
		return ( $this->send )( $this->config->endpoint, '[' . implode( ',', $encoded ) . ']' );
	}

	private function post( string $endpoint, string $body ): bool {
		if ( ! function_exists( 'wp_remote_post' ) ) {
			return false;
		}
		$response = wp_remote_post(
			$endpoint,
			array(
				'body'    => $body,
				'headers' => array(
					'Authorization' => 'Bearer ' . $this->config->token,
					'Content-Type'  => 'application/json',
				),
				'timeout' => 15,
			)
		);
		if ( is_wp_error( $response ) ) {
			return false;
		}
		$code = (int) wp_remote_retrieve_response_code( $response );
		return $code >= 200 && $code < 300;
	}
}

/**
 * `wp patronage-logging ship|status|test`. With logging off, each says so and
 * exits cleanly, so a server cron set up ahead of time does no harm.
 */
final class Patronage_Logging_Command {
	/**
	 * Send spooled events and new log-file lines to the stream.
	 */
	public function ship(): void {
		$config = Patronage_Logging_Config::from_constants();
		if ( null === $config ) {
			return;
		}
		$result = ( new Patronage_Logging_Shipper( $config ) )->run();
		foreach ( $result['errors'] as $error ) {
			WP_CLI::warning( $error );
		}
		WP_CLI::log( sprintf( 'Sent %d events and %d log lines as %d rows.', $result['events'], $result['lines'], $result['rows'] ) );
	}

	/**
	 * Show whether logging is on and what it will send.
	 */
	public function status(): void {
		$config = Patronage_Logging_Config::from_constants();
		if ( null === $config ) {
			WP_CLI::log( 'Logging is off: PATRONAGE_LOGGING_ENDPOINT and PATRONAGE_LOGGING_TOKEN are not both set.' );
			return;
		}
		$shipper = new Patronage_Logging_Shipper( $config );
		WP_CLI::log( 'Logging is on.' );
		WP_CLI::log( 'Site: ' . $config->site );
		WP_CLI::log( 'Environment: ' . $config->environment );
		WP_CLI::log( 'Spool: ' . $config->spool_dir );
		WP_CLI::log( 'WP-Cron shipping: ' . ( $config->wp_cron ? 'on' : 'off' ) );
		foreach ( $shipper->log_files() as $path ) {
			WP_CLI::log( 'Log file: ' . $path );
		}
	}

	/**
	 * Send one test event straight to the stream.
	 */
	public function test(): void {
		$config = Patronage_Logging_Config::from_constants();
		if ( null === $config ) {
			WP_CLI::error( 'Logging is off.' );
		}
		Patronage_Logging_Recorder::register( $config );
		Patronage_Logging_Recorder::record( 'logging.test' );
		Patronage_Logging_Recorder::flush();
		$result = ( new Patronage_Logging_Shipper( $config ) )->run();
		if ( array() !== $result['errors'] ) {
			WP_CLI::error( implode( '; ', $result['errors'] ) );
		}
		WP_CLI::success( sprintf( 'Sent %d events as %d rows.', $result['events'], $result['rows'] ) );
	}
}

if ( defined( 'PATRONAGE_LOGGING_TESTING' ) ) {
	return;
}

if ( defined( 'WP_CLI' ) && WP_CLI ) {
	WP_CLI::add_command( 'patronage-logging', 'Patronage_Logging_Command' );
}

$patronage_logging_config = Patronage_Logging_Config::from_constants();

if ( null !== $patronage_logging_config ) {
	Patronage_Logging_Recorder::register( $patronage_logging_config );

	if ( $patronage_logging_config->wp_cron ) {
		add_filter(
			'cron_schedules',
			static function ( array $schedules ): array {
				$schedules['patronage_logging_five_minutes'] = array(
					'display'  => 'Every five minutes',
					'interval' => 300,
				);
				return $schedules;
			}
		);
		add_action(
			'patronage_logging_ship',
			static function () use ( $patronage_logging_config ): void {
				( new Patronage_Logging_Shipper( $patronage_logging_config ) )->run();
			}
		);
		add_action(
			'init',
			static function (): void {
				if ( ! wp_next_scheduled( 'patronage_logging_ship' ) ) {
					wp_schedule_event( time() + 60, 'patronage_logging_five_minutes', 'patronage_logging_ship' );
				}
			}
		);
	}
}

unset( $patronage_logging_config );
