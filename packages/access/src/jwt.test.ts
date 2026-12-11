import { once } from "node:events";

import { SignJWT } from "jose";
import type { JWTPayload } from "jose";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import {
  accessIssuer,
  accessJwksUrl,
  verifyAccessJwt,
  verifyAccessRequest,
} from "./jwt.ts";
import { AUD, signToken, TEAM_DOMAIN, testKeys } from "./test-keys.ts";

/** Claims as a test signs them: `sub` may be malformed on purpose. */
type TestClaims = Omit<JWTPayload, "sub"> & { sub?: string | number };

/** Signs exactly these claims, with no defaults; `iat` only when given. */
const signClaims = (
  privateKey: CryptoKey,
  claims: TestClaims,
  issuedAt?: number
): Promise<string> => {
  // Rebuilt entry by entry so a malformed `sub` reaches the token as given.
  const jwt = new SignJWT(Object.fromEntries(Object.entries(claims)))
    .setProtectedHeader({ alg: "RS256", kid: "primary" })
    .setExpirationTime("5m")
    .setIssuer(TEAM_DOMAIN)
    .setAudience(AUD);

  return (issuedAt === undefined ? jwt : jwt.setIssuedAt(issuedAt)).sign(
    privateKey
  );
};

const nowSeconds = (): number => Math.floor(Date.now() / 1000);

const USER = {
  email: "editor@example.com",
  sub: "access-subject",
  type: "app",
};

/** A certs endpoint that never answers; only the abort signal ends it. */
const neverAnswers = async (
  _input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> => {
  const signal = init?.signal;

  if (signal) {
    await once(signal, "abort");
  }

  throw signal?.reason ?? new Error("No abort signal");
};

describe("access JWT", () => {
  let keys: Awaited<ReturnType<typeof testKeys>>;
  let otherKeys: Awaited<ReturnType<typeof testKeys>>;

  beforeAll(async () => {
    keys = await testKeys();
    otherKeys = await testKeys();
  });

  const config = () => ({
    audience: AUD,
    getKey: keys.getKey,
    teamDomain: TEAM_DOMAIN,
  });

  describe(verifyAccessJwt, () => {
    it("accepts a user login", async () => {
      const token = await signToken(keys.privateKey);

      await expect(verifyAccessJwt(token, config())).resolves.toMatchObject({
        identity: {
          email: "editor@example.com",
          kind: "user",
          subject: "access-subject",
        },
        ok: true,
      });
    });

    it("accepts a service token as a service identity", async () => {
      const token = await signToken(keys.privateKey, {
        common_name: "client-id.access",
        email: undefined,
        sub: "",
      });

      await expect(verifyAccessJwt(token, config())).resolves.toMatchObject({
        identity: { commonName: "client-id.access", kind: "service" },
        ok: true,
      });
    });

    it("accepts one of several audiences and a trailing slash on the team domain", async () => {
      const token = await signToken(keys.privateKey);

      const result = await verifyAccessJwt(token, {
        ...config(),
        audience: ["old-aud", AUD],
        teamDomain: `${TEAM_DOMAIN}/`,
      });

      expect(result.ok).toBeTruthy();
    });

    it.each([
      ["missing", null, "missing_token"],
      ["empty", "", "missing_token"],
      ["malformed", "one.two", "invalid_token"],
    ])("rejects a %s token", async (_name, token, reason) => {
      await expect(verifyAccessJwt(token, config())).resolves.toStrictEqual({
        ok: false,
        reason,
      });
    });

    it("rejects when not configured", async () => {
      const token = await signToken(keys.privateKey);
      const notConfigured = { ok: false, reason: "not_configured" };

      await expect(
        verifyAccessJwt(token, { ...config(), audience: [] })
      ).resolves.toStrictEqual(notConfigured);
      await expect(
        verifyAccessJwt(token, { ...config(), teamDomain: "" })
      ).resolves.toStrictEqual(notConfigured);
    });

    it("rejects the wrong audience, issuer or key", async () => {
      const token = await signToken(keys.privateKey);
      const foreign = await signToken(otherKeys.privateKey);
      const invalid = { ok: false, reason: "invalid_token" };

      await expect(
        verifyAccessJwt(token, { ...config(), audience: "other" })
      ).resolves.toStrictEqual(invalid);
      await expect(
        verifyAccessJwt(token, {
          ...config(),
          teamDomain: "https://other.cloudflareaccess.com",
        })
      ).resolves.toStrictEqual(invalid);
      await expect(verifyAccessJwt(foreign, config())).resolves.toStrictEqual(
        invalid
      );
    });

    it("applies a 60 second leeway to expiry", async () => {
      const now = Math.floor(Date.now() / 1000);
      const withinLeeway = await signToken(keys.privateKey, {}, now - 30);
      const pastLeeway = await signToken(keys.privateKey, {}, now - 120);
      const result = await verifyAccessJwt(withinLeeway, config());

      expect(result.ok).toBeTruthy();
      await expect(
        verifyAccessJwt(pastLeeway, config())
      ).resolves.toStrictEqual({ ok: false, reason: "expired" });
    });

    it("rejects a token with no identity claim", async () => {
      const token = await signToken(keys.privateKey, { email: "not-an-email" });

      await expect(verifyAccessJwt(token, config())).resolves.toStrictEqual({
        ok: false,
        reason: "invalid_token",
      });
    });

    it("rejects HS256", async () => {
      const token = await new SignJWT({ email: "editor@example.com" })
        .setProtectedHeader({ alg: "HS256", kid: "primary" })
        .setExpirationTime("5m")
        .setIssuer(TEAM_DOMAIN)
        .setAudience(AUD)
        .sign(new TextEncoder().encode("shared-secret-shared-secret-shared"));

      await expect(verifyAccessJwt(token, config())).resolves.toStrictEqual({
        ok: false,
        reason: "invalid_token",
      });
    });

    it("rejects a token without exp", async () => {
      const token = await new SignJWT(USER)
        .setProtectedHeader({ alg: "RS256", kid: "primary" })
        .setIssuedAt()
        .setIssuer(TEAM_DOMAIN)
        .setAudience(AUD)
        .sign(keys.privateKey);

      await expect(verifyAccessJwt(token, config())).resolves.toStrictEqual({
        ok: false,
        reason: "invalid_token",
      });
    });
  });

  describe("refusals", () => {
    const invalid = { ok: false, reason: "invalid_token" };

    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    it("refuses a user token without a sub", async () => {
      const { sub: _sub, ...withoutSub } = USER;
      const token = await signClaims(keys.privateKey, withoutSub, nowSeconds());

      await expect(verifyAccessJwt(token, config())).resolves.toStrictEqual(
        invalid
      );
    });

    it("refuses a user token with an empty sub", async () => {
      const token = await signToken(keys.privateKey, { sub: "" });

      await expect(verifyAccessJwt(token, config())).resolves.toStrictEqual(
        invalid
      );
    });

    it("refuses a user token with a non-string sub", async () => {
      const token = await signClaims(
        keys.privateKey,
        { ...USER, sub: 42 },
        nowSeconds()
      );

      await expect(verifyAccessJwt(token, config())).resolves.toStrictEqual(
        invalid
      );
    });

    it.each([
      ["outside Access's format", "launch-verify:editor@example.com"],
      ["too long", "a".repeat(129)],
    ])("refuses a user token whose sub is %s", async (_name, sub) => {
      const token = await signToken(keys.privateKey, { sub });

      await expect(verifyAccessJwt(token, config())).resolves.toStrictEqual(
        invalid
      );
    });

    it.each([
      ["empty", ""],
      ["null", null],
      ["not an address", "not-an-email"],
    ])("refuses a service token beside an %s email", async (_name, email) => {
      const token = await signToken(keys.privateKey, {
        common_name: "client-id.access",
        email,
        sub: "",
      });

      await expect(verifyAccessJwt(token, config())).resolves.toStrictEqual(
        invalid
      );
    });

    it("refuses a service token whose type is not app", async () => {
      const org = await signToken(keys.privateKey, {
        common_name: "client-id.access",
        email: undefined,
        sub: "",
        type: "org",
      });

      const untyped = await signToken(keys.privateKey, {
        common_name: "client-id.access",
        email: undefined,
        sub: "",
        type: undefined,
      });

      await expect(verifyAccessJwt(org, config())).resolves.toStrictEqual(
        invalid
      );
      await expect(verifyAccessJwt(untyped, config())).resolves.toStrictEqual(
        invalid
      );
    });

    it("refuses a service token that names a subject", async () => {
      const token = await signToken(keys.privateKey, {
        common_name: "client-id.access",
        email: undefined,
      });

      await expect(verifyAccessJwt(token, config())).resolves.toStrictEqual(
        invalid
      );
    });

    it("refuses a token with both an email and a common_name", async () => {
      const token = await signToken(keys.privateKey, {
        common_name: "client-id.access",
      });

      await expect(verifyAccessJwt(token, config())).resolves.toStrictEqual(
        invalid
      );
    });

    it("refuses a token without iat", async () => {
      const token = await signClaims(keys.privateKey, USER);

      await expect(verifyAccessJwt(token, config())).resolves.toStrictEqual(
        invalid
      );
    });

    it("refuses a token issued in the future", async () => {
      const issued = nowSeconds();
      const withinLeeway = await signClaims(keys.privateKey, USER, issued + 30);
      const future = await signClaims(keys.privateKey, USER, issued + 120);

      const result = await verifyAccessJwt(withinLeeway, config());

      expect(result.ok).toBeTruthy();
      await expect(verifyAccessJwt(future, config())).resolves.toStrictEqual(
        invalid
      );
    });

    it("refuses a user token whose type is not app", async () => {
      const org = await signToken(keys.privateKey, { type: "org" });
      const untyped = await signToken(keys.privateKey, { type: undefined });

      await expect(verifyAccessJwt(org, config())).resolves.toStrictEqual(
        invalid
      );
      await expect(verifyAccessJwt(untyped, config())).resolves.toStrictEqual(
        invalid
      );
    });

    it("gives up on a slow JWKS endpoint after 5 seconds", async () => {
      const timeouts: number[] = [];

      // The certs endpoint never answers; only the abort signal ends the fetch.
      vi.stubGlobal("fetch", neverAnswers);

      const timeout = AbortSignal.timeout.bind(AbortSignal);
      vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
        timeouts.push(ms);

        return timeout(0);
      });

      const token = await signToken(keys.privateKey);

      const result = await verifyAccessJwt(token, {
        audience: AUD,
        teamDomain: "https://slow-jwks.cloudflareaccess.com",
      });

      expect(result).toStrictEqual({ ok: false, reason: "invalid_token" });
      expect(timeouts).toStrictEqual([5000]);
    });

    it.each([
      ["http", "http://team.cloudflareaccess.com"],
      ["another host", "https://team.example.com"],
      ["a lookalike host", "https://team.cloudflareaccess.com.example.com"],
      ["a path", "https://team.cloudflareaccess.com/other"],
      ["a port", "https://team.cloudflareaccess.com:8443"],
      ["credentials", "https://user@team.cloudflareaccess.com"],
      ["not a URL", "team.cloudflareaccess.com"],
    ])("refuses a team domain with %s", async (_name, teamDomain) => {
      const token = await signToken(keys.privateKey);

      await expect(
        verifyAccessJwt(token, { ...config(), teamDomain })
      ).resolves.toStrictEqual({ ok: false, reason: "not_configured" });
    });

    it.each(["http://127.0.0.1:8787", "https://localhost"])(
      "trusts a loopback team domain (%s) for a local stand-in",
      async (issuer) => {
        const token = await new SignJWT(USER)
          .setProtectedHeader({ alg: "RS256", kid: "primary" })
          .setIssuedAt()
          .setExpirationTime("5m")
          .setIssuer(issuer)
          .setAudience(AUD)
          .sign(keys.privateKey);

        const result = await verifyAccessJwt(token, {
          ...config(),
          teamDomain: issuer,
        });

        expect(result.ok).toBeTruthy();
      }
    );
  });

  describe(verifyAccessRequest, () => {
    it("reads the Cf-Access-Jwt-Assertion header", async () => {
      const request = new Request("https://cms.example.org/graphql", {
        headers: {
          "Cf-Access-Jwt-Assertion": await signToken(keys.privateKey),
        },
      });

      const result = await verifyAccessRequest(request, config());

      expect(result.ok).toBeTruthy();
    });
  });

  describe("issuer helpers", () => {
    it("normalizes the team domain", () => {
      expect(accessIssuer(" https://team.cloudflareaccess.com// ")).toBe(
        TEAM_DOMAIN
      );
      expect(accessJwksUrl(TEAM_DOMAIN).href).toBe(
        `${TEAM_DOMAIN}/cdn-cgi/access/certs`
      );
    });
  });
});
