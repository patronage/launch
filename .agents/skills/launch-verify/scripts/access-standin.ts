#!/usr/bin/env node
// A stand-in for a Cloudflare Access team domain, for local runs only. It
// makes a signing key when it starts, serves the public half where Access
// serves its keys (`/cdn-cgi/access/certs`), and keeps the private half in a
// file beside its receipt so a drive can sign a JWT for a synthetic editor.
//
// It also answers `/cdn-cgi/access/get-identity` for a token it signed, sent
// as the CF_Authorization cookie, as EmDash's Access provider asks it.
//
// It listens on 127.0.0.1 only, and a token it signs is trusted only by local
// servers started with this origin as their ACCESS_TEAM_DOMAIN.
import {
  createHash,
  createPrivateKey,
  createSign,
  createVerify,
  generateKeyPairSync,
  randomUUID,
} from "node:crypto";
import type { KeyObject, JsonWebKey } from "node:crypto";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";

interface StoredKey {
  jwk: JsonWebKey;
  /** New on every start, so verifiers that cached the last key fetch again. */
  kid: string;
}

/** The audience tag local servers are given for the gateway's application. */
export const STANDIN_AUDIENCE = "launch-verify-gateway";

/** The origin local servers use as their ACCESS_TEAM_DOMAIN. */
export const standinIssuer = (port: number): string =>
  `http://127.0.0.1:${port}`;

/**
 * A stable, UUID-shaped subject for a synthetic editor, as Access issues for a
 * real one: verifiers refuse a `sub` outside Access's format.
 */
export const standinSubject = (email: string): string => {
  const hex = createHash("sha256")
    .update(`launch-verify:${email}`)
    .digest("hex");

  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join("-");
};

const base64url = (value: Buffer | string): string =>
  Buffer.from(value).toString("base64url");

/**
 * Signs an Access-shaped JWT for one synthetic editor with the stand-in's
 * current key. A restarted stand-in has a new key, so sign per run.
 */
export const mintAccessJwt = (options: {
  email: string;
  keyFile: string;
  port: number;
}): string => {
  const stored: StoredKey = JSON.parse(readFileSync(options.keyFile, "utf-8"));
  const key = createPrivateKey({ format: "jwk", key: stored.jwk });
  const now = Math.floor(Date.now() / 1000);

  const header = base64url(
    JSON.stringify({ alg: "RS256", kid: stored.kid, typ: "JWT" })
  );

  const claims = base64url(
    JSON.stringify({
      aud: [STANDIN_AUDIENCE],
      email: options.email,
      exp: now + 3600,
      iat: now,
      iss: standinIssuer(options.port),
      nonce: randomUUID(),
      sub: standinSubject(options.email),
      type: "app",
    })
  );

  const signature = createSign("RSA-SHA256")
    .update(`${header}.${claims}`)
    .sign(key);

  return `${header}.${claims}.${base64url(signature)}`;
};

const COOKIE = /(?:^|;\s*)CF_Authorization=(?<token>[^;]+)/u;

/**
 * The identity Access would return for a token this stand-in signed with
 * `publicKey`'s pair, or null for any other token.
 */
export const identityFor = (
  cookie: string | undefined,
  publicKey: KeyObject
): {
  email: string;
  groups: [];
  idp: { type: string };
  name: string;
} | null => {
  const token = COOKIE.exec(cookie ?? "")?.groups?.token ?? "";
  const [header = "", claims = "", signature = ""] = token.split(".");

  const signed = createVerify("RSA-SHA256")
    .update(`${header}.${claims}`)
    .verify(publicKey, Buffer.from(signature, "base64url"));

  if (!signed) {
    return null;
  }

  const { email }: { email?: unknown } = JSON.parse(
    Buffer.from(claims, "base64url").toString()
  );

  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- a claim this stand-in signed itself
  return typeof email === "string"
    ? {
        email,
        groups: [],
        idp: { type: "launch-verify" },
        name: email.split("@")[0] ?? email,
      }
    : null;
};

const serve = (port: number, keyFile: string): void => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });

  const stored: StoredKey = {
    jwk: privateKey.export({ format: "jwk" }),
    kid: `launch-verify-${randomUUID()}`,
  };

  writeFileSync(keyFile, JSON.stringify(stored), { mode: 0o600 });
  chmodSync(keyFile, 0o600);

  const keys = JSON.stringify({
    keys: [
      {
        ...publicKey.export({ format: "jwk" }),
        alg: "RS256",
        kid: stored.kid,
        use: "sig",
      },
    ],
  });

  // Loopback only, on both families: Workers fetch 127.0.0.1 and Doctor
  // probes localhost, which may resolve to ::1.
  for (const host of ["127.0.0.1", "::1"]) {
    createServer((request, response) => {
      if (request.method === "GET" && request.url === "/cdn-cgi/access/certs") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(keys);

        return;
      }

      if (
        request.method === "GET" &&
        request.url === "/cdn-cgi/access/get-identity"
      ) {
        const identity = identityFor(request.headers.cookie, publicKey);

        response.writeHead(identity ? 200 : 401, {
          "content-type": "application/json",
        });
        response.end(JSON.stringify(identity ?? { err: "invalid token" }));

        return;
      }

      response.writeHead(404, { "content-type": "text/plain" });
      response.end("Not found");
    })
      .once("error", (error) => {
        console.error(`Access stand-in could not listen on ${host}:`, error);
      })
      .listen(port, host, () => {
        console.log(`Access stand-in serving keys on ${host}:${port}`);
      });
  }
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const [portArgument, keyFile] = process.argv.slice(2);
  const port = Number(portArgument);

  if (Number.isInteger(port) && port > 0 && keyFile) {
    serve(port, keyFile);
  } else {
    console.error("Usage: access-standin.ts <port> <key-file>");
    process.exitCode = 2;
  }
}
