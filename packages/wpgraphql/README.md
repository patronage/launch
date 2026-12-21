# @patronage/launch-wpgraphql

The WordPress side of a headless front-end on Workers, with no framework code: it works under the App Router, the Pages Router or a plain Worker. [`apps/web-wordpress`](../../apps/web-wordpress) is the reference that uses it.

| Export | Use |
| --- | --- |
| `createWordPressFetch(config)` | One fetch for every WordPress request (GraphQL and original media). Sends the Cloudflare Access service token when one is configured (none for local Docker; half a token fails closed), refuses other origins, doesn't follow redirects, and throws when Access refuses. For previews, pass the editor's Access JWT as the third argument: it is verified and forwarded with a gateway proof, the `patronage-access` mu-plugin's contract. Each request has a time limit, `timeoutMs` (default 30 seconds, `DEFAULT_WORDPRESS_TIMEOUT_MS`; `Infinity` turns it off) for WordPress to answer, alongside any `signal` you pass; past it the request throws `WordPressQueryError` with `code` `timeout`, and any other fetch failure throws `code` `network`. An abort from your own signal is rethrown as it is. Each request counts toward `upstream.wordpress` on the wide event from `@patronage/launch-logging`, and a timeout, network failure or 5xx counts as an error. |
| `readGraphQLData(response)` | A WPGraphQL response's `data`, or a `WordPressQueryError` (`code` `http`, `graphql` or `empty`, with `status` for HTTP; the transport adds `timeout` and `network`) so a caller that caches reads never caches a failure. |
| `persistedQueryId(document)`, `persistedQueryBody(id, variablesJson)` | Send a GraphQL Code Generator document (client preset with `persistedDocuments`) by its SHA-256, for WPGraphQL Smart Cache's registered queries. |
| `smartCacheTags(header)`, `pathTag(path)`, `WORDPRESS_CACHE_TAG` | Cache tags from a response's `X-GraphQL-Keys` (node, `list:` and `skipped:` keys only) and for a front-end path, matching what the `patronage-headless-revalidate` mu-plugin sends. |
| `cacheLifeFor(tags)` | `{ expire, revalidate }` in seconds for a read, from the tags it ends up with: 30 days for a read an edit can expire (a Smart Cache node, `list:` or `skipped:` key, or a `path:` tag), one day for a read with only `WORDPRESS_CACHE_TAG`, and an hourly refresh for both. `list:user`, which Smart Cache never purges, and tags over the 256-character limit the cache keeps don't count. The long life relies on Smart Cache keys staying on in WordPress. |

## Example

```ts
import {
  cacheLifeFor,
  createWordPressFetch,
  pathTag,
  persistedQueryBody,
  persistedQueryId,
  readGraphQLData,
  smartCacheTags,
  WORDPRESS_CACHE_TAG,
} from "@patronage/launch-wpgraphql";

const wordpressFetch = createWordPressFetch({
  origin: process.env.WORDPRESS_URL!,
  accessClientId: process.env.WORDPRESS_ACCESS_CLIENT_ID,
  accessClientSecret: process.env.WORDPRESS_ACCESS_CLIENT_SECRET,
});

const response = await wordpressFetch(`${process.env.WORDPRESS_URL}/graphql`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: persistedQueryBody(
    persistedQueryId(PageQuery),
    JSON.stringify({ uri })
  ),
});
const data = await readGraphQLData<PageQueryResult>(response);
const tags = [
  WORDPRESS_CACHE_TAG, // what "Purge Cache Now" in WordPress expires
  pathTag(uri), // replaces a cached "not found" when a post is published here
  ...smartCacheTags(response.headers.get("x-graphql-keys")),
];
const life = cacheLifeFor(tags); // { expire, revalidate }
```

Under the App Router, wrap the read in `"use cache: remote"` (vinext is moving plain `"use cache"` to each isolate's memory), pass the tags to `cacheTag` and then `life` to `cacheLife`, once and after the response: the shortest `cacheLife` call in a scope wins, so don't set a default before the fetch. `cacheLifeFor` needs a cache that takes a hard expiry apart from the refresh time, and takes both after the read. `unstable_cache` under the Pages Router takes only `revalidate` and tags fixed before the read, so wrap the read in it with `revalidate: 3600` and the tags you know up front, and leave `cacheLifeFor` out. Run vinext's cache on KV (`kvDataAdapter`) so a revalidation reaches every isolate.

Needs `nodejs_compat` on Workers, for the request timing's `AsyncLocalStorage`.
