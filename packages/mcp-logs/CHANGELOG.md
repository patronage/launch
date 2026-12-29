# @patronage/mcp-logs

## 0.1.1

### Patch Changes

- 94f21d4: Updated dependencies to their latest minor and patch releases.
- Updated dependencies [94f21d4]
- Updated dependencies [65622e9]
  - @patronage/mcp-core@0.5.0

## 0.1.0

### Minor Changes

- 942697f: New package: the read-only `logs` connector. `logs.query({ sql })` runs one statement against one Log catalog through Cloudflare Basin SQL, with at most 10,000 rows back, and tells the model to read untyped wide event fields from `raw` with `json_get_*`. It is left out unless `LOGS_CATALOG_ACCOUNT_ID`, `LOGS_CATALOG_BUCKET`, `LOGS_CATALOG_NAMESPACE` and `LOGS_READ_TOKEN` are all set.

### Patch Changes

- Updated dependencies [f0eb5d1]
- Updated dependencies [f0eb5d1]
- Updated dependencies [942697f]
- Updated dependencies [942697f]
  - @patronage/mcp-core@0.4.0
