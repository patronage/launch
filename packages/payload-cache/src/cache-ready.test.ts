import { describe, expect, it } from "vitest";

import { withCacheReady } from "./cache-ready.ts";

/** An entry that logs, wrapped with a cache and a context that log too. */
const setUp = () => {
  const log: string[] = [];

  const entry = withCacheReady(
    {
      fetch: ({ url }: Request, _env: string, _ctx: string) => {
        log.push(`fetch ${url}`);

        return new Response("page");
      },
      helper: () => "helped",
      name: "site",
      scheduled({ cron }: { cron: string }, env: string, ctx: string) {
        log.push(`${this.name} ${cron} ${env} ${ctx}`);

        return Promise.resolve();
      },
    },
    {
      registerCache: (env: string) => {
        log.push(`register ${env}`);
      },
      runWithContext: (ctx: string, run) => {
        log.push(`run in ${ctx}`);

        return run();
      },
    }
  );

  return { entry, log };
};

describe(withCacheReady, () => {
  it("sets up the cache before a job, and runs it in the event's context", async () => {
    const { entry, log } = setUp();

    await entry.scheduled({ cron: "hourly" }, "env", "ctx");

    expect(log).toStrictEqual([
      "register env",
      "run in ctx",
      "site hourly env ctx",
    ]);
  });

  it("returns what the handler returns", async () => {
    const { entry, log } = setUp();
    const url = "https://site.example/guide";
    const response = entry.fetch(new Request(url), "env", "ctx");

    await expect(response.text()).resolves.toBe("page");
    expect(log).toStrictEqual(["register env", "run in ctx", `fetch ${url}`]);
  });

  it("leaves everything that is not an event handler alone", () => {
    const { entry, log } = setUp();

    expect(entry.helper()).toBe("helped");
    expect(entry.name).toBe("site");
    expect(log).toStrictEqual([]);
  });
});
