/**
 * Render every page in a site's sitemap once, so the first visitors after a
 * deploy don't wait for a cold render. vinext keys its page cache by build,
 * so each deploy starts with no cached pages.
 *
 *   pnpm run warm-cache <origin> [/key-path ...] [--concurrency=6]
 *     [--sitemap=/sitemap.xml] [--no-sitemap] [--recheck=3] [--timeout=60]
 *
 * It requests the home page and any key paths first, then each page the
 * sitemap lists (following a sitemap index). The sitemap may name the
 * production host, so only each URL's path and query are requested, on
 * `origin`. Redirects are not followed: any answer other than 200 is a
 * failure, and any failure makes the script exit 1 after it lists them.
 *
 * With CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET both set, every
 * request carries that Access service token, for a Preview behind Access.
 * The token is only ever sent to `origin`, and only over HTTPS.
 */
import { ScriptError } from "./script.ts";
import type { ScriptContext } from "./script.ts";

export interface WarmCacheOptions {
  /** Requests in flight at once. Default 6. */
  concurrency?: number;
  /** Pages requested a second time to check they come from the cache. */
  recheck?: number;
  /** Where the sitemap is on the origin. Default /sitemap.xml. */
  sitemap?: string;
  /** Seconds before one request is given up. Default 60. */
  timeout?: number;
}

const DEFAULTS = {
  concurrency: 6,
  recheck: 3,
  sitemap: "/sitemap.xml",
  timeout: 60,
} as const;

/** A sitemap index can't hold another index, but allow one level of slack. */
const MAX_SITEMAP_DEPTH = 2;
const MAX_CONCURRENCY = 32;
const USER_AGENT = "launch-warm-cache";

const usage =
  "Usage: warm-cache <origin> [/key-path ...] [--concurrency=N] [--sitemap=/sitemap.xml] [--no-sitemap] [--recheck=N] [--timeout=seconds]";

interface Page {
  cache: string | undefined;
  ms: number;
  path: string;
}

interface Failure {
  path: string;
  reason: string;
}

interface Args {
  concurrency: number;
  keyPaths: string[];
  origin: URL;
  recheck: number;
  sitemap: string | undefined;
  timeout: number;
}

const parseCount = (
  flag: string,
  value: string,
  { max, min }: { max: number; min: number }
) => {
  const count = Number(value);

  if (!Number.isInteger(count) || count < min || count > max) {
    throw new ScriptError(
      `--${flag} must be a whole number from ${min} to ${max}.`
    );
  }

  return count;
};

const parseOrigin = (target: string | undefined) => {
  if (!target) {
    throw new ScriptError(usage);
  }

  let url: URL;

  try {
    url = new URL(target);
  } catch {
    throw new ScriptError(`${target} is not a URL.\n${usage}`);
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new ScriptError(`${target} is not an http or https URL.`);
  }

  return new URL(url.origin);
};

const parseArgs = (
  argv: readonly string[],
  defaults: Required<WarmCacheOptions>
): Args => {
  let { concurrency, recheck, timeout } = defaults;
  let sitemap: string | undefined = defaults.sitemap;
  const positional: string[] = [];

  for (const arg of argv) {
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }

    const equals = arg.indexOf("=");
    const flag = arg.slice(2, equals === -1 ? undefined : equals);
    const value = equals === -1 ? "" : arg.slice(equals + 1);

    switch (flag) {
      case "concurrency": {
        concurrency = parseCount(flag, value, { max: MAX_CONCURRENCY, min: 1 });
        break;
      }

      case "no-sitemap": {
        sitemap = undefined;
        break;
      }

      case "recheck": {
        recheck = parseCount(flag, value, { max: 50, min: 0 });
        break;
      }

      case "sitemap": {
        if (!value.startsWith("/") || value.startsWith("//")) {
          throw new ScriptError("--sitemap must be a path on the origin.");
        }

        sitemap = value;
        break;
      }

      case "timeout": {
        timeout = parseCount(flag, value, { max: 600, min: 1 });
        break;
      }

      default: {
        throw new ScriptError(`Unknown option --${flag}.\n${usage}`);
      }
    }
  }

  const [target, ...keyPaths] = positional;
  const origin = parseOrigin(target);

  for (const keyPath of keyPaths) {
    if (!keyPath.startsWith("/") || keyPath.startsWith("//")) {
      throw new ScriptError(
        `Key page ${keyPath} must be a path such as /about.`
      );
    }
  }

  return { concurrency, keyPaths, origin, recheck, sitemap, timeout };
};

/** The Access service token headers, or none when neither variable is set. */
const accessHeaders = (ctx: ScriptContext, origin: URL) => {
  const id = ctx.env.CF_ACCESS_CLIENT_ID;
  const secret = ctx.env.CF_ACCESS_CLIENT_SECRET;

  if (!(id || secret)) {
    return {};
  }

  if (!(id && secret)) {
    throw new ScriptError(
      "Set both CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET, or neither."
    );
  }

  if (origin.protocol !== "https:") {
    throw new ScriptError(
      `Refusing to send the Access service token over plain HTTP to ${origin.origin}. Use an https origin, or unset CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET.`
    );
  }

  return { "CF-Access-Client-Id": id, "CF-Access-Client-Secret": secret };
};

const ENTITIES = new Map([
  ["amp", "&"],
  ["apos", "'"],
  ["gt", ">"],
  ["lt", "<"],
  ["quot", '"'],
]);

const decodeXml = (text: string) =>
  text.replaceAll(
    /&(?<entity>#x[\da-f]+|#\d+|[a-z]+);/giu,
    (match, entity: string) => {
      const lower = entity.toLowerCase();

      if (lower.startsWith("#x")) {
        return String.fromCodePoint(Number.parseInt(lower.slice(2), 16));
      }

      if (lower.startsWith("#")) {
        return String.fromCodePoint(Number(lower.slice(1)));
      }

      return ENTITIES.get(lower) ?? match;
    }
  );

/** The `<loc>` values of a sitemap or sitemap index, in order. */
export const sitemapLocations = (xml: string) => {
  const locations: string[] = [];

  for (const match of xml.matchAll(/<loc>\s*(?<loc>[\s\S]*?)\s*<\/loc>/giu)) {
    const raw = match.groups?.loc ?? "";
    const cdata = /^<!\[CDATA\[(?<text>[\s\S]*)\]\]>$/u.exec(raw)?.groups?.text;
    const value = (cdata ?? decodeXml(raw)).trim();

    if (value) {
      locations.push(value);
    }
  }

  return { index: /<sitemapindex[\s>]/iu.test(xml), locations };
};

/**
 * The path and query of a sitemap URL, to request on the target origin, or
 * undefined for anything that isn't an http page.
 */
const pathOf = (location: string, origin: URL) => {
  let url: URL;

  try {
    url = new URL(location, origin);
  } catch {
    return;
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return;
  }

  return `${url.pathname}${url.search}`;
};

/** Run `work` on each item with at most `limit` in flight. */
const eachLimited = async <T>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<void>
) => {
  // The workers share one iterator, so each item is taken exactly once.
  const queue = items.values();

  const worker = async () => {
    for (const item of queue) {
      // oxlint-disable-next-line no-await-in-loop -- each worker runs one request at a time.
      await work(item);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker)
  );
};

const cacheStatus = (headers: Headers) =>
  headers.get("x-vinext-cache") ??
  headers.get("x-nextjs-cache") ??
  headers.get("cf-cache-status") ??
  undefined;

const median = (values: readonly number[]) => {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);

  return sorted.length % 2
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
};

const slowestOf = (pages: readonly Page[]) => {
  let slowest: Page | undefined;

  for (const page of pages) {
    if (!slowest || page.ms > slowest.ms) {
      slowest = page;
    }
  }

  return slowest;
};

const statusReason = (response: Response) => {
  const location = response.headers.get("location");

  return location
    ? `${response.status} redirect to ${location}`
    : `${response.status}`;
};

const failureReason = (error: Error) => {
  if (error.name === "TimeoutError") {
    return "timed out";
  }

  const cause = error.cause instanceof Error ? `: ${error.cause.message}` : "";

  return `network error (${error.message}${cause})`;
};

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

type Answer =
  | { body: string; failed?: undefined; ms: number; response: Response }
  | { failed: string };

export const warmCache = async (
  ctx: ScriptContext,
  options: WarmCacheOptions = {}
) => {
  const args = parseArgs(ctx.argv, { ...DEFAULTS, ...options });
  const { origin } = args;
  const headers = { ...accessHeaders(ctx, origin), "user-agent": USER_AGENT };
  const failures: Failure[] = [];

  /** GET a path on the origin without following redirects. Never throws. */
  const request = async (path: string, accept: string): Promise<Answer> => {
    // Joined as text, not resolved: `new URL("//host/x", origin)` would send
    // the request, and the token, to another host.
    const url = new URL(`${origin.origin}${path}`);

    if (url.origin !== origin.origin) {
      return { failed: `not on ${origin.origin}` };
    }

    const started = performance.now();

    try {
      const response = await ctx.fetch(url, {
        headers: { ...headers, accept },
        redirect: "manual",
        signal: AbortSignal.timeout(args.timeout * 1000),
      });

      // The render streams, so it isn't done (or cached) until the body ends.
      const body = await response.text();

      return { body, ms: performance.now() - started, response };
    } catch (error) {
      return {
        failed: error instanceof Error ? failureReason(error) : "network error",
      };
    }
  };

  /** Each page path the sitemap at `path` lists, following an index. */
  const readSitemap = async (
    path: string,
    depth: number
  ): Promise<string[]> => {
    const answer = await request(path, "application/xml, text/xml");

    if (answer.failed !== undefined) {
      failures.push({ path, reason: `sitemap ${answer.failed}` });

      return [];
    }

    if (answer.response.status !== 200) {
      failures.push({
        path,
        reason: `sitemap answered ${statusReason(answer.response)}`,
      });

      return [];
    }

    const { index, locations } = sitemapLocations(answer.body);

    const paths = locations
      .map((location) => pathOf(location, origin))
      .filter((value) => value !== undefined);

    if (paths.length === 0) {
      failures.push({ path, reason: "sitemap lists no pages" });

      return [];
    }

    if (!index) {
      return paths;
    }

    if (depth >= MAX_SITEMAP_DEPTH) {
      failures.push({ path, reason: "sitemap index nested too deep" });

      return [];
    }

    const children: string[] = [];

    for (const child of paths) {
      // oxlint-disable-next-line no-await-in-loop -- one sitemap at a time keeps the load on the origin to the page requests.
      children.push(...(await readSitemap(child, depth + 1)));
    }

    return children;
  };

  const sitemapPaths = args.sitemap ? await readSitemap(args.sitemap, 0) : [];
  const paths = [...new Set(["/", ...args.keyPaths, ...sitemapPaths])];

  ctx.log(
    `Warming ${plural(paths.length, "page")} on ${origin.origin}, ${args.concurrency} at a time.`
  );

  const pages: Page[] = [];
  const started = performance.now();

  await eachLimited(paths, args.concurrency, async (path) => {
    const answer = await request(path, "text/html");

    if (answer.failed !== undefined) {
      failures.push({ path, reason: answer.failed });
    } else if (answer.response.status === 200) {
      pages.push({
        cache: cacheStatus(answer.response.headers),
        ms: answer.ms,
        path,
      });
    } else {
      failures.push({ path, reason: statusReason(answer.response) });
    }
  });

  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  const slowest = slowestOf(pages);

  const timing = slowest
    ? ` Median ${Math.round(median(pages.map((page) => page.ms)))} ms, slowest ${Math.round(slowest.ms)} ms (${slowest.path}).`
    : "";

  ctx.log(
    `Warmed ${pages.length} of ${plural(paths.length, "page")} in ${seconds}s.${timing}`
  );

  // Ask again for the first few pages, in the order they were listed (the
  // home page and key pages first), to see whether the warm-up stuck.
  const order = new Map(paths.map((path, position) => [path, position]));

  const recheck = pages
    .toSorted((a, b) => (order.get(a.path) ?? 0) - (order.get(b.path) ?? 0))
    .slice(0, args.recheck);

  for (const page of recheck) {
    // oxlint-disable-next-line no-await-in-loop -- rechecks are few, and read best in order.
    const answer = await request(page.path, "text/html");

    ctx.log(
      answer.failed === undefined
        ? `Again ${page.path}: ${answer.response.status}, ${cacheStatus(answer.response.headers) ?? "no cache header"}, ${Math.round(answer.ms)} ms (first ${Math.round(page.ms)} ms).`
        : `Again ${page.path}: ${answer.failed}.`
    );
  }

  if (failures.length > 0) {
    for (const failure of failures) {
      ctx.warn(`  ${failure.path}: ${failure.reason}`);
    }

    throw new ScriptError(
      `${plural(failures.length, "failure")} while warming ${origin.origin}.`
    );
  }
};
