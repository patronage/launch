import {
  accessFetch,
  isAccessRejection,
  verifyAccessJwt,
} from "@patronage/access";
import type { AccessFetchOptions } from "@patronage/access";
import { timeUpstream } from "@patronage/launch-logging";

import { WordPressQueryError } from "./response.ts";

/** Where WordPress is and how to get past Cloudflare Access to reach it. */
export interface WordPressTransportConfig {
  /** The WordPress origin, such as `https://cms.example.org`. */
  origin: string;
  /**
   * The Access service token. Leave both empty for a WordPress without
   * Access (local Docker); setting only one fails closed.
   */
  accessClientId?: string;
  accessClientSecret?: string;
  /** Previews only: the secret that binds a forwarded editor JWT to this front-end. */
  accessProofSecret?: string;
  /** Previews only: the Access team domain and the preview application's AUD. */
  accessTeamDomain?: string;
  accessPreviewAudience?: string;
  /** The `upstream.<name>` the reads count toward on the wide event. */
  upstreamName?: string;
  /**
   * How long to wait for WordPress to answer, in milliseconds, before the
   * request fails with `WordPressQueryError("timeout")`. Default 30 seconds
   * ({@link DEFAULT_WORDPRESS_TIMEOUT_MS}); `Infinity` turns the limit off. It
   * covers the wait for the response headers, so a large original image can
   * still stream. A `signal` in the request's `init` still works alongside it.
   */
  timeoutMs?: number;
  /** Injected for tests; defaults to the global fetch. */
  fetch?: typeof fetch;
}

/**
 * A fetch to WordPress: `previewJwt` is the editor's Access JWT, forwarded
 * with a gateway proof for preview reads. Pass undefined for public reads.
 */
export type WordPressFetch = (
  input: string,
  init?: RequestInit,
  previewJwt?: string | null
) => Promise<Response>;

const TRAILING_SLASH = /\/+$/u;

/** The default time limit for a WordPress request: 30 seconds. */
export const DEFAULT_WORDPRESS_TIMEOUT_MS = 30_000;

/** The longest delay setTimeout takes; longer ones fire at once. */
const MAX_TIMER_MS = 2_147_483_647;

type Transport = (
  input: RequestInfo | URL,
  init?: RequestInit
) => Promise<Response>;

/**
 * Wraps the underlying fetch with the time limit, and turns a failure of the
 * fetch itself into a WordPressQueryError. An abort from the caller's own
 * signal is rethrown unchanged.
 */
const withTimeLimit =
  (transport: Transport, timeoutMs: number): Transport =>
  async (input, init) => {
    const callerSignal = init?.signal ?? undefined;
    const limit = new AbortController();

    const timer =
      timeoutMs > MAX_TIMER_MS
        ? undefined
        : setTimeout(() => {
            limit.abort(
              new WordPressQueryError("timeout", "WordPress request timed out")
            );
          }, timeoutMs);

    const signal = callerSignal
      ? AbortSignal.any([callerSignal, limit.signal])
      : limit.signal;

    try {
      return await transport(input, { ...init, signal });
    } catch (error) {
      if (callerSignal?.aborted) {
        throw error;
      }

      if (limit.signal.aborted) {
        throw new WordPressQueryError("timeout", "WordPress request timed out");
      }

      throw new WordPressQueryError("network", "WordPress request failed");
    } finally {
      clearTimeout(timer);
    }
  };

/**
 * Builds the one transport a front-end uses for every WordPress request:
 * GraphQL reads and original media alike.
 *
 * - Refuses URLs on any other origin, so credentials can't leak.
 * - Sends the Access service token when one is configured, and turns an
 *   Access login redirect into an error instead of following it.
 * - For previews, verifies the editor's Access JWT and forwards it with a
 *   gateway proof (the patronage-access mu-plugin's contract).
 * - Counts each request toward `upstream.<name>` (default `wordpress`) on
 *   the request's wide event from `@patronage/launch-logging`. A 5xx counts as an
 *   error; callers still check the status themselves.
 * - Ends a request WordPress hasn't answered within `timeoutMs` (default 30
 *   seconds) with `WordPressQueryError("timeout")`, and turns any other fetch
 *   failure into `WordPressQueryError("network")`. Both count as errors on
 *   `upstream.<name>`. An abort from the caller's own `signal` is rethrown
 *   as it is.
 */
export const createWordPressFetch = (
  config: WordPressTransportConfig
): WordPressFetch => {
  const { origin } = new URL(config.origin.replace(TRAILING_SLASH, ""));
  const clientId = config.accessClientId ?? "";
  const clientSecret = config.accessClientSecret ?? "";
  const timeoutMs = config.timeoutMs ?? DEFAULT_WORDPRESS_TIMEOUT_MS;

  if (!(timeoutMs > 0)) {
    throw new RangeError("WordPress timeoutMs must be a positive number.");
  }

  const underlying: Transport =
    config.fetch ?? ((input, init) => fetch(input, init));

  const transport = withTimeLimit(underlying, timeoutMs);

  const send = async (
    input: string,
    init: RequestInit,
    previewJwt: string | null | undefined
  ): Promise<Response> => {
    if (new URL(input).origin !== origin) {
      throw new Error(
        "WordPress credentials cannot be sent to another origin."
      );
    }

    if (!(clientId || clientSecret)) {
      return transport(input, init);
    }

    if (!(clientId && clientSecret)) {
      throw new Error("WordPress Access service token is incomplete.");
    }

    let forward;

    if (previewJwt !== undefined) {
      if (!config.accessProofSecret) {
        throw new Error(
          "WordPress previews need the Access gateway proof secret."
        );
      }

      const verified = await verifyAccessJwt(previewJwt, {
        audience: config.accessPreviewAudience ?? "",
        teamDomain: config.accessTeamDomain ?? "",
      });

      if (!verified.ok || verified.identity.kind !== "user" || !previewJwt) {
        throw new Error("WordPress previews require a verified Access user.");
      }

      forward = { jwt: previewJwt, proofSecret: config.accessProofSecret };
    }

    const options: AccessFetchOptions = {
      fetch: transport,
      serviceToken: { clientId, clientSecret },
    };

    if (forward) {
      options.forward = forward;
    }

    const response = await accessFetch(
      input,
      { ...init, redirect: "manual" },
      options
    );

    if (isAccessRejection(response)) {
      await response.body?.cancel();

      throw new Error("Cloudflare Access refused the WordPress request.");
    }

    return response;
  };

  return (input, init, previewJwt) =>
    timeUpstream(
      config.upstreamName ?? "wordpress",
      () => send(input, init ?? {}, previewJwt),
      (response) => response.status >= 500
    );
};
