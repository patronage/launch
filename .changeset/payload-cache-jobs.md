---
"@patronage/launch-payload-cache": patch
---

`withCacheReady` wraps the Worker's entry, so a cron job or queue consumer that publishes clears the shared cache. Before, a job that was the first thing to run in a new isolate cleared an in-memory cache, and the pages it changed stayed cached for up to an hour. The package now also accepts Payload 4.0.0-beta.12, where saving a draft clears the cache too.
