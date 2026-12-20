# @patronage/launch-wpgraphql

The WordPress side of a headless front-end on Workers, with no framework code: it works under the App Router, the Pages Router or a plain Worker. [`apps/web-wordpress`](../../apps/web-wordpress) is the reference that uses it.

| Export | Use |
| --- | --- |
| `createWordPressFetch(config)` | One fetch for every WordPress request (GraphQL and original media). Sends the Cloudflare Access service token when one is configured (none for local Docker; half a token fails closed), refuses other origins, doesn't follow redirects, and throws when Access refuses. For previews, pass the editor's Access JWT as the third argument: it is verified and forwarded with a gateway proof, the `patronage-access` mu-plugin's contract. Each request has a time limit, `timeoutMs` (default 30 seconds, `DEFAULT_WORDPRESS_TIMEOUT_MS`; `Infinity` turns it off) for WordPress to answer, alongside any `signal` you pass; past it the request throws `WordPressQueryError` with `code` `timeout`, and any other fetch failure throws `code` `network`. An abort from your own signal is rethrown as it is. Each request counts toward `upstream.wordpress` on the wide event from `@patronage/launch-logging`, and a timeout, network failure or 5xx counts as an error. |
| `readGraphQLData(response)` | A WPGraphQL response's `data`, or a `WordPressQueryError` (`code` `http`, `graphql` or `empty`, with `status` for HTTP; the transport adds `timeout` and `network`) so a caller that caches reads never caches a failure. |
| `persistedQueryId(document)`, `persistedQueryBody(id, variablesJson)` | Send a GraphQL Code Generator document (client preset with `persistedDocuments`) by its SHA-256, for WPGraphQL Smart Cache's registered queries. |
| `smartCacheTags(header)`, `pathTag(path)`, `WORDPRESS_CACHE_TAG` | Cache tags from a response's `X-GraphQL-Keys` (node, `list:` and `skipped:` keys only) and for a front-end path, matching what the `patronage-headless-revalidate` mu-plugin sends. |
| `cacheLifeFor(tags)` | `{ expire, revalidate }` in seconds for a read, from the tags it ends up with: 30 days for a read an edit can expire (a Smart Cache node, `list:` or `skipped:` key, or a `path:` tag), one day for a read with only `WORDPRESS_CACHE_TAG`, and an hourly refresh for both. The long life relies on Smart Cache keys staying on in WordPress. |

## Example

```ts
import {
  createWordPressFetch,
  persistedQueryBody,
  persistedQueryId,
  readGraphQLData,
  smartCacheTags,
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
const tags = smartCacheTags(response.headers.get("x-graphql-keys"));
```

Under the App Router, wrap the read in `"use cache"`, pass the tags to `cacheTag` and then `cacheLifeFor(tags)` to `cacheLife`, once and after the response: the shortest `cacheLife` call in a scope wins, so don't set a default before the fetch. Under the Pages Router, wrap it in `unstable_cache` with the same tags; its life is fixed before the read, so use the one-day limit there unless every read carries a key. Run vinext's cache on KV (`kvDataAdapter`) so a revalidation reaches every isolate.

Needs `nodejs_compat` on Workers, for the request timing's `AsyncLocalStorage`.
