---
"@patronage/launch-logging": minor
---

Provision a Log catalog (ADR 0028). `@patronage/launch-logging/cloudflare` adds `ensureCatalog`, `ensureLogTable`, the `worker_events_v1` and `wordpress_events_v1` table definitions, their schemas and pipeline SQL (`worker_events_v1` types a few common fields and keeps the whole wide event in `raw` for `json_get_*` reads at query time), catalog write and read token helpers, and `streamDestination` for a Logpush job that posts to a stream. `LogpushJobSpec` now takes its destination as `to`, either an R2 folder or a stream. `ensureWordPressStream` is removed: WordPress sends rows to the `wordpress_events_v1` stream instead.
