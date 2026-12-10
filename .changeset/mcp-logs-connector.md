---
"@patronage/mcp-logs": minor
---

New package: the read-only `logs` connector. `logs.query({ sql })` runs one statement against one Log catalog through Cloudflare Basin SQL, with at most 10,000 rows back, and tells the model to read untyped wide event fields from `raw` with `json_get_*`. It is left out unless `LOGS_CATALOG_ACCOUNT_ID`, `LOGS_CATALOG_BUCKET`, `LOGS_CATALOG_NAMESPACE` and `LOGS_READ_TOKEN` are all set.
