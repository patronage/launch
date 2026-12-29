import type { LoggerConfig, RedactConfig } from "evlog";
import { initWorkersLogger, withEvlog } from "evlog/workers";
import type { WorkerExecutionContext } from "evlog/workers";
import { z } from "zod";

import type { RequestIdentify } from "./identity.ts";
import { isProbeResponse } from "./probe.ts";
import { requestStore } from "./request-store.ts";
import type { RequestStore } from "./request-store.ts";
import { upstreamFields } from "./upstream.ts";

export { withDataCacheLog } from "./data-cache.ts";

export {
  isProbePath,
  isProbeResponse,
  PROBE_FILE_ENDINGS,
  withProbeGuard,
} from "./probe.ts";

export { timedD1, timeUpstream } from "./upstream.ts";

export type { DataCacheCounts } from "./data-cache.ts";

export type { RequestIdentify, RequestIdentity } from "./identity.ts";

export type {
  ProbeEnding,
  ProbeGuardEntry,
  ProbeGuardOptions,
} from "./probe.ts";

export type { UpstreamTiming } from "./upstream.ts";

/**
 * Fields that never belong in a wide event, on top of evlog's built-in
 * patterns (emails, card numbers, IPv4, phone numbers, JWTs, bearer tokens).
 */
export const LAUNCH_REDACTION: RedactConfig = {
  paths: [
    "**.authorization",
    "**.body",
    "**.cookie",
    "**.headers",
    "**.password",
    "**.query",
    "**.secret",
    "**.token",
  ],
};

/** Paths that are never worth an event: build assets and browser probes. */
export const DEFAULT_EXCLUDE = [
  "/_next/static/**",
  "/*/_next/static/**",
  "/favicon.ico",
  "/robots.txt",
];

export interface RequestLogOptions<TEnv = unknown> {
  /** The `service` field on every event, such as `web-wordpress`. */
  service: string;
  /**
   * Who signed in, recorded as `authentication` on the event: the sign-in
   * result and an opaque id, never an email. It runs beside the request, and
   * a failure to tell leaves the field out. `accessIdentity` from
   * `@patronage/launch-logging/access` reads Cloudflare Access sign-ins.
   */
  identify?: RequestIdentify<TEnv>;
  /** Defaults to `production`. */
  environment?: string;
  version?: string;
  /**
   * Percentage (0 to 100) of healthy requests to keep. Errors (status 400 and
   * up) and slow requests are always kept. Defaults to 100.
   */
  sampleRate?: number;
  /** Requests at least this slow are always kept. Defaults to 1000 ms. */
  slowMs?: number;
  /** Route globs to skip entirely. Defaults to {@link DEFAULT_EXCLUDE}. */
  exclude?: string[];
}

/** Its result, or undefined when it fails: logging never fails a request. */
const orNothing = async <T>(work: () => Promise<T>): Promise<T | undefined> => {
  try {
    return await work();
  } catch {
    return undefined;
  }
};

/** The page cache result vinext reports: HIT, STALE or MISS. */
const cacheResult = (response: Response): string | undefined =>
  response.headers.get("x-vinext-cache") ??
  response.headers.get("x-nextjs-cache") ??
  undefined;

/** evlog sets `requestId` from `x-request-id` or `cf-ray`, else a UUID. */
const requestIdSchema = z.object({ requestId: z.string().optional() });

/** Anything with a Workers `fetch` handler, such as vinext's worker entry. */
export interface FetchEntry<TEnv> {
  // A method, not a function property, so an entry whose fetch takes the
  // Workers runtime's full ExecutionContext (EmDash's) fits: the wrapper hands
  // on the same context object the runtime gave it, only typed as evlog's
  // narrower WorkerExecutionContext.
  // oxlint-disable-next-line typescript/method-signature-style -- a method's parameters are checked bivariantly, which is what lets EmDash's entry fit without a cast.
  fetch(
    request: Request,
    env: TEnv,
    ctx: WorkerExecutionContext
  ): Promise<Response> | Response;
}

const clampRate = (rate: number | undefined): number => {
  if (rate === undefined || Number.isNaN(rate)) {
    return 100;
  }

  return Math.min(100, Math.max(0, rate));
};

/**
 * Wrap a Worker's fetch entry so every request emits one evlog wide event as
 * a JSON console line. Nothing else is needed to collect it: Workers Logs keep
 * it for seven days, and Workers Trace Events Logpush (`logpush: true` on the
 * Worker) copies it to R2. With Logpush off, this costs one console line per
 * request and nothing more, so it is safe to leave on everywhere.
 */
export const withRequestLog = <TEnv, TEntry extends FetchEntry<TEnv>>(
  entry: TEntry,
  options: RequestLogOptions<TEnv>
): TEntry & FetchEntry<TEnv> => {
  const rate = clampRate(options.sampleRate);

  const environment: LoggerConfig["env"] = {
    environment: options.environment ?? "production",
    service: options.service,
  };

  if (options.version) {
    environment.version = options.version;
  }

  const config: LoggerConfig = { env: environment, redact: LAUNCH_REDACTION };

  if (rate < 100) {
    config.sampling = {
      keep: [{ status: 400 }, { duration: options.slowMs ?? 1000 }],
      rates: { info: rate },
    };
  }

  initWorkersLogger(config);

  const wrapped = withEvlog<TEnv>(
    (request, env, ctx, log) => {
      // The event's own ID, for lines logged after it is emitted.
      const { data } = requestIdSchema.safeParse(log.getContext());

      const store: RequestStore = {
        open: true,
        requestId: data?.requestId,
        upstream: new Map(),
      };

      // Started now, read once the response is ready: it costs the request
      // no time unless it outlasts it.
      const { identify } = options;

      const identified = identify
        ? orNothing(() => identify(request, env))
        : undefined;

      return requestStore.run(store, async () => {
        try {
          const response = await entry.fetch(request, env, ctx);

          // withProbeGuard answered it: one cheap event, marked as such.
          if (isProbeResponse(response)) {
            log.set({ probe: true });

            return response;
          }

          const cache = cacheResult(response);

          if (cache) {
            log.set({ cache });
          }

          return response;
        } finally {
          // evlog emits when the handler returns or throws (it waits only for
          // event streams), so these totals cover the work before the
          // response starts, the same span as `duration`: a page's top-level
          // awaited reads, but not reads inside a Suspense boundary that
          // streams later. Traces cover those.
          if (store.upstream.size > 0) {
            log.set({ upstream: upstreamFields(store.upstream) });
          }

          if (store.dataCache) {
            log.set({ dataCache: store.dataCache });
          }

          const identity = await identified;

          if (identity) {
            log.set({ authentication: identity });
          }

          // Anything later, such as a background refresh, logs its own line.
          store.open = false;
        }
      });
    },
    {
      exclude: options.exclude ?? DEFAULT_EXCLUDE,
      redact: LAUNCH_REDACTION,
    }
  );

  // Keep the entry's other handlers, such as scheduled or queue.
  return { ...entry, fetch: wrapped.fetch };
};
