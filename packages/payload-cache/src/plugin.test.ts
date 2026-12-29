import type { Config, PayloadRequest, RequestContext } from "payload";
import { describe, expect, it, vi } from "vitest";

import { payloadCache } from "./plugin.ts";
import type { PayloadCacheOptions } from "./plugin.ts";
import { PAYLOAD_CACHE_TAG, trackReads } from "./reads.ts";

/* oxlint-disable anti-slop/no-chained-type-assertions -- the hooks and the adapter get only what the plugin reads of Payload's large argument types. */

const PAGES = "payload:collection:pages";
const SETTINGS = "payload:global:site-settings";

type CommitTransaction = (id: number | string) => Promise<void>;

/** A Payload config with the plugin on, and ways to do what Payload does. */
const setUp = async ({
  clearTags = () => {},
  commit = () => Promise.resolve(),
}: {
  clearTags?: PayloadCacheOptions["clearTags"];
  commit?: CommitTransaction;
} = {}) => {
  const log: string[] = [];
  const logError = vi.fn<(entry: { err: Error; msg: string }) => void>();
  const payload = { logger: { error: logError } };

  const adapter = {
    commitTransaction: async (id: number | string) => {
      await commit(id);
      log.push(`commit ${id}`);
    },
    rollbackTransaction: (id: number | string) => {
      log.push(`rollback ${id}`);

      return Promise.resolve();
    },
  };

  const plugin = payloadCache({
    clearTags: async (tags) => {
      log.push(`clear ${tags.join(" ")}`);
      await clearTags(tags);
    },
    exclude: ["form-submissions"],
  });

  // SAFETY: the plugin reads only these keys of a config.
  const config = await plugin({
    collections: [
      { fields: [], slug: "pages" },
      { fields: [], slug: "form-submissions" },
    ],
    db: { defaultIDType: "number", init: () => adapter },
    globals: [{ fields: [], slug: "site-settings" }],
    secret: "",
  } as unknown as Config);

  // SAFETY: the fake adapter's init ignores its argument; the plugin logs with it.
  const database = config.db.init({ payload } as unknown as Parameters<
    Config["db"]["init"]
  >[0]);

  const hooksOf = (slug: string) => {
    const entry = [
      ...(config.collections ?? []),
      ...(config.globals ?? []),
    ].find((candidate) => candidate.slug === slug);

    // SAFETY: the tests call only the plugin's own hooks, which read only these.
    return entry?.hooks as unknown as Record<
      "afterChange" | "afterDelete" | "beforeOperation",
      ((args: {
        context?: RequestContext;
        draft?: boolean;
        req?: PayloadRequest;
      }) => Promise<void>)[]
    >;
  };

  // SAFETY: the plugin reads only these two of a request.
  const req = (transactionID?: string) =>
    ({ payload, transactionID }) as unknown as PayloadRequest;

  return {
    change: (
      slug: string,
      { draft = false, id }: { draft?: boolean; id?: string } = {}
    ) => hooksOf(slug).afterChange.at(-1)?.({ draft, req: req(id) }),
    database,
    log,
    logError,
    read: (slug: string, context: RequestContext) =>
      hooksOf(slug).beforeOperation.at(-1)?.({ context }),
    remove: (slug: string, id?: string) =>
      hooksOf(slug).afterDelete.at(-1)?.({ req: req(id) }),
  };
};

describe(payloadCache, () => {
  it("clears a collection when a change is not a draft", async () => {
    const { change, log } = await setUp();

    await change("pages", { draft: true });

    expect(log).toStrictEqual([]);

    await change("pages");

    expect(log).toStrictEqual([`clear ${PAGES}`]);
  });

  it("clears on delete and when a global changes", async () => {
    const { change, log, remove } = await setUp();

    await remove("pages");
    await change("site-settings");

    expect(log).toStrictEqual([`clear ${PAGES}`, `clear ${SETTINGS}`]);
  });

  it("clears nothing for an excluded collection", async () => {
    const { change, log, remove } = await setUp();

    await change("form-submissions");
    await remove("form-submissions");

    expect(log).toStrictEqual([]);
  });

  it("waits for the commit, and clears each tag once", async () => {
    const { change, database, log } = await setUp();

    await change("pages", { id: "a" });
    await change("pages", { id: "a" });
    await change("site-settings", { id: "a" });
    await change("pages", { id: "b" });

    expect(log).toStrictEqual([]);

    await database.commitTransaction("a");

    expect(log).toStrictEqual(["commit a", `clear ${PAGES} ${SETTINGS}`]);
  });

  it("clears nothing for a change that was rolled back", async () => {
    const { change, database, log } = await setUp();

    await change("pages", { id: "a" });
    await database.rollbackTransaction("a");
    await database.commitTransaction("a");

    expect(log).toStrictEqual(["rollback a", "commit a"]);
  });

  it("clears nothing when the commit fails", async () => {
    const { change, database, log } = await setUp({
      commit: () => Promise.reject(new Error("connection lost")),
    });

    await change("pages", { id: "a" });

    await expect(database.commitTransaction("a")).rejects.toMatchObject({
      message: "connection lost",
    });
    expect(log).toStrictEqual([]);
  });

  it("logs a failed clear, because the change is already saved", async () => {
    const { change, database, logError } = await setUp({
      clearTags: () => Promise.reject(new Error("KV is down")),
    });

    await change("pages");
    await change("pages", { id: "a" });
    await database.commitTransaction("a");

    expect(logError).toHaveBeenCalledTimes(2);
  });

  it("tags a tracked read with everything it touched", async () => {
    const { read } = await setUp();
    const { context, tags } = trackReads();

    await read("pages", context);
    await read("pages", context);
    await read("site-settings", context);
    // A read nobody tracks.
    await read("form-submissions", {});

    expect(tags()).toStrictEqual([PAYLOAD_CACHE_TAG, PAGES, SETTINGS]);
  });
});
