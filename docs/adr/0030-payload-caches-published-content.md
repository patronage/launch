# ADR 0030: The Payload site caches published content by default

## Status

Accepted, 2026-12-29. Replaces the Payload caching line of [ADR 0005](0005-vinext-front-ends-on-workers.md); the rest of that record stands.

## Context

ADR 0005 had the Payload Front-end render every page from the database, with no KV cache for now, because the Local API runs in the same Worker and has no HTTP hop to save. The hop is not where the cost is. `src/request-scoped-pg.ts` opens a connection for every query, because workerd ties a socket to the request that opened it. Measured on 2026-12-29 against a local Postgres that logs connections, a warm Worker opened:

| Request                 | Before | Cached |
| ----------------------- | ------ | ------ |
| Home page               | 5      | 0      |
| News listing            | 4      | 0      |
| A news post             | 7      | 0      |
| An address with no page | 7      | 0      |
| `/sitemap.xml`          | 2      | 0      |

Missing pages were among the most expensive, and scanners ask for little else.

## Decision

- Published pages, posts, the news listing, site settings, redirects and the list of public addresses are cached in KV, through vinext's data cache (`"use cache: remote"`), as headless WordPress's reads are. This is the default for a Payload site built on Launch.
- What is cached is the content, not the finished HTML. Each request still renders, so it can tell a visitor from an editor.
- A cached read always runs as an anonymous visitor. A signed-in editor's reads, drafts and Preview included, skip the cache.
- Payload clears the Cache tags itself, from its own hooks, when a document is published, edited, unpublished, trashed, restored or deleted. There is no webhook. The clear runs after the database transaction commits, never inside it. Saving a draft clears nothing.
- Cache tags are per collection and global, and come from the read itself: whatever collections it touched.
- Everything refreshes hourly as a safety net. A read that fails is never stored.
- An address that isn't on the cached list of public addresses is not found without a query of its own, and stores nothing.
- The probe guard (`withProbeGuard`) is on, with its opt-in file endings. The redirects collection refuses a `from` path that the guard would answer first.
- Hyperdrive's own query caching stays off, because Payload signs editors in over the same connection.
- The shared parts are an npm package, `@patronage/launch-payload-cache`.

## Consequences

- KV is eventually consistent: a publish shows at once where the editor is, and within about a minute in other Cloudflare locations.
- A write that bypasses Payload in the Worker (the CLI against a remote database, or SQL) shows at the hourly refresh, or after the next build, whose cache starts empty. Locally the Payload CLI clears the cache `vite preview` reads.
- Publishing one page makes the next visit to every page read the database once. A site that publishes many times an hour, or has many thousands of pages, may want finer tags and an address list split up.
- A new collection or a plugin's collection is covered as long as `payloadCache` stays last in `plugins`.
- The Worker needs a `VINEXT_KV_CACHE` KV namespace.
