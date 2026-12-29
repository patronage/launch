# @patronage/launch-payload-cache

Caching for a site whose pages read Payload's Local API in the same Worker. Published content comes from a shared cache with no database connection, and an editor's publish clears exactly what it changed. [`apps/payload`](../../apps/payload) is the reference that uses it, with vinext's data cache on Workers KV. See [ADR 0030](../../docs/adr/0030-payload-caches-published-content.md) for the decision.

The package holds the parts that have no framework in them. The cached functions stay in the site, because `"use cache"` has to be compiled with the site's own code.

| Export | Use |
| --- | --- |
| `payloadCache({ clearTags, exclude? })` | A Payload plugin. Each collection and global records the cached reads that touch it, and clears its tag when a document is published, edited, unpublished, trashed, restored or deleted. Saving a draft or an autosave clears nothing. Put it last in `plugins`, so it also covers what other plugins add. `exclude` names collections whose changes clear nothing, such as form submissions, which visitors create. |
| `trackReads()` | `{ context, tags }` for one cached read. Pass `context` to each Local API call, then call `tags()`. |
| `PAYLOAD_CACHE_LIFE`, `PAYLOAD_CACHE_TAG` | The life for `cacheLife` (kept 30 days, refreshed hourly) and the tag every read carries, for clearing everything. |
| `mayBeSignedIn(headers, { cookiePrefix?, headerNames? })` | Whether a request carries Payload's session cookie, an Authorization header or one of your own auth strategies' headers. When it doesn't, serve the cached page without starting Payload. It is no proof of anything: run `payload.auth()` when it is true. |
| `withSteadyClears(handler, { waitUntil, onError })` | Wraps the framework's cache handler for Workers KV. |
| `withCacheReady(entry, { registerCache, runWithContext })` | Wraps the Worker's entry, so cron jobs, queue consumers and the like read and clear the same cache as the pages. |

## How it works

**Tags come from the read.** Payload runs a collection's `beforeOperation` hook for the documents it populates as well as for the query itself. So a page's tags cover its images, its linked pages and its forms without a list to keep up to date, also when a linked page isn't published yet. Tags are per collection (`payload:collection:pages`) or global, not per document. Publishing one page refreshes every cached page once, which keeps menus, breadcrumbs and links right.

**Clears wait for the commit.** Payload runs `afterChange` and `afterDelete` inside the transaction that makes the change. A clear sent from there is early: a visitor's read between the clear and the commit stores the old content again, and nothing clears it a second time. The plugin wraps the database adapter's `commitTransaction` and clears after it. A rolled-back change clears nothing. D1 has no transactions, so there it clears from the hook.

**Clears respect KV's write limit.** Workers KV takes one write per second to a key, and vinext's KV adapter writes one key per cleared tag. `withSteadyClears` sends the first clear at once, runs one that follows within about a second in the background, and retries one that KV refuses. A clear never fails the editor's save.

**Jobs get the cache too.** vinext sets up its KV cache when it handles its first request. A cron job can be the first thing a new isolate runs, and its clear then goes to a cache in memory: the job publishes a post, and the page that lists it stays cached for up to an hour. A clear also needs the event's `ctx`, or Workers can stop it when the job returns. `withCacheReady` does both before every handler.

**A failed read is not stored.** `asVisitor` below calls `cacheTag` and `cacheLife` after the query, and an exception leaves the cached function before anything is written.

## Use

```ts
// payload.config.ts
import { payloadCache } from "@patronage/launch-payload-cache";
import { revalidateTag } from "next/cache";

plugins: [
  // …the others first
  payloadCache({
    clearTags: async (tags) => {
      await Promise.all(tags.map((tag) => revalidateTag(tag, { expire: 0 })));
    },
    exclude: ["form-submissions"],
  }),
];
```

```ts
// A cached read. Always as an anonymous visitor.
import {
  PAYLOAD_CACHE_LIFE,
  trackReads,
} from "@patronage/launch-payload-cache";
import { cacheLife, cacheTag } from "next/cache";

const publicPage = async (slug: string) => {
  "use cache: remote";

  const { context, tags } = trackReads();
  const payload = await getPayload({ config });
  const { docs } = await payload.find({
    collection: "pages",
    context,
    limit: 1,
    overrideAccess: false,
    pagination: false,
    user: null,
    where: { slug: { equals: slug } },
  });

  cacheTag(...tags());
  cacheLife(PAYLOAD_CACHE_LIFE);

  return docs[0] ?? null;
};
```

```ts
// The module vite.config.ts names as vinext's cache.data.adapter
import { withSteadyClears } from "@patronage/launch-payload-cache";
import createKvDataCacheAdapter from "@vinext/cloudflare/cache/kv-data-adapter.runtime";
import { waitUntil } from "cloudflare:workers";

export default (input: Parameters<typeof createKvDataCacheAdapter>[0]) =>
  withSteadyClears(createKvDataCacheAdapter(input), {
    onError: (error, tags) => console.error("cache clear failed", tags, error),
    waitUntil,
  });
```

```ts
// worker.ts, the Worker's entry
import { withCacheReady } from "@patronage/launch-payload-cache";
import entry from "vinext/server/fetch-handler";
import { runWithExecutionContext } from "vinext/shims/request-context";
import { registerConfiguredCacheAdapters } from "virtual:vinext-cache-adapters";

export * from "vinext/server/fetch-handler";

export default withCacheReady(
  {
    ...entry,
    scheduled: async () => {
      // …publish through Payload
    },
  },
  {
    registerCache: registerConfiguredCacheAdapters,
    runWithContext: runWithExecutionContext,
  }
);
```

vinext has no types for the `virtual:` module. [`apps/payload/src/vinext-cache-adapters.d.ts`](../../apps/payload/src/vinext-cache-adapters.d.ts) declares them.

## Rules to keep

- **Only cache what an anonymous visitor may read**: `user: null`, `overrideAccess: false`, no `draft`. Send a signed-in editor's reads to the database.
- **Don't cache a made-up address.** A cached "not found" per address lets a scanner fill the store. Cache one list of public addresses, check it first, and answer the rest without a query. `apps/payload/src/lib/content.ts` does this.
- **Keep `withCacheReady` outermost**, around any other wrapper of the entry, also when the site has no job yet. It covers the handlers of the entry object. A Durable Object or a Workflow that publishes has to call `registerConfiguredCacheAdapters(env)` itself, then do its work inside `runWithExecutionContext(ctx, …)`.
- **Leave Hyperdrive's query caching off.** Payload uses the same connection for sign-in, and a refill straight after a publish has to read what was just saved.

## Limits

- KV is eventually consistent. Where the editor is, a publish shows at once. Other Cloudflare locations can serve the old copy for up to a minute.
- Hooks see only what goes through Payload in the Worker. After a script writes to the database from elsewhere, pages catch up at the hourly refresh, or at the next build when the cache key holds the build ID, as vinext's does.

The Worker needs `nodejs_compat`.

## Payload versions

| Payload | Works | Difference |
| --- | --- | --- |
| 4.0.0-beta.13 and later | Yes | None. |
| 4.0.0-beta.12 | Yes | Saving a draft or an autosave clears the cache too, because Payload doesn't tell its hooks yet that a save is a draft. Visitors see the right content. The next visit to each page reads the database again, so expect less from the cache while editors are writing. |
| Older betas, Payload 3 | Not tested | Outside the peer range. |
