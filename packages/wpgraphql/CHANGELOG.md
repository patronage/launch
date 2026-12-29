# @patronage/launch-wpgraphql

## 0.1.4

### Patch Changes

- 6eb5236: Updated dependencies to their latest minor and patch releases.
- f6b033c: Add `cacheLifeFor(tags)`, which picks a cached WordPress read's life from its tags: 30 days for a read an edit can expire (a Smart Cache node or list key, or a `path:` tag) and one day for a read with only the catch-all tag, both refreshing hourly. `list:user`, which Smart Cache never purges, malformed tags and tags over the cache's 256-character limit don't earn the long life.
- abc2755: `createWordPressFetch` now gives each request a time limit, `timeoutMs` (default 30 seconds, exported as `DEFAULT_WORDPRESS_TIMEOUT_MS`; `Infinity` turns it off), for WordPress to answer. It works alongside any `signal` the caller passes. When the limit ends a request it throws `WordPressQueryError` with the new code `timeout`, and any other fetch failure throws the new code `network`; both count as errors on `upstream.<name>`. An abort from the caller's own signal is rethrown unchanged, and messages never name the URL or credentials.
- Updated dependencies [94f21d4]
  - @patronage/access@0.3.2
  - @patronage/launch-logging@0.5.1

## 0.1.3

### Patch Changes

- Updated dependencies [f0eb5d1]
- Updated dependencies [942697f]
  - @patronage/launch-logging@0.4.0

## 0.1.2

### Patch Changes

- Updated dependencies [527b261]
  - @patronage/access@0.3.0

## 0.1.1

### Patch Changes

- Updated dependencies [1aaa0e3]
- Updated dependencies [fe5c197]
  - @patronage/launch-logging@0.3.0
  - @patronage/access@0.2.1

## 0.1.0

### Minor Changes

- b0bd828: First npm releases. `@patronage/launch-images` (formerly the private `@launch/images`) serves CMS images through the Cloudflare Images binding. `@patronage/launch-logging` publishes the Worker wide-event wrapper and the Cloudflare log-store helpers. `@patronage/launch-wpgraphql` is the framework-neutral WPGraphQL transport taken out of the headless WordPress front-end: Access service token and preview identity, persisted query IDs, Smart Cache tags, typed read errors and `upstream.wordpress` timing.

### Patch Changes

- Updated dependencies [b0bd828]
  - @patronage/launch-logging@0.1.0
