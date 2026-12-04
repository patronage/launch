import {
  ACCESS_ASSERTION_HEADER,
  FORWARDED_JWT_HEADER,
  verifyAccessJwt,
} from "@patronage/access";
import type { AccessIdentity, AccessJwtConfig } from "@patronage/access";

import type { RequestIdentify, RequestIdentity } from "./identity.ts";

/** The Worker settings a Launch site already has for its Access sign-in. */
export interface AccessIdentityEnv {
  /** `https://team.cloudflareaccess.com`, with or without the scheme. */
  ACCESS_TEAM_DOMAIN?: string;
  /** The audience of the Access application in front of the admin. */
  ACCESS_AUD?: string;
  /** The MCP gateway's audience, for calls the gateway forwards. */
  ACCESS_GATEWAY_AUD?: string;
}

export interface AccessIdentityOptions {
  /** For tests: where the signing keys come from. */
  getKey?: AccessJwtConfig["getKey"];
}

const teamUrl = (value: string | undefined): string => {
  const trimmed = (value ?? "").trim().replace(/\/+$/u, "");

  if (!trimmed) {
    return "";
  }

  return /^https?:\/\//u.test(trimmed) ? trimmed : `https://${trimmed}`;
};

/** The same opaque id the MCP gateway records for the same person. */
export const opaqueActor = async (
  identity: AccessIdentity
): Promise<string> => {
  const name =
    identity.kind === "service"
      ? identity.commonName
      : identity.subject || identity.email;

  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(name)
  );

  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 16);
};

/**
 * Reads the Access sign-in a request carries: the browser's, which Access adds
 * in front of the admin, or the editor's token the MCP gateway forwards. The
 * token is verified before it is trusted, so a header a visitor sets on a
 * public page records `denied`, never someone else's id. This only names who
 * signed in; the CMS still decides what they may do, and checks the gateway's
 * proof itself.
 */
export const accessIdentity =
  (options: AccessIdentityOptions = {}): RequestIdentify<AccessIdentityEnv> =>
  async (request, env) => {
    const teamDomain = teamUrl(env.ACCESS_TEAM_DOMAIN);
    const browser = request.headers.get(ACCESS_ASSERTION_HEADER);
    const forwarded = request.headers.get(FORWARDED_JWT_HEADER);

    let method: RequestIdentity["method"] = "access";
    let token = browser;
    let audience = env.ACCESS_AUD;

    if (!browser && forwarded) {
      method = "gateway";
      token = forwarded;
      audience = env.ACCESS_GATEWAY_AUD;
    }

    if (!(teamDomain && token && audience)) {
      return;
    }

    const config: AccessJwtConfig = { audience, teamDomain };

    if (options.getKey) {
      config.getKey = options.getKey;
    }

    const result = await verifyAccessJwt(token, config);

    if (!result.ok) {
      return { method, outcome: "denied", reason: result.reason };
    }

    return {
      actor: await opaqueActor(result.identity),
      method,
      outcome: "allowed",
    };
  };
