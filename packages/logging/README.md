# @patronage/launch-logging

Logging for Launch's Workers and the provisioning for a Log catalog. The Worker wrapper and the Cloudflare helpers are on npm as `@patronage/launch-logging`; the `logging:provision` command runs only inside the Launch repo. See [ADR 0028](../../docs/adr/0028-logs-as-tables-in-a-log-catalog.md) for the decision (it supersedes [ADR 0016](../../docs/adr/0016-logs-to-r2-through-logpush.md)) and [`docs/spikes/43-logging-logpush.md`](../../docs/spikes/43-logging-logpush.md) for the Logpush evidence.

Logging is optional. With nothing configured, each Worker prints one JSON line per request to its console, and nothing else happens. Workers Logs keeps those lines for seven days when the Worker's `cloudflare.config.ts` turns observability on, as Launch's Workers do.

| Export | Use |
| --- | --- |
| `withRequestLog(entry, { service })` | Wrap a Worker's fetch entry (vinext's included) so every request emits one evlog wide event as a JSON console line: method, path without the query, status, duration, `cf-ray`, colo, country and ASN, plus `cache` (vinext's page cache result: `HIT`, `STALE` or `MISS`) and `upstream` totals. Build assets are skipped. Other handlers on the entry are kept. |
| `withProbeGuard(entry, { allow?, extra? })` | Answer scanner paths (`/.env`, `/wp-login.php`, `/cgi-bin/…`) with an empty 404 without calling the entry. Also at `@patronage/launch-logging/probe`, which imports nothing, with `isProbePath(pathname, options?)`. See [Probe guard](#probe-guard). |
| `timeUpstream(name, work)` | Time a call to an upstream and add it to the request's `upstream.<name>` as `{ calls, errors, ms }`. Outside a wrapped request it only runs `work`. |
| `timedD1(binding, name?)` | Wrap a D1 binding so each query counts toward `upstream.d1` (or `name`). |
| `withDataCacheLog(handler)` | Wrap a framework data cache handler, such as the one vinext's `kvDataAdapter` creates, so the request's data reads count toward `dataCache` (`hits`, `stale`, `misses`, `readErrors`, `writeErrors`) and a read or write that fails logs a `data_cache.error` warning. Failures are rethrown, so the framework handles them as before. See [Data cache](#data-cache). |
| `@patronage/launch-logging/cloudflare` | Idempotent Cloudflare API helpers behind the provisioning script (`ensureBucket`, `ensureCatalog`, `ensureLogTable`, `ensureLogpushJob` and token helpers), and the table definitions: `WORKER_EVENTS`, `WORDPRESS_EVENTS`, `schemaOf` and `workerEventsSql`. |

## Wide events from a Worker

```ts
// apps/<app>/worker.ts, named as `entrypoint` in cloudflare.config.ts
import { withRequestLog } from "@patronage/launch-logging";
import entry from "vinext/server/fetch-handler";

export * from "vinext/server/fetch-handler";
export default withRequestLog(entry, { service: "web-wordpress" });
```

Pass `sampleRate` (0 to 100) to keep only part of the healthy traffic; responses with status 400 or more, and requests slower than `slowMs` (1000 by default), are always kept.

`upstream` covers the work done before the response starts, which is the same span as `duration`. Reads inside a Suspense boundary that streams later aren't in it; traces show those. web-wordpress times its WPGraphQL and media reads as `upstream.wordpress`, and Payload times its D1 queries as `upstream.d1`.

An upstream call that fails after the event was emitted, such as the background refresh of a stale data cache entry, can't be added to it, so it logs its own `upstream.failed` error line with `afterResponse: true`, `upstream`, `durationMs` and the event's `requestId`.

### Data cache

vinext treats a data cache read that fails as a miss and drops a write that fails, so a broken store shows only as slower pages and more reads sent to the CMS. web-wordpress points vinext's `cache.data` at a module that wraps the KV adapter:

```ts
// lib/data-cache-adapter.ts; vite.config.ts sets cache.data.adapter to this file
import { withDataCacheLog } from "@patronage/launch-logging";
import createKvDataCacheAdapter from "@vinext/cloudflare/cache/kv-data-adapter.runtime";

export default (input: Parameters<typeof createKvDataCacheAdapter>[0]) =>
  withDataCacheLog(createKvDataCacheAdapter(input));
```

Only data entries count (kind `FETCH`); rendered pages are the event's `cache` field. A `data_cache.error` line carries `cacheError` (`read` or `write`), the error's name and the `requestId`, never the store's message, which can quote the cache key. Writes usually settle after the response, so a write failure is more often on its own line than in `dataCache.writeErrors`.

To keep events past seven days, deploy with `WORKER_LOGPUSH=true`. `cloudflare.config.ts` turns on Workers Trace Events Logpush for the Worker, and the account's `workers_trace_events` job (below) posts each trace event to the `worker_events_v1` stream, whose pipeline turns every wide event in the trace event's `Logs` array into a row. For a Worker deployed by Workers Builds, set the variable before running `pnpm run builds:configure`, so builds pass it on.

## Probe guard

Every public site gets requests for paths no Launch site serves. On a headless site each one would still run the framework's router, render a not-found page and maybe read from the CMS before the 404 goes out. `withProbeGuard` answers them first:

```ts
import { withProbeGuard, withRequestLog } from "@patronage/launch-logging";
import entry from "vinext/server/fetch-handler";

export * from "vinext/server/fetch-handler";
export default withRequestLog(withProbeGuard(entry), {
  service: "web-wordpress",
});
```

- **Order.** Put the guard inside `withRequestLog`. A guarded request is then still one event, with status 404 and `probe: true`, and nothing else is added to it.
- **Response.** Status 404 (the paths never existed, so not 410), an empty body and `cache-control: public, max-age=3600`.
- **The list.** A path is a probe when any segment is a server-side script file (`.php`, `.php5`, `.phtml`, `.asp`, `.aspx`, `.jsp`, `.cgi`), a `.env` file (`.env`, `.env.local`, …), `cgi-bin`, or a version control, secrets or editor name (`.git`, `.svn`, `.hg`, `.bzr`, `.aws`, `.ssh`, `.docker`, `.npmrc`, `.htaccess`, `.htpasswd`, `.DS_Store`, `.vscode`, `.idea`, `.circleci`). Case and percent-encoding are ignored. `/.well-known/…`, page paths, the media route, `/wp-content/uploads/…`, `/wp-json/…` and `/wp-admin` itself are never matched; `probe.test.ts` keeps both tables.
- **Options.** `allow` lists paths the site does serve and wins over everything else; `extra` adds the site's own. An entry ending in `/` covers that path and everything under it; any other entry matches only that exact path.

`isProbePath(pathname, options?)` is the same check as a pure function, and `@patronage/launch-logging/probe` exports both without importing evlog, for a Worker that doesn't log.

## Provision a Log catalog

```bash
CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... \
  pnpm --filter @patronage/launch-logging logging:provision \
  --name demo [--script <worker>]... [--no-account-logs] \
  [--zone <zone id>]... [--wordpress] [--read-token] [--dry-run]
```

It creates whatever is missing, by name, and leaves the rest alone. The namespace is the name with hyphens as underscores (`demo-site` becomes `demo_site`).

| Resource | Name |
| --- | --- |
| R2 bucket, with R2 Data Catalog on | `<name>-logs` |
| `worker_events_v1`: stream, Iceberg sink, pipeline | `<ns>_worker_events_v1_stream`, `_sink`, `_pipeline` |
| Logpush job of `workers_trace_events` (account), posting to that stream | `<name>-worker-events-v1` |
| Logpush jobs of `audit_logs_v2` and `access_requests` (account), as files | `<name>-audit-logs-v2`, `<name>-access-requests` |
| With `--zone`: `http_requests` and `firewall_events`, as files | `<name>-http-requests`, `<name>-firewall-events` |
| With `--wordpress`: `wordpress_events_v1` stream, sink, pipeline | `<ns>_wordpress_events_v1_stream`, `_sink`, `_pipeline` |

The worker job's name carries the table, so it never collides with the `<name>-workers-trace-events` job that ADR 0016's version of this script created. Run both until the new table is proven, then delete the old job, the old WordPress stream, sink and pipeline, and their files by hand. Nothing converts old files.

File jobs write gzipped NDJSON with every field the dataset has under `logpush/<dataset>/{DATE}/` (`logpush/<dataset>/zone=<id>/{DATE}/` for zones). Basin SQL does not read them.

On an account that other sites share, pass each of the site's Workers with `--script` so the worker job keeps only theirs, and pass `--no-account-logs` to leave out the audit and Access jobs, which cover the whole account. A job the account's plan does not allow is reported and skipped, and the script exits non-zero so you notice. `--dry-run` reads what exists and logs each write instead of sending it.

### Tables

Both tables are defined once in [`src/log-tables.ts`](src/log-tables.ts). The stream schemas, the sink schemas and the pipeline SQL are built from those definitions, and `log-tables.test.ts` pins the column names and types to [ADR 0028](../../docs/adr/0028-logs-as-tables-in-a-log-catalog.md). A stream's schema and a pipeline's SQL cannot change once created, so a new column means a new `_v2` table alongside the old one.

`worker_events_v1` has one row per Worker wide event. The worker stream takes the trace event as Logpush sends it (`EventTimestampMs`, `ScriptName`, `ScriptVersion`, `Outcome`, and `Logs` as a list of JSON entries). The pipeline unnests `Logs`, reads each console call's first argument as the line, keeps only lines with a `timestamp` and a `method` (a wide event, not evlog's standalone `data_cache.error` or `upstream.failed` lines), and maps fields to columns:

| Column | Type | From |
| --- | --- | --- |
| `ts` | timestamp | `timestamp` |
| `script`, `script_version`, `outcome` | string | trace `ScriptName`, `ScriptVersion.Id`, `Outcome` |
| `service`, `environment`, `version`, `level` | string | same name |
| `request_id` | string | `requestId` |
| `method`, `path`, `cache`, `colo`, `country` | string | same name |
| `status` | int32 | `status` |
| `duration_ms` | int64 | `durationMs` (evlog's `duration` is text such as `12ms`) |
| `probe` | bool | `probe` (false when absent) |
| `asn` | int64 | `asn` |
| `mcp_method`, `mcp_tool`, `mcp_outcome`, `mcp_connector` | string | `mcp.*` |
| `auth_outcome`, `actor` | string | `authentication.outcome`, `authentication.actor` |
| `write_action`, `write_target`, `write_outcome` | string | `write.*` |
| `approval_outcome` | string | `approval.outcome` |
| `raw` | string | the line |

A missing string or number is NULL, not the empty string or zero that the `json_get_*` functions return.

`wordpress_events_v1` has one row per WordPress action or host log line. Its stream takes rows already shaped like the table, and its pipeline copies them across by column name: `ts`, `site`, `environment`, `type`, `request_id`, `method`, `kind`, `path`, `status` (int32), `duration_ms` (int64), `ip`, `user_agent`, `user_id` and `subject_user_id` (int64), `username`, `object`, `from_value`, `to_value`, `message`, `file` and `raw`. `ts`, `type` and `raw` are required; the stream drops a row without them.

### Tokens

Each token is created only when something that needs it is created, at most once a run, and printed once, because its value is never shown again. Store it and pass it back on later runs:

| Variable | Can | Used by | Created when |
| --- | --- | --- | --- |
| `LOGS_PIPELINES_SEND_TOKEN` | send to any stream on the account | the worker Logpush job, WordPress | the worker job or the WordPress stream is created |
| `LOGS_CATALOG_WRITE_TOKEN` | Data Catalog and object writes on the bucket | the sinks | a sink is created |
| `LOGS_READ_TOKEN` | Data Catalog, object and Basin SQL reads on the bucket | the MCP gateway's `logs` connector, anything that queries | the catalog is first enabled, or with `--read-token` |
| `LOGS_R2_ACCESS_KEY_ID`, `LOGS_R2_SECRET_ACCESS_KEY` | object writes on the bucket, as an S3 pair | the file jobs | a file job is created |

The S3 pair is the same one ADR 0016's script made. ADR 0028 counts three tokens; the file jobs still need this fourth, since Logpush writes to R2 with S3 credentials.

With `--wordpress` the script prints `PATRONAGE_LOGGING_ENDPOINT` (the WordPress stream's ingest URL) and `PATRONAGE_LOGGING_TOKEN` for `wp-config`; see [`wordpress-shared/patronage-logging`](../../wordpress-shared/patronage-logging/README.md). Every run prints the settings for the MCP gateway's `logs` connector: `LOGS_CATALOG_ACCOUNT_ID`, `LOGS_CATALOG_BUCKET`, `LOGS_CATALOG_NAMESPACE` and `LOGS_READ_TOKEN`. A token the run did not create is printed as a placeholder.

The API token that runs the script needs Account Settings Read, Logs Write (account, and zone for `--zone`), Workers R2 Storage Write, Workers R2 Data Catalog Write, Pipelines Write, and Account API Tokens Write unless every token above is passed in.

### What Cloudflare's docs leave open

The script follows Cloudflare's developer docs (linked from the [docs-site page](../../apps/docs-site/docs/references/logging.mdx)). These points are not settled by them and need checking on the first live run:

- **Catalog API path.** The script enables the catalog with `POST /r2-catalog/{bucket}/enable` and reads it with `GET /r2-catalog/{bucket}`. The API reference marks these deprecated in favour of `/basin-catalog/{bucket}/enable` but documents only the old paths in full.
- **Sink type.** The sinks API accepts `r2_data_catalog` and `basin_catalog`. The script uses `r2_data_catalog`; the docs do not say which a new sink should use, or whether the sink creates the namespace when it is missing.
- **Logpush to a stream.** Cloudflare documents Pipelines as a dashboard-only Logpush destination and documents HTTP destinations separately; neither page shows an HTTP job pointed at a stream's ingest URL. ADR 0028's live check created one. The script sends the trace fields as one JSON array per batch (`batch_prefix` `[`, `record_delimiter` `,`, `batch_suffix` `]`), the body a stream's HTTP ingest documents. Whether the stream accepts Logpush's gzipped body has not been tried.
- **`Logs` entries.** The `workers_trace_events` field list does not describe a `Logs` entry. The SQL assumes `{ Level, Message: [...], TimestampMs }` with the printed line as `Message[0]`, as the ADR 0016 spike saw in the files.
- **SQL.** `unnest` may appear only in the select list, once per select, so the SQL unnests in a `WITH` step. `CAST(... AS INT)`, `NULLIF`, and `json_contains` with a nested path are DataFusion behaviour that the Basin Pipelines SQL reference does not list. Cloudflare's SQL check at pipeline creation is the first real test.
- **Permission group names.** The token helpers look groups up by name: `Workers R2 Data Catalog Write`/`Read` and `Workers R2 Storage Bucket Item Write`/`Read` are in the R2 token docs; the send group matches `/pipelines.*send/i` because the docs call it "Basin Pipelines Send" in prose but list no such group; the Basin SQL read group matches `(Workers )?(R2|Basin) SQL Read`, which no page names. The R2 docs list the catalog groups as account-level, while their own example scopes them to a bucket, as the script does. If a group is missing, the script names the pattern and skips that step; create the token by hand and pass it in.
- **Basin SQL endpoint.** The docs show only `wrangler basin sql query`. The query endpoint the `logs` connector calls is not documented on the pages read.

## Not here

What reads these logs and what it concludes (detection, alerting, dashboards) is not part of Launch.
