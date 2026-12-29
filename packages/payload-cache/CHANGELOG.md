# @patronage/launch-payload-cache

## 0.1.1

### Patch Changes

- edcea85: Updated the development copy of `graphql` to 16.16.0. Nothing changes for sites that use the package.
- c04b893: `withCacheReady` wraps the Worker's entry, so a cron job or queue consumer that publishes clears the shared cache. Before, a job that was the first thing to run in a new isolate cleared an in-memory cache, and the pages it changed stayed cached for up to an hour. The package now also accepts Payload 4.0.0-beta.12, where saving a draft clears the cache too.

## 0.1.0

### Minor Changes

- ad6b778: New package: tag-based caching for a Payload site that renders in the same Worker. `trackReads` tags a cached Local API read with every collection and global it touched, the `payloadCache` plugin clears those tags once a publish, unpublish or delete has committed, `withSteadyClears` keeps quick successive publishes within Workers KV's write limit, and `mayBeSignedIn` lets a visitor's request skip starting Payload.
