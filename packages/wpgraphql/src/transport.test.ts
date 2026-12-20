import { once } from "node:events";

import { withRequestLog } from "@patronage/launch-logging";
import { describe, expect, it, vi } from "vitest";

import { WordPressQueryError } from "./response.ts";
import { createWordPressFetch } from "./transport.ts";

const ORIGIN = "https://cms.example.org";

const recorder = (
  response: () => Response = () => Response.json({ data: {} })
) =>
  vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
    () => Promise.resolve(response())
  );

/** A fetch that never answers until its signal aborts. */
const stalled = () =>
  vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
    async (_input, init) => {
      const signal = init?.signal;

      if (!signal) {
        throw new Error("The transport sent no signal.");
      }

      if (!signal.aborted) {
        await once(signal, "abort");
      }

      throw signal.reason;
    }
  );

describe(createWordPressFetch, () => {
  it("sends public reads without Access headers when no token is set", async () => {
    const fetch = recorder();

    const wordpressFetch = createWordPressFetch({
      fetch,
      origin: `${ORIGIN}/`,
    });

    await wordpressFetch(`${ORIGIN}/graphql`, { method: "POST" });

    const headers = new Headers(fetch.mock.calls[0]?.[1]?.headers);

    expect(headers.has("CF-Access-Client-Id")).toBeFalsy();
  });

  it("adds the service token and refuses to follow redirects", async () => {
    const fetch = recorder();

    const wordpressFetch = createWordPressFetch({
      accessClientId: "id",
      accessClientSecret: "secret",
      fetch,
      origin: ORIGIN,
    });

    await wordpressFetch(`${ORIGIN}/graphql`, {
      headers: { "CF-Access-Client-Id": "from-the-request" },
      method: "POST",
    });

    const init = fetch.mock.calls[0]?.[1];
    const headers = new Headers(init?.headers);

    expect(headers.get("CF-Access-Client-Id")).toBe("id");
    expect(headers.get("CF-Access-Client-Secret")).toBe("secret");
    expect(init?.redirect).toBe("manual");
  });

  it("refuses another origin", async () => {
    const fetch = recorder();
    const wordpressFetch = createWordPressFetch({ fetch, origin: ORIGIN });

    await expect(
      wordpressFetch("https://elsewhere.example/graphql")
    ).rejects.toThrow("another origin");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("fails closed on half a service token", async () => {
    const wordpressFetch = createWordPressFetch({
      accessClientId: "id",
      fetch: recorder(),
      origin: ORIGIN,
    });

    await expect(wordpressFetch(`${ORIGIN}/graphql`)).rejects.toThrow(
      "incomplete"
    );
  });

  it("turns an Access login redirect into an error", async () => {
    const wordpressFetch = createWordPressFetch({
      accessClientId: "id",
      accessClientSecret: "secret",
      fetch: recorder(
        () =>
          new Response(null, {
            headers: {
              location:
                "https://team.cloudflareaccess.com/cdn-cgi/access/login",
            },
            status: 302,
          })
      ),
      origin: ORIGIN,
    });

    await expect(wordpressFetch(`${ORIGIN}/graphql`)).rejects.toThrow(
      "Access refused"
    );
  });

  it("needs the proof secret for a preview read", async () => {
    const wordpressFetch = createWordPressFetch({
      accessClientId: "id",
      accessClientSecret: "secret",
      fetch: recorder(),
      origin: ORIGIN,
    });

    await expect(
      wordpressFetch(`${ORIGIN}/graphql`, {}, "jwt")
    ).rejects.toThrow("proof secret");
  });

  it("counts reads, and 5xx answers as errors, on the wide event", async () => {
    const lines: unknown[] = [];

    for (const method of ["log", "info", "warn", "error"] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        lines.push(...args);
      });
    }

    const wordpressFetch = createWordPressFetch({
      fetch: recorder(() => new Response("down", { status: 503 })),
      origin: ORIGIN,
    });

    const entry = withRequestLog(
      {
        fetch: async () => {
          await wordpressFetch(`${ORIGIN}/graphql`);
          await wordpressFetch(`${ORIGIN}/graphql`);

          return new Response("ok");
        },
      },
      { service: "test" }
    );

    await entry.fetch(
      new Request("https://www.example.org/about"),
      {},
      {
        waitUntil: () => {},
      }
    );
    vi.restoreAllMocks();

    const event = lines.find(
      (line): line is { upstream: { wordpress?: unknown } } =>
        typeof line === "object" && line !== null && "upstream" in line
    );

    expect(event?.upstream?.wordpress).toMatchObject({ calls: 2, errors: 2 });
  });

  describe("time limit", () => {
    it("answers a read that finishes inside the limit", async () => {
      const fetch = recorder();

      const wordpressFetch = createWordPressFetch({
        fetch,
        origin: ORIGIN,
        timeoutMs: 1000,
      });

      const response = await wordpressFetch(`${ORIGIN}/graphql`);

      expect(response.ok).toBeTruthy();
      expect(fetch.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
    });

    it("fails a read that runs past the limit with a timeout error", async () => {
      const wordpressFetch = createWordPressFetch({
        accessClientId: "id",
        accessClientSecret: "secret",
        fetch: stalled(),
        origin: ORIGIN,
        timeoutMs: 10,
      });

      const read = wordpressFetch(`${ORIGIN}/graphql`);

      await expect(read).rejects.toBeInstanceOf(WordPressQueryError);
      await expect(read).rejects.toMatchObject({
        code: "timeout",
        message: "WordPress request timed out",
      });
    });

    it("turns a network failure into a network error", async () => {
      const wordpressFetch = createWordPressFetch({
        fetch: () =>
          Promise.reject(new TypeError(`fetch failed: ${ORIGIN}/graphql`)),
        origin: ORIGIN,
      });

      const read = wordpressFetch(`${ORIGIN}/graphql`);

      await expect(read).rejects.toBeInstanceOf(WordPressQueryError);
      await expect(read).rejects.toMatchObject({
        code: "network",
        message: "WordPress request failed",
      });
    });

    it("rethrows an abort from the caller's own signal unchanged", async () => {
      const controller = new AbortController();
      const reason = new Error("caller gave up");

      const wordpressFetch = createWordPressFetch({
        fetch: stalled(),
        origin: ORIGIN,
      });

      const read = wordpressFetch(`${ORIGIN}/graphql`, {
        signal: controller.signal,
      });

      controller.abort(reason);

      await expect(read).rejects.toBe(reason);
    });

    it("keeps a caller's own timeout signal working", async () => {
      const wordpressFetch = createWordPressFetch({
        fetch: stalled(),
        origin: ORIGIN,
      });

      const read = wordpressFetch(`${ORIGIN}/graphql`, {
        signal: AbortSignal.timeout(10),
      });

      await expect(read).rejects.not.toBeInstanceOf(WordPressQueryError);
      await expect(read).rejects.toMatchObject({ name: "TimeoutError" });
    });

    it("leaves our own errors as they are", async () => {
      const wordpressFetch = createWordPressFetch({
        fetch: recorder(),
        origin: ORIGIN,
      });

      await expect(
        wordpressFetch("https://elsewhere.example/graphql")
      ).rejects.not.toBeInstanceOf(WordPressQueryError);
    });

    it("refuses a limit that isn't a positive number", () => {
      expect(() =>
        createWordPressFetch({ origin: ORIGIN, timeoutMs: 0 })
      ).toThrow(RangeError);
    });

    it("counts a timeout as an error on the wide event", async () => {
      const lines: unknown[] = [];

      for (const method of ["log", "info", "warn", "error"] as const) {
        vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
          lines.push(...args);
        });
      }

      const wordpressFetch = createWordPressFetch({
        fetch: stalled(),
        origin: ORIGIN,
        timeoutMs: 10,
      });

      const entry = withRequestLog(
        {
          fetch: async () => {
            await wordpressFetch(`${ORIGIN}/graphql`).catch(() => null);

            return new Response("ok");
          },
        },
        { service: "test" }
      );

      await entry.fetch(
        new Request("https://www.example.org/"),
        {},
        {
          waitUntil: () => {},
        }
      );
      vi.restoreAllMocks();

      const event = lines.find(
        (line): line is { upstream: { wordpress?: unknown } } =>
          typeof line === "object" && line !== null && "upstream" in line
      );

      expect(event?.upstream?.wordpress).toMatchObject({ calls: 1, errors: 1 });
    });
  });
});
