// vinext's KV data cache (kvDataAdapter), wrapped twice. withDataCacheLog
// counts each request's hits, stale reads and misses on its wide event, and
// logs a KV read or write that fails, which vinext itself only treats as a
// miss. withSteadyClears keeps two publishes in one second from being refused
// by KV, which takes one write per second to a key. vite.config.ts points
// `cache.data` at this module in place of the adapter's own runtime.
import { withDataCacheLog } from "@patronage/launch-logging";
import { withSteadyClears } from "@patronage/launch-payload-cache";
import createKvDataCacheAdapter from "@vinext/cloudflare/cache/kv-data-adapter.runtime";
import { waitUntil } from "cloudflare:workers";

const createDataCacheAdapter = (
  input: Parameters<typeof createKvDataCacheAdapter>[0]
): ReturnType<typeof createKvDataCacheAdapter> =>
  withDataCacheLog(
    withSteadyClears(createKvDataCacheAdapter(input), {
      onError: (error, tags) => {
        console.error("cache clear failed", { error: error.name, tags });
      },
      waitUntil,
    })
  );

export default createDataCacheAdapter;
