---
"@patronage/launch-wpgraphql": patch
---

`createWordPressFetch` now gives each request a time limit, `timeoutMs` (default 30 seconds, exported as `DEFAULT_WORDPRESS_TIMEOUT_MS`; `Infinity` turns it off), for WordPress to answer. It works alongside any `signal` the caller passes. When the limit ends a request it throws `WordPressQueryError` with the new code `timeout`, and any other fetch failure throws the new code `network`; both count as errors on `upstream.<name>`. An abort from the caller's own signal is rethrown unchanged, and messages never name the URL or credentials.
