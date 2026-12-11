import { SignJWT, generateKeyPair } from "jose";
import { describe, expect, it } from "vitest";

import { accessIdentity, opaqueActor } from "./access-identity.ts";

const TEAM = "https://demo-team.cloudflareaccess.com";
const ADMIN_AUD = "admin-aud";
const GATEWAY_AUD = "gateway-aud";

const keys = await generateKeyPair("RS256");

const token = (audience: string, claims: Record<string, string> = {}) =>
  new SignJWT({ email: "editor@example.org", type: "app", ...claims })
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer(TEAM)
    .setAudience(audience)
    .setSubject("subject-1")
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(keys.privateKey);

const identify = accessIdentity({ getKey: () => keys.publicKey });

const env = {
  ACCESS_AUD: ADMIN_AUD,
  ACCESS_GATEWAY_AUD: GATEWAY_AUD,
  ACCESS_TEAM_DOMAIN: "demo-team.cloudflareaccess.com",
};

const request = (headers: Record<string, string>) =>
  new Request("https://cms.example.org/admin", { headers });

describe(accessIdentity, () => {
  it("names an admin signed in through Access by an opaque id, never the email", async () => {
    const result = await identify(
      request({ "Cf-Access-Jwt-Assertion": await token(ADMIN_AUD) }),
      env
    );

    expect(result).toStrictEqual({
      actor: await opaqueActor({
        claims: {},
        email: "editor@example.org",
        kind: "user",
        subject: "subject-1",
      }),
      method: "access",
      outcome: "allowed",
    });
    expect(JSON.stringify(result)).not.toContain("editor@example.org");
  });

  it("names a call the MCP gateway forwarded by the same id", async () => {
    const viaAdmin = await identify(
      request({ "Cf-Access-Jwt-Assertion": await token(ADMIN_AUD) }),
      env
    );

    const viaGateway = await identify(
      request({ "X-Access-User-Jwt": await token(GATEWAY_AUD) }),
      env
    );

    expect(viaGateway).toMatchObject({ method: "gateway", outcome: "allowed" });
    expect(viaGateway?.actor).toBe(viaAdmin?.actor);
  });

  it("records a token for the wrong application as denied, with no id", async () => {
    const result = await identify(
      request({ "Cf-Access-Jwt-Assertion": await token(GATEWAY_AUD) }),
      env
    );

    expect(result).toStrictEqual({
      method: "access",
      outcome: "denied",
      reason: "invalid_token",
    });
  });

  it("records nothing for a public page, or without Access settings", async () => {
    await expect(identify(request({}), env)).resolves.toBeUndefined();
    await expect(
      identify(
        request({ "Cf-Access-Jwt-Assertion": await token(ADMIN_AUD) }),
        {}
      )
    ).resolves.toBeUndefined();
  });
});
