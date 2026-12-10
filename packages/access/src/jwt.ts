import { createRemoteJWKSet, errors, jwtVerify } from "jose";
import type { JWTPayload, JWTVerifyGetKey } from "jose";
import { z } from "zod";

/** Header Cloudflare Access sets on every request it lets through to an origin. */
export const ACCESS_ASSERTION_HEADER = "Cf-Access-Jwt-Assertion";

/**
 * Header a gateway uses to forward a user's Access JWT past a second Access
 * edge. Cloudflare owns the `Cf-Access-*` family and overwrites the assertion
 * header when the origin is itself behind Access, so the user's token travels
 * under this name instead.
 */
export const FORWARDED_JWT_HEADER = "X-Access-User-Jwt";

/** Clock skew accepted on `exp`, `nbf` and `iat`, matching the WordPress verifier. */
export const LEEWAY_SECONDS = 60;

export interface AccessJwtConfig {
  /**
   * Team domain, e.g. `https://team.cloudflareaccess.com`. Used as the exact
   * issuer, and must be an https `*.cloudflareaccess.com` origin. The only
   * exception is a loopback origin (`http://127.0.0.1:<port>`,
   * `http://localhost:<port>`), for a local Access stand-in in tests.
   */
  teamDomain: string;
  /** Application audience tag (AUD). Several during a migration between applications. */
  audience: string | readonly string[];
  /** Override key resolution; defaults to the team's remote JWKS. */
  getKey?: JWTVerifyGetKey;
}

export type AccessFailureReason =
  | "missing_token"
  | "not_configured"
  | "invalid_token"
  | "expired";

/**
 * A verified Access identity. A user login carries `email`; a service token
 * carries `commonName` (its client ID) and no email.
 */
export type AccessIdentity =
  | { kind: "user"; email: string; subject: string; claims: JWTPayload }
  | { kind: "service"; commonName: string; claims: JWTPayload };

export type AccessVerifyResult =
  | { ok: true; identity: AccessIdentity }
  | { ok: false; reason: AccessFailureReason };

/** An Access user id. Access issues UUIDs; this allows any id of that shape. */
const ACCESS_SUBJECT = /^[A-Za-z0-9-]{1,128}$/u;

const userClaims = z.object({
  email: z.email(),
  sub: z.string().regex(ACCESS_SUBJECT),
  type: z.literal("app"),
});

const issuedAtClaim = z.object({ iat: z.number() });

// Access sends `sub: ""` and `type: "app"` on a service token; any other
// subject names a user.
const serviceClaims = z.object({
  common_name: z.string().trim().min(1),
  sub: z.literal("").optional(),
  type: z.literal("app"),
});

/** A Cloudflare Access team domain; a team name is a DNS label. */
const ACCESS_TEAM_HOST =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/u;

/** Hosts a local Access stand-in may use as its team domain. */
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** Normalize a team domain to the exact issuer Access puts in `iss`. */
export const accessIssuer = (teamDomain: string): string =>
  teamDomain.trim().replace(/\/+$/u, "");

/** URL of the team's signing keys (served as both JWKS and PEM certificates). */
export const accessJwksUrl = (teamDomain: string): URL =>
  new URL(`${accessIssuer(teamDomain)}/cdn-cgi/access/certs`);

/**
 * Whether a team domain may be trusted as an issuer: an https
 * `<team>.cloudflareaccess.com` origin with nothing after it. A loopback http
 * origin is also allowed, so tests and launch-verify can point a server at a
 * local Access stand-in; a deployed Worker cannot reach loopback, so it never
 * trusts a remote host this way.
 */
const isTrustedTeamDomain = (teamDomain: string): boolean => {
  const issuer = accessIssuer(teamDomain);
  let url: URL;

  try {
    url = new URL(issuer);
  } catch {
    return false;
  }

  if (url.origin !== issuer) {
    return false;
  }

  if (LOOPBACK_HOSTS.has(url.hostname)) {
    return url.protocol === "http:" || url.protocol === "https:";
  }

  return (
    url.protocol === "https:" &&
    !url.port &&
    ACCESS_TEAM_HOST.test(url.hostname)
  );
};

/** Time allowed for fetching the team's signing keys. */
const JWKS_TIMEOUT_MS = 5000;

const remoteKeySets = new Map<string, JWTVerifyGetKey>();

const remoteKeySet = (teamDomain: string): JWTVerifyGetKey => {
  const issuer = accessIssuer(teamDomain);
  const cached = remoteKeySets.get(issuer);

  if (cached) {
    return cached;
  }

  const keySet = createRemoteJWKSet(accessJwksUrl(issuer), {
    timeoutDuration: JWKS_TIMEOUT_MS,
  });

  remoteKeySets.set(issuer, keySet);

  return keySet;
};

const identityFrom = (payload: JWTPayload): AccessIdentity | null => {
  // A user login and a service token are mutually exclusive.
  if (payload.email !== undefined && payload.common_name !== undefined) {
    return null;
  }

  if (payload.email !== undefined) {
    const user = userClaims.safeParse(payload);

    return user.success
      ? {
          claims: payload,
          email: user.data.email,
          kind: "user",
          subject: user.data.sub,
        }
      : null;
  }

  const service = serviceClaims.safeParse(payload);

  return service.success
    ? {
        claims: payload,
        commonName: service.data.common_name,
        kind: "service",
      }
    : null;
};

/**
 * Verify a Cloudflare Access JWT: RS256 only, a trusted team domain as the
 * exact issuer, accepted audience, `exp` and `nbf` with a 60 second leeway,
 * `iat` no later than 60 seconds from now, and exactly one identity. A user
 * needs an email, a non-empty Access subject (`sub`) and `type: "app"`; a
 * service token needs `common_name`, `type: "app"`, an empty `sub` and no email.
 */
export const verifyAccessJwt = async (
  token: string | null | undefined,
  config: AccessJwtConfig
): Promise<AccessVerifyResult> => {
  if (!token) {
    return { ok: false, reason: "missing_token" };
  }

  const audience = [config.audience].flat();

  if (
    !config.teamDomain ||
    !isTrustedTeamDomain(config.teamDomain) ||
    audience.length === 0 ||
    audience.includes("")
  ) {
    return { ok: false, reason: "not_configured" };
  }

  try {
    const { payload } = await jwtVerify(
      token,
      config.getKey ?? remoteKeySet(config.teamDomain),
      {
        algorithms: ["RS256"],
        audience,
        clockTolerance: LEEWAY_SECONDS,
        issuer: accessIssuer(config.teamDomain),
        requiredClaims: ["exp"],
      }
    );

    // jose checks that `exp` is a number; JSON has no NaN or Infinity, so a
    // number here is finite. `iat` must be present and not later than the
    // leeway allows.
    const issued = issuedAtClaim.safeParse(payload);

    if (
      !issued.success ||
      issued.data.iat > Math.floor(Date.now() / 1000) + LEEWAY_SECONDS
    ) {
      return { ok: false, reason: "invalid_token" };
    }

    const identity = identityFrom(payload);

    return identity
      ? { identity, ok: true }
      : { ok: false, reason: "invalid_token" };
  } catch (error) {
    if (error instanceof errors.JWTExpired) {
      return { ok: false, reason: "expired" };
    }

    return { ok: false, reason: "invalid_token" };
  }
};

/** Verify the assertion Access attached to an incoming request. */
export const verifyAccessRequest = (
  request: Request,
  config: AccessJwtConfig,
  header: string = ACCESS_ASSERTION_HEADER
): Promise<AccessVerifyResult> =>
  verifyAccessJwt(request.headers.get(header), config);
