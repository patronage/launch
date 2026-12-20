import { once } from "node:events";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it } from "vitest";

import { testContext } from "./test-context.ts";
import { sitemapLocations, warmCache } from "./warm-cache.ts";

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

interface Site {
  origin: string;
  paths: string[];
}

const servers: Server[] = [];

const PAGE = Symbol("page");

/**
 * A local site. Each route answers with its handler, or as a page (PAGE)
 * that says MISS the first time and HIT after, like vinext's cache. The home
 * page is always a page; anything else is a 404.
 */
const site = async (
  routes: Map<string, Handler | typeof PAGE>
): Promise<Site> => {
  const paths: string[] = [];
  const seen = new Set<string>();

  const server = createServer((req, res) => {
    const path = req.url ?? "/";
    paths.push(path);
    const route = routes.get(path) ?? (path === "/" ? PAGE : undefined);

    if (route === PAGE) {
      res.writeHead(200, {
        "content-type": "text/html",
        "x-vinext-cache": seen.has(path) ? "HIT" : "MISS",
      });
      seen.add(path);
      res.end("<html></html>");
    } else if (route) {
      route(req, res);
    } else {
      res.writeHead(404).end("not found");
    }
  });

  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  // SAFETY: a server listening on a TCP port reports an AddressInfo.
  const { port } = server.address() as AddressInfo;

  return { origin: `http://127.0.0.1:${port}`, paths };
};

const xml =
  (body: string, status = 200): Handler =>
  (_req, res) => {
    res.writeHead(status, { "content-type": "application/xml" }).end(body);
  };

const urlset = (...locs: string[]) =>
  `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locs
    .map((loc) => `<url><loc>${loc}</loc></url>`)
    .join("")}</urlset>`;

/** A context whose fetch reaches the network, here the local site. */
const liveContext = (argv: string[], env: Record<string, string> = {}) => ({
  ...testContext({ argv, env }),
  fetch: globalThis.fetch,
});

describe(sitemapLocations, () => {
  it("reads locations, entities and CDATA, and spots an index", () => {
    expect(
      sitemapLocations(
        "<sitemapindex><sitemap><loc> https://a.test/x?a=1&amp;b=2 </loc></sitemap><sitemap><loc><![CDATA[https://a.test/y]]></loc></sitemap></sitemapindex>"
      )
    ).toStrictEqual({
      index: true,
      locations: ["https://a.test/x?a=1&b=2", "https://a.test/y"],
    });
  });
});

describe(warmCache, () => {
  afterEach(async () => {
    for (const server of servers.splice(0)) {
      server.close();
      // oxlint-disable-next-line no-await-in-loop -- tests start one server.
      await once(server, "close");
    }
  });

  it("warms the home page, key pages and sitemap pages on the target origin", async () => {
    const target = await site(
      new Map<string, Handler | typeof PAGE>([
        ["/about", PAGE],
        ["/news/", PAGE],
        ["/news/first?page=2", PAGE],
        [
          "/sitemap.xml",
          xml(
            urlset(
              "https://production.example/",
              "https://production.example/news/",
              "https://production.example/news/first?page=2"
            )
          ),
        ],
      ])
    );

    const ctx = liveContext([target.origin, "/about", "--recheck=2"]);

    await warmCache(ctx);

    expect(target.paths).toStrictEqual([
      "/sitemap.xml",
      "/",
      "/about",
      "/news/",
      "/news/first?page=2",
      "/",
      "/about",
    ]);
    expect(ctx.logs[0]).toContain("Warming 4 pages");
    expect(ctx.logs[1]).toMatch(
      /^Warmed 4 of 4 pages in .*Median \d+ ms, slowest \d+ ms/u
    );
    expect(ctx.logs[2]).toMatch(/^Again \/: 200, HIT/u);
  });

  it("follows a sitemap index", async () => {
    const target = await site(
      new Map<string, Handler | typeof PAGE>([
        ["/a", PAGE],
        ["/b", PAGE],
        ["/pages.xml", xml(urlset("https://production.example/a"))],
        ["/posts.xml", xml(urlset("https://production.example/b"))],
        [
          "/sitemap.xml",
          xml(
            "<sitemapindex><sitemap><loc>https://production.example/pages.xml</loc></sitemap><sitemap><loc>https://production.example/posts.xml</loc></sitemap></sitemapindex>"
          ),
        ],
      ])
    );

    await warmCache(liveContext([target.origin, "--recheck=0"]));

    expect(target.paths).toStrictEqual([
      "/sitemap.xml",
      "/pages.xml",
      "/posts.xml",
      "/",
      "/a",
      "/b",
    ]);
  });

  it("still warms the home page when the sitemap fails, then exits 1", async () => {
    const target = await site(new Map([["/sitemap.xml", xml("oops", 500)]]));
    const ctx = liveContext([target.origin, "--recheck=0"]);

    await expect(warmCache(ctx)).rejects.toMatchObject({ exitCode: 1 });
    expect(target.paths).toStrictEqual(["/sitemap.xml", "/"]);
    expect(ctx.warnings).toStrictEqual([
      "  /sitemap.xml: sitemap answered 500",
    ]);
  });

  it("counts an empty sitemap as a failure", async () => {
    const target = await site(new Map([["/sitemap.xml", xml(urlset())]]));
    const ctx = liveContext([target.origin, "--recheck=0"]);

    await expect(warmCache(ctx)).rejects.toThrow("1 failure while warming");
    expect(ctx.warnings).toStrictEqual([
      "  /sitemap.xml: sitemap lists no pages",
    ]);
  });

  it("lists a redirect, a 404 and a 500 as failures without following them", async () => {
    const target = await site(
      new Map<string, Handler>([
        [
          "/broken",
          (_req, res) => {
            res.writeHead(500).end("error");
          },
        ],
        [
          "/moved",
          (_req, res) => {
            res.writeHead(301, { location: "/elsewhere" }).end();
          },
        ],
        [
          "/sitemap.xml",
          xml(
            urlset(
              "https://production.example/moved",
              "https://production.example/missing",
              "https://production.example/broken"
            )
          ),
        ],
      ])
    );

    const ctx = liveContext([target.origin, "--recheck=0"]);

    await expect(warmCache(ctx)).rejects.toThrow(
      `3 failures while warming ${target.origin}.`
    );
    expect(ctx.warnings.toSorted()).toStrictEqual([
      "  /broken: 500",
      "  /missing: 404",
      "  /moved: 301 redirect to /elsewhere",
    ]);
    expect(target.paths).not.toContain("/elsewhere");
  });

  it("refuses to send the Access token over plain HTTP", async () => {
    const target = await site(new Map());

    const ctx = liveContext([target.origin], {
      CF_ACCESS_CLIENT_ID: "id",
      CF_ACCESS_CLIENT_SECRET: "secret",
    });

    await expect(warmCache(ctx)).rejects.toThrow("over plain HTTP");
    expect(target.paths).toStrictEqual([]);
  });

  it("sends the Access token to an https origin", async () => {
    const calls: { headers: Headers; url: string }[] = [];

    const ctx = {
      ...testContext({
        argv: [
          "https://preview.example/ignored",
          "--no-sitemap",
          "--recheck=0",
        ],
        env: { CF_ACCESS_CLIENT_ID: "id", CF_ACCESS_CLIENT_SECRET: "secret" },
      }),
      fetch: (input: URL | RequestInfo, init?: RequestInit) => {
        calls.push({ headers: new Headers(init?.headers), url: String(input) });

        return Promise.resolve(new Response("ok"));
      },
    };

    await warmCache(ctx);

    expect(
      calls.map(({ headers, url }) => [
        url,
        headers.get("cf-access-client-id"),
        headers.get("cf-access-client-secret"),
      ])
    ).toStrictEqual([["https://preview.example/", "id", "secret"]]);
  });

  it("keeps a sitemap path that looks like another host on the origin", async () => {
    const urls: string[] = [];

    const ctx = {
      ...testContext({ argv: ["https://preview.example", "--recheck=0"] }),
      fetch: (input: URL | RequestInfo) => {
        urls.push(String(input));

        return Promise.resolve(
          new Response(
            urls.length === 1
              ? urlset("https://production.example//other.example/x")
              : "ok"
          )
        );
      },
    };

    await warmCache(ctx);

    expect(urls).toStrictEqual([
      "https://preview.example/sitemap.xml",
      "https://preview.example/",
      "https://preview.example//other.example/x",
    ]);
  });

  it("needs both Access variables or neither", async () => {
    await expect(
      warmCache(
        liveContext(["https://preview.example"], { CF_ACCESS_CLIENT_ID: "id" })
      )
    ).rejects.toThrow("Set both");
  });

  it.each([
    [[], "Usage"],
    [["not a url"], "is not a URL"],
    [["https://a.test", "about"], "must be a path"],
    [["https://a.test", "--concurrency=0"], "--concurrency must be"],
    [["https://a.test", "--sitemap=https://b.test/x.xml"], "--sitemap must"],
    [["https://a.test", "--nope"], "Unknown option --nope"],
  ])("refuses the arguments %j", async (argv, message) => {
    await expect(warmCache(liveContext(argv))).rejects.toThrow(message);
  });

  it("keeps to the concurrency limit", async () => {
    let inFlight = 0;
    let most = 0;

    const slow: Handler = (_req, res) => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      setTimeout(() => {
        inFlight -= 1;
        res.writeHead(200).end("ok");
      }, 20);
    };

    const pages = Array.from({ length: 8 }, (_, page) => `/p${page}`);

    const target = await site(
      new Map<string, Handler>([
        ["/", slow],
        ...pages.map((page): [string, Handler] => [page, slow]),
        [
          "/sitemap.xml",
          xml(
            urlset(...pages.map((page) => `https://production.example${page}`))
          ),
        ],
      ])
    );

    await warmCache(
      liveContext([target.origin, "--concurrency=2", "--recheck=0"])
    );

    expect(most).toBe(2);
  });
});
