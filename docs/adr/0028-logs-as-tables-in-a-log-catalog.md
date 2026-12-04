# ADR 0028: Logs land as tables in a Log catalog, through Basin Pipelines

## Status

Accepted, 2026-12-03. Supersedes [ADR 0016](0016-logs-to-r2-through-logpush.md).

## Context

ADR 0016 kept every log as files in one R2 bucket per site, and left unpacking to whatever reads them. A Worker's wide event reaches R2 as a string inside a Workers trace event's `Logs` array, so every reader parsed JSON before it could answer a question. Basin SQL reads only Iceberg tables in an R2 Data Catalog, so those files cannot be queried where they sit. Its JSON functions read documents up to 16 MiB ([since 3 December 2026](https://developers.cloudflare.com/changelog/post/2026-12-03-json-document-size-limit-increase/); the limit was 2,000 bytes), so a wide event stored whole in a column can be read field by field at query time. Basin SQL has no `UNNEST`, though, so it cannot reach the wide events inside a trace event's `Logs` array.

Basin Pipelines takes Workers Trace Events Logpush as a source and runs SQL on each record as it arrives, so the unpacking can happen once, on the way in, with no binding or token in any Worker. A live check on the shared Patronage account (2026-12-02) showed a Logpush job created through the API can point at a stream's ingest endpoint, Cloudflare's SQL check accepts `unnest("Logs")` with `json_get_str`, and a second catalog on the same account cannot see the first one's tables.

## Decision

- **One Log catalog per provision name.** `logging:provision --name <name>` builds one R2 bucket with R2 Data Catalog on, and one namespace, `<name>` with hyphens as underscores. A name can cover one Reference site, all of Launch's Reference sites, or a client's site on its own account. Launch knows nothing about who else provisions a catalog.
- **Two tables, versioned in their names.** `worker_events_v1` holds one row per Worker wide event; `wordpress_events_v1` holds one row per WordPress action or host log line. A stream's schema cannot change, so a new typed column is a new `_v2` stream, pipeline, sink and table, and the old one runs until readers move. Every row keeps the original event as a string in `raw`.
- **Workers still need no binding.** Each Worker keeps printing one evlog wide event per request. One account Logpush job of `workers_trace_events`, filtered to the name's scripts, posts to the `worker_events_v1` stream with a send-only token in its destination URL. The pipeline unnests `Logs`, which Basin SQL cannot do later, and keeps lines that parse as a wide event.
- **Few typed columns; the rest is read from `raw`.** `worker_events_v1` types the trace event's fields, which `raw` does not carry, and the handful of wide event fields that most queries filter or group on. A reader gets any other field with `json_get_str(raw, 'mcp', 'connector')` and the other `json_get_*` functions, so a new evlog field needs no new table. A field becomes a typed column, in a `_v2` table, only when queries filter on it often enough that its scan cost matters.
- **WordPress sends rows that match its table.** The `patronage-logging` mu-plugin flattens each spooled request into one row per action, and each host log line into a `log.line` row, and posts them to the `wordpress_events_v1` stream with a send-only token of its own: one per WordPress site, never the Logpush job's, so a compromised site's token can be revoked without touching another site.
- **Cloudflare logs that cannot be tables stay files.** `audit_logs_v2`, `access_requests`, and zone `http_requests` and `firewall_events` keep their Logpush jobs into the same bucket under `logpush/<dataset>/`. Basin SQL does not read them.
- **A credential for each job.** A send-only Pipelines token for the worker Logpush job and one for each WordPress site (Pipelines Send cannot be limited to one stream, so a token per holder is what allows revoking one), a catalog write token for the sinks, with object writes on the bucket and catalog writes on the account (Pipelines refuses a sink token whose catalog writes are limited to one bucket), a read token scoped to the bucket (Basin SQL and catalog reads, for whatever queries the logs), and, only when a file job is created, ADR 0016's bucket-scoped R2 key pair for the Logpush file jobs. The script creates each only when missing and needed, and prints it once.
- **Launch ships the tables, not what they mean.** Launch provisions the catalog, documents the columns, and gives the MCP gateway a read-only `logs` connector that runs the SQL a caller passes against one catalog. Saved queries, thresholds, reports and alerting live in the monitoring product, outside this repo.
- **Off unless configured,** as in ADR 0016. With no Logpush job, no `WORKER_LOGPUSH`, no logging constants and no `logs` connector settings, nothing runs beyond the console line Workers Logs already keep.

### Columns

`worker_events_v1`, from the trace event and the wide event inside it:

| Column | Type | From |
| --- | --- | --- |
| `ts` | timestamp | wide event `timestamp` |
| `script` | string | trace `ScriptName` |
| `script_version` | string | trace `ScriptVersion.Id` |
| `outcome` | string | trace `Outcome` |
| `service`, `environment`, `level` | string | wide event |
| `status` | int32 | wide event |
| `path` | string | wide event (no query) |
| `mcp_tool`, `mcp_outcome` | string | wide event `mcp.tool`, `mcp.outcome` |
| `auth_outcome` | string | wide event `authentication.outcome`, from the MCP gateway and from Payload's and EmDash's Access sign-ins |
| `raw` | string | the wide event line, for every other field: `requestId`, `durationMs`, `cache`, `probe`, `colo`, `country`, `asn`, `mcp.connector`, `authentication.actor`, `write.*`, `approval.*`, `upstream.*` and anything evlog adds later |

`wordpress_events_v1`, one row per action or log line:

| Column | Type | Notes |
| --- | --- | --- |
| `ts` | timestamp | the request's time, or the log line's |
| `site`, `environment` | string | from the plugin's configuration |
| `type` | string | `login.failed`, `plugin.activated`, `log.line`, `request` (kept with no action), `actions.dropped` and so on |
| `request_id` | string | Cloudflare ray id when present |
| `method`, `kind`, `path`, `status` | string, string, string, int32 | the request the action happened in |
| `duration_ms` | int64 | the request's |
| `ip`, `user_agent` | string | the request's |
| `user_id`, `subject_user_id` | int64 | who acted; who it was done to |
| `username` | string | the login tried, an email already hashed |
| `object` | string | the plugin, theme, option, app password name or post the action names |
| `from_value`, `to_value` | string | roles or statuses that changed |
| `message`, `file` | string | `log.line` rows only |
| `raw` | string | the action or line as sent |

Only `ts`, `type` and `raw` are required; every other column may be null. Column names, and the wide event's field names inside `raw`, are the contract readers depend on. The code that builds the streams is the authority for types; this table is kept in step with it.

## Consequences

- Basin SQL queries one bucket at a time, so one query cannot join two catalogs. A catalog's read token is refused on another catalog's bucket (checked on Demo). Its sink token is not as narrow: it can change any catalog's tables on the account, though it can write objects only to its own bucket. Separate catalogs share the account's Pipelines limits (20 streams, sinks and pipelines), its included usage, its admins, and its send tokens: a leaked send token can write junk into any stream on the account but read nothing.
- The send token sits in the Logpush job's destination, visible to anyone with Logs read on the account.
- Iceberg tables have no TTL and Basin SQL cannot delete, so pruning needs an outside engine or rolling to new tables.
- A field read from `raw` costs more to scan than a typed column, since the whole line is read for every row in range. At Launch's volume that stays inside the included 10 GB a month.
- Basin SQL estimates memory before it runs a query, and can refuse a percentile, a `DISTINCT` aggregate or a window function over a wide range. Reports bound their `ts` range, and the dry run checks that weekly reports fit.
- Rows land a minute or more after the request; this suits hourly checks and weekly reports, not paging.
- Logpush still cannot backfill and drops logs while a job is failing. Watching for gaps belongs to the monitoring product.
- ADR 0016's privacy rules carry over: client IPs and tried usernames are kept, emails are hashed, and no bodies, query strings, cookies, passwords or content are recorded. `raw` holds only what the wide event already held.
- Resources a name provisioned under ADR 0016 keep running until the new tables are proven, then are removed by hand. Their files are not converted.
