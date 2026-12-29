# @patronage/launch-logging

## 0.5.1

### Patch Changes

- Updated dependencies [94f21d4]
  - @patronage/access@0.3.2

## 0.5.0

### Minor Changes

- 52ecfda: `withProbeGuard` and `isProbePath` answer more scanner paths by default: any path segment starting with a dot (except `/.well-known/` and `/.rsc`), segments ending in `.git` or `~`, SSH key names, `/actuator`, `_debugbar`, `_ignition`, `_profiler`, `server-status`, CVS files, and files ending in `.sql` (also compressed), `.bak` or `.tfvars`. If your site serves one of these, add it to `allow`.

  New `endings` option for kinds of file that some sites do serve, with `PROBE_FILE_ENDINGS` as the shared list (`.zip`, `.gz`, `.log`, `.yml`, `/config.json` and others). File endings are never matched under `/wp-content/uploads/`, `/media/`, `/api/`, `/admin/`, `/_next/` or `/_emdash/`.

### Patch Changes

- Updated dependencies to their latest minor and patch releases.

## 0.4.0

### Minor Changes

- 942697f: Provision a Log catalog (ADR 0028). `@patronage/launch-logging/cloudflare` adds `ensureCatalog`, `ensureLogTable`, the `worker_events_v1` and `wordpress_events_v1` table definitions, their schemas and pipeline SQL (`worker_events_v1` types a few common fields and keeps the whole wide event in `raw` for `json_get_*` reads at query time), catalog write and read token helpers, and `streamDestination` for a Logpush job that posts to a stream. `LogpushJobSpec` now takes its destination as `to`, either an R2 folder or a stream. `ensureWordPressStream` is removed: WordPress sends rows to the `wordpress_events_v1` stream instead. The catalog write token grants catalog writes on the account and object writes on the bucket, since Pipelines refuses a sink token scoped to the bucket alone, and the sink and Logpush writes retry for up to a minute while a newly minted token spreads (`ApiClientOptions.wait` sets how retries wait). `withRequestLog` also takes an entry whose `fetch` is typed with the Workers runtime's full `ExecutionContext`, such as EmDash's. `logging:provision --wordpress-site <host>` (repeatable) mints each WordPress site its own send-only token, so a compromised site's token can be revoked alone; WordPress no longer shares the Logpush job's token. `withRequestLog` takes an `identify` hook that records who signed in as `authentication`, and `@patronage/launch-logging/access` adds `accessIdentity()`, which verifies a request's Cloudflare Access token (the browser's, or the one the MCP gateway forwards) and records an opaque id, never an email.

### Patch Changes

- f0eb5d1: Updated dependencies to their latest minor and patch releases.

## 0.3.0

### Minor Changes

- 1aaa0e3: `withDataCacheLog(handler)` wraps a framework data cache handler, such as vinext's KV `kvDataAdapter`, so each request's wide event gets `dataCache` totals (`hits`, `stale`, `misses`, `readErrors`, `writeErrors`) and a read or write that fails logs a `data_cache.error` warning instead of passing silently. An upstream call that fails after the request's event was emitted, such as a stale entry's background refresh, now logs its own `upstream.failed` line with `afterResponse: true` and the event's `requestId`.

## 0.2.0

### Minor Changes

- d520291: Add `withProbeGuard` and `isProbePath`: a Worker-entry guard that answers scanner paths such as `/.env`, `/wp-login.php`, `/xmlrpc.php` and `/cgi-bin/` with an empty 404 before the app runs. Put it inside `withRequestLog`, which marks a guarded request's event `probe: true`. Sites pass `allow` and `extra` to adjust the shared list. Also exported from `@patronage/launch-logging/probe`, which has no dependencies.

## 0.1.0

### Minor Changes

- b0bd828: First npm releases. `@patronage/launch-images` (formerly the private `@launch/images`) serves CMS images through the Cloudflare Images binding. `@patronage/launch-logging` publishes the Worker wide-event wrapper and the Cloudflare log-store helpers. `@patronage/launch-wpgraphql` is the framework-neutral WPGraphQL transport taken out of the headless WordPress front-end: Access service token and preview identity, persisted query IDs, Smart Cache tags, typed read errors and `upstream.wordpress` timing.
