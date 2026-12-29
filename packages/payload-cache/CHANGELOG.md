# @patronage/launch-payload-cache

## 0.1.0

### Minor Changes

- ad6b778: New package: tag-based caching for a Payload site that renders in the same Worker. `trackReads` tags a cached Local API read with every collection and global it touched, the `payloadCache` plugin clears those tags once a publish, unpublish or delete has committed, `withSteadyClears` keeps quick successive publishes within Workers KV's write limit, and `mayBeSignedIn` lets a visitor's request skip starting Payload.
