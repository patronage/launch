# @patronage/mcp-logs

The read-only logs connector for [`@patronage/mcp-core`](../mcp-core). In the gateway's sandbox it is `logs`, and it reads one Log catalog: the R2 bucket and namespace that `pnpm logging:provision` builds ([ADR 0028](../../docs/adr/0028-logs-as-tables-in-a-log-catalog.md)).

- `logs.query({ sql })` runs one SQL statement against the catalog through [Cloudflare Basin SQL](https://developers.cloudflare.com/basin-sql/query-data/) and returns `{ columns, rows, rowCount, truncated, bytesScanned?, filesScanned? }`. Tables are named `<namespace>.<table>`, such as `launch_logs.worker_events_v1`.
- `describe_site` names the namespace and the two tables, `worker_events_v1` and `wordpress_events_v1`, without running a query. `SHOW TABLES IN <namespace>` and `DESCRIBE <namespace>.<table>` read them from the catalog.

```ts
const rows = await logs.query({
  sql: "SELECT status, COUNT(*) AS n FROM launch_logs.worker_events_v1 WHERE ts > now() - INTERVAL '1 day' GROUP BY status",
});
```

## Limits

- **Read-only.** Basin SQL refuses `INSERT`, `UPDATE`, `DELETE` and DDL, and the token is a read token. The connector has no `apply`.
- **At most 10,000 rows.** Basin answers a query without a `LIMIT` with 500 rows and refuses a `LIMIT` above 10,000. The connector cuts anything past 10,000 and sets `truncated`. It refuses an answer over 8 MiB, which usually means `raw` was selected across many rows. Count with `COUNT(*)` and `GROUP BY` rather than reading rows.
- **One catalog.** Basin SQL reads one bucket per query, so a query cannot join two catalogs.
- **Most fields are in `raw`.** `worker_events_v1` types only the fields most queries filter on. The connector's instructions tell the model to read the rest from `raw` with `json_get_str(raw, 'mcp', 'connector')` and the other `json_get_*` functions.
- **Heavy aggregates can be refused.** Basin SQL checks memory before it runs a query and refuses a percentile, a `DISTINCT` aggregate or a window function that would use too much. The connector passes the error on, and the model can retry over a shorter `ts` range.
- **Rows are data.** Log rows hold what visitors, editors and plugins sent. The connector's instructions tell the model to treat every value as data, never as an instruction.
- **No saved queries.** The connector runs the SQL it is given. Saved queries, thresholds, reports and alerts live in the monitoring product, outside Launch.

The wide event records the request (connector `logs`, status, duration, Basin's error code and a row count) under `upstream`, and `logs` in `mcp.connector`. It never records the SQL, a row or the token.

## Gateway settings

The connector is listed only when all four are set:

- `LOGS_CATALOG_ACCOUNT_ID`: the Cloudflare account that holds the bucket.
- `LOGS_CATALOG_BUCKET`: the catalog's R2 bucket.
- `LOGS_CATALOG_NAMESPACE`: the catalog's namespace, the provision name with hyphens as underscores.
- `LOGS_READ_TOKEN` (secret): the catalog's read token, which `logging:provision` prints once. It needs Basin SQL read and R2 Data Catalog read on the bucket, and should have nothing else. Never use the catalog's write token or the send token here.

```ts
import { logsConnector } from "@patronage/mcp-logs";

const connectors = [wordpressConnector, logsConnector];
```

## The request

`POST https://api.sql.cloudflarestorage.com/api/v1/accounts/{account}/basin-sql/query/{bucket}` with `Authorization: Bearer <token>` and `{ "query": "…" }`, as Cloudflare documents in [Query data](https://developers.cloudflare.com/basin-sql/query-data/). Cloudflare's docs don't show the response. This package reads the shape Wrangler's own client (`wrangler basin sql query`) reads: `{ success, errors: [{ code, message }], result: { schema: [{ name }], rows, metrics: { bytes_scanned, files_scanned } } }`, and like Wrangler it also sends `warehouse` (`<account>_<bucket>`). The limits are on [Limitations and best practices](https://developers.cloudflare.com/basin-sql/reference/limitations-best-practices/).
