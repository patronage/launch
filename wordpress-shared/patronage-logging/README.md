# Patronage Logging

A WordPress mu-plugin that records security-relevant events and ships them, with the host's own log files, as rows of the `wordpress_events_v1` table to a Basin Pipelines stream, whose sink writes them into a Log catalog. It is for hosts with no Logpush, such as Cloudways. The decision is [ADR 0028](../../docs/adr/0028-logs-as-tables-in-a-log-catalog.md), which superseded [ADR 0016](../../docs/adr/0016-logs-to-r2-through-logpush.md); the privacy rules are unchanged.

**It does nothing unless configured.** Without both `PATRONAGE_LOGGING_ENDPOINT` and `PATRONAGE_LOGGING_TOKEN`, it registers no hooks, writes no files and makes no requests, and `wp patronage-logging ship` exits quietly. Both WordPress installs ship it in that state.

## What it records

One event per request that did something worth keeping:

- logins, failed logins (with the username tried, or a short hash when it is an email address) and logouts;
- users created, deleted or given a new role;
- plugins activated, deactivated, deleted or updated, themes switched or updated;
- changes to `siteurl`, `home`, `admin_email`, `users_can_register` and `default_role` (filter `patronage_logging_watched_options` to add more);
- application passwords created, deleted or used;
- content status changes (published, trashed and so on);
- WPGraphQL mutations, writes to wp-admin, admin-ajax, REST, XML-RPC or the login form, page views by a signed-in person in wp-admin, and any 5xx response.

Anonymous reads, such as the headless front end's WPGraphQL queries (which arrive as POST), are skipped: Cloudflare's own logs cover that traffic.

Each event has the method, the kind of request, the path without its query string, status, duration, user id, client IP (`CF-Connecting-IP` when present), `cf-ray`, user agent and the list of actions. It holds no request bodies, cookies, passwords, post content or email addresses.

With `PATRONAGE_LOGGING_FILES` set, new lines from those files go to the same stream too.

## Rows

The shipper turns what it sends into rows of `wordpress_events_v1`. ADR 0028 lists the columns; `Patronage_Logging_Rows::COLUMNS` holds them in code. Every row has every column, null where it doesn't apply.

- **One row per action**, with the request's `ts`, `request_id` (`cf-ray`), `method`, `kind`, `path`, `status`, `duration_ms`, `ip` and `user_agent` copied onto it. `type` is the action, such as `login.failed` or `plugin.activated`.
- **One `request` row** for a request kept with no actions (a write, a 5xx, a signed-in wp-admin view).
- **One `actions.dropped` row** when a request had more than 50 actions, with the number left out in `to_value`.
- **One `log.line` row per host log line**, with the line in `message` and the file's name in `file`. `ts` is the line's own time when it starts with an access-log or PHP error-log timestamp, otherwise the time it was shipped.

How an action's fields map to columns:

| Column | From |
| --- | --- |
| `user_id` | who acted: the action's `userId` for logins, logouts and app passwords used, otherwise the request's signed-in user. Null when no one was signed in. |
| `subject_user_id` | who it was done to: the user created, deleted or given a role, or whose app password was created or deleted |
| `username` | the login tried at a failed login, an email address already a hash (`email-sha256:…`) |
| `object` | the plugin, theme, option, app password name or GraphQL operation; a post as `<post type>:<id>`; updated plugins and themes, comma-separated |
| `from_value`, `to_value` | old and new roles (comma-separated) or post statuses |
| `raw` | the action as JSON; for a `request` row, the spooled event; for a `log.line` row, `{"file", "line"}` |

`site` comes from the spooled event (`PATRONAGE_LOGGING_SITE` when it was recorded) and `environment` from `PATRONAGE_LOGGING_ENVIRONMENT`. Rows are built when the shipper runs, so a spool written by an older version of the plugin ships the same way.

## How it ships

A request never waits on the network. Events are appended to a spool file at shutdown, and `wp patronage-logging ship` turns the spool and any new log lines into rows and sends them in batches. Batches stay under 500 rows and 3 MB, inside Basin's 5 MB request limit. A failed send keeps everything for the next run. Requests hold a shared lock while they append and the shipper an exclusive one while it moves the spool aside, so no event is written to a file already being sent. Log files are read from a saved offset, and a rotated file starts again from the top.

The spool lives in the host's private folder beside the web root when there is one (Cloudways: `private_html/patronage-logging`), otherwise in a folder of the system temp folder named for this install. The folder is created setgid and group-writable, and its files group-writable, because the cron user and the PHP-FPM user usually differ and share a group; whichever runs first creates them. Its files end in `.php` and start with an exit line, so a web server that can reach them runs them instead of serving them.

The token can only send. Whoever takes over the server can add noise but cannot read or delete what already left.

## Configuration

```php
// Required, both. packages/logging's provision script prints them: the
// wordpress_events_v1 stream's ingest endpoint and this site's own send-only
// token (--wordpress-site <host>). Never share a token between sites.
define( 'PATRONAGE_LOGGING_ENDPOINT', 'https://<stream id>.ingest.cloudflare.com' );
define( 'PATRONAGE_LOGGING_TOKEN', 'send-only Pipelines token' );

// Optional: host log files to ship. Cloudways keeps an app's logs in ../logs.
define( 'PATRONAGE_LOGGING_FILES', array( dirname( ABSPATH ) . '/logs/*.log' ) );

// Optional.
define( 'PATRONAGE_LOGGING_SITE', 'cms.example.org' );      // defaults to the home URL's host
define( 'PATRONAGE_LOGGING_ENVIRONMENT', 'staging' );        // defaults to wp_get_environment_type()
define( 'PATRONAGE_LOGGING_SPOOL_DIR', '/path/outside/webroot' );
define( 'PATRONAGE_LOGGING_WP_CRON', true );                 // ship every five minutes from WP-Cron
```

## Run the shipper

On a host with a server cron (Cloudways: Application, Cron Job Management), run every five minutes:

```bash
cd /path/to/public_html && wp patronage-logging ship --quiet
```

Without a server cron, set `PATRONAGE_LOGGING_WP_CRON` instead, which depends on site traffic.

`wp patronage-logging status` shows what is configured and which log files match, and `wp patronage-logging test` sends one `logging.test` row.

Upgrading from 1.x, point `PATRONAGE_LOGGING_ENDPOINT` at the new `wordpress_events_v1` stream: the old stream took any JSON, and this version sends typed rows.

## Tests

`pnpm --filter @patronage/wordpress-logging test` runs plain PHP tests: the row mapping, the spool and shipper, and one that loads the plugin with nothing configured and checks it registers no hooks. The spool permission check needs a real `chmod`, so it fails inside a sandbox that blocks setgid.

## Install

With Composer, `composer require patronage/launch-logging` from Launch's Composer repository, and add a one-line loader: see [Installing with Composer](../README.md#installing-with-composer). This repo's WordPress installs copy `patronage-logging.php` into `wp-content/mu-plugins/` in `bin/build.sh` instead.
