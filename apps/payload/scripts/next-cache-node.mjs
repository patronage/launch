// Stands in for `next/cache` when the Payload CLI runs in Node, where vinext
// has no request to clear a tag for. It clears the local data cache that
// `vite preview` reads, so content seeded beside a running preview shows. A
// CLI run against a remote database never reaches that site's cache: it
// refreshes within the hour, or with the next build.
import createKvDataCacheAdapter from "@vinext/cloudflare/cache/kv-data-adapter.runtime";

import { env } from "./cloudflare-workers-node.mjs";

const handler = createKvDataCacheAdapter({ env });

export const revalidateTag = (tag, durations) =>
  handler.revalidateTag(tag, durations);
