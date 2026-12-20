// A check, against vinext's own KV data cache, that a read kept for 30 days
// still goes the moment WordPress purges one of its tags: the long life only
// sets when an untouched read drops out, never how long an edit takes to show.
import { cacheLifeFor, WORDPRESS_CACHE_TAG } from "@patronage/launch-wpgraphql";
import { KVCacheHandler } from "@vinext/cloudflare/cache/kv-data-adapter.runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The slice of a KV namespace the handler uses, in memory. */
const memoryKv = (values = new Map<string, string>()) => {
  const ttls = new Map<string, number | undefined>();

  const kv = {
    delete: (key: string) => {
      values.delete(key);

      return Promise.resolve();
    },
    // One key, or KV's bulk read of several, which answers with a Map.
    get: (key: string | string[]) =>
      Promise.resolve(
        Array.isArray(key)
          ? new Map(key.map((each) => [each, values.get(each) ?? null]))
          : (values.get(key) ?? null)
      ),
    put: (key: string, value: string, options?: { expirationTtl?: number }) => {
      values.set(key, value);
      ttls.set(key, options?.expirationTtl);

      return Promise.resolve();
    },
  };

  // SAFETY: the handler calls only get, put and delete, which kv covers.
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- a stand-in for a KV binding, which exists only on Workers.
  const handler = new KVCacheHandler(kv as unknown as KVNamespace);

  return { handler, ttls, values };
};

const KEY = "wordpress-read";
const NODE_KEY = "cG9zdDox";
const DAY = 86_400;

const store = (handler: KVCacheHandler, tags: string[]) => {
  const { expire, revalidate } = cacheLifeFor(tags);

  return handler.set(
    KEY,
    {
      data: { body: "{}", headers: {}, url: KEY },
      kind: "FETCH",
      revalidate,
      tags,
    },
    { cacheControl: { expire, revalidate }, fetchCache: true, tags }
  );
};

const read = (handler: KVCacheHandler) =>
  handler.get(KEY, { kind: "FETCH", softTags: [] });

describe("a long-lived WordPress read in vinext's KV data cache", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-01T00:00:00Z") });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("is still served after a week nobody opened it, stale once past the hour", async () => {
    const { handler } = memoryKv();

    await store(handler, [WORDPRESS_CACHE_TAG, NODE_KEY]);
    vi.advanceTimersByTime(7 * DAY * 1000);

    await expect(read(handler)).resolves.toMatchObject({
      cacheState: "stale",
    });
  });

  it("is gone as soon as an edit purges one of its node keys, in every isolate", async () => {
    const { handler, values } = memoryKv();
    // Another isolate on the same KV namespace, which takes the purge.
    const { handler: other } = memoryKv(values);

    await store(handler, [WORDPRESS_CACHE_TAG, NODE_KEY]);
    vi.advanceTimersByTime(60_000);
    // What app/api/revalidate does for each tag WordPress sends.
    await other.revalidateTag(NODE_KEY, { expire: 0 });
    // Past the isolate's few-second cache of tag markers.
    vi.advanceTimersByTime(10_000);

    await expect(read(handler)).resolves.toBeNull();
  });

  it("drops a read only the catch-all tag carries after a day", async () => {
    const { handler } = memoryKv();

    await store(handler, [WORDPRESS_CACHE_TAG]);
    vi.advanceTimersByTime(DAY * 1000 + 1000);

    await expect(read(handler)).resolves.toBeNull();
  });

  it("asks KV to delete the entry by itself once its life is over", async () => {
    const { handler, ttls } = memoryKv();

    await store(handler, [WORDPRESS_CACHE_TAG, NODE_KEY]);

    expect([...ttls.values()]).toStrictEqual([30 * DAY]);
  });
});
