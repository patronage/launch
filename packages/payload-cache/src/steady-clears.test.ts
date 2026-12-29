import { setTimeout as sleep } from "node:timers/promises";

import { describe, expect, it, vi } from "vitest";

import { withSteadyClears } from "./steady-clears.ts";
import type { TagClearer } from "./steady-clears.ts";

const INTERVAL = 40;
const NOW = { expire: 0 };

const setUp = ({ refuse = 0 } = {}) => {
  let refusals = refuse;
  const background: Promise<void>[] = [];
  const onError = vi.fn<(error: Error, tags: string[]) => void>();
  const writes: string[][] = [];

  const store: TagClearer = {
    revalidateTag: async (tags) => {
      await sleep(1);

      if (refusals > 0) {
        refusals -= 1;
        throw new Error("KV PUT failed: 429 Too Many Requests");
      }

      writes.push([tags].flat());
    },
  };

  const handler = withSteadyClears(store, {
    intervalMs: INTERVAL,
    onError,
    retries: 2,
    waitUntil: (work) => background.push(work),
  });

  return {
    handler,
    onError,
    settle: () => Promise.all(background),
    writes,
  };
};

describe(withSteadyClears, () => {
  it("clears at once, and waits for it", async () => {
    const { handler, writes } = setUp();

    await handler.revalidateTag(["pages", "posts"], NOW);

    expect(writes).toStrictEqual([["pages", "posts"]]);
  });

  it("gives clears that follow too soon one later write", async () => {
    const { handler, settle, writes } = setUp();

    await handler.revalidateTag("pages", NOW);
    await handler.revalidateTag("pages", NOW);
    await handler.revalidateTag("pages", NOW);
    await handler.revalidateTag("posts", NOW);

    expect(writes).toStrictEqual([["pages"], ["posts"]]);

    await settle();

    expect(writes).toStrictEqual([["pages"], ["posts"], ["pages"]]);
  });

  it("clears at once again after a pause", async () => {
    const { handler, writes } = setUp();

    await handler.revalidateTag("pages", NOW);
    await sleep(INTERVAL + 5);
    await handler.revalidateTag("pages", NOW);

    expect(writes).toHaveLength(2);
  });

  it("tries a refused clear again without failing the request", async () => {
    const { handler, onError, settle, writes } = setUp({ refuse: 2 });

    await handler.revalidateTag("pages", NOW);

    expect(writes).toStrictEqual([]);

    await settle();

    expect(writes).toStrictEqual([["pages"]]);
    expect(onError).not.toHaveBeenCalled();
  });

  it("reports a clear that never goes through", async () => {
    const { handler, onError, settle } = setUp({ refuse: 10 });

    await handler.revalidateTag("pages", NOW);
    await settle();

    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), [
      "pages",
    ]);
  });

  it("leaves a stale-marking call alone", async () => {
    const { handler, writes } = setUp();

    await handler.revalidateTag("pages", { expire: 60 });
    await handler.revalidateTag("pages", { expire: 60 });

    expect(writes).toHaveLength(2);
  });
});
