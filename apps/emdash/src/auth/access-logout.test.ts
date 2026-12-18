import { describe, expect, it } from "vitest";

import {
  ACCESS_OPT_OUT_COOKIE,
  ACCESS_SIGN_IN_PATH,
  accessOptedOut,
  handleAccessLogout,
  isSameOriginPost,
} from "./access-logout";

const ORIGIN = "https://cms.example.test";
const HELD = `other=1; ${ACCESS_OPT_OUT_COOKIE}=1`;

const run = async (
  path: string,
  init: RequestInit = {},
  upstream = new Response("upstream")
) => {
  let calls = 0;
  const request = new Request(`${ORIGIN}${path}`, init);

  const response = await handleAccessLogout(
    request,
    new URL(request.url),
    () => {
      calls += 1;

      return Promise.resolve(upstream);
    }
  );

  return { calls, response };
};

describe(accessOptedOut, () => {
  it("finds the cookie among others", () => {
    expect(accessOptedOut(new Headers({ cookie: HELD }))).toBeTruthy();
  });

  it("ignores a cookie whose name only starts the same", () => {
    expect(
      accessOptedOut(new Headers({ cookie: `${ACCESS_OPT_OUT_COOKIE}-x=1` }))
    ).toBeFalsy();
  });

  it("is false without cookies", () => {
    expect(accessOptedOut(new Headers())).toBeFalsy();
  });
});

describe(isSameOriginPost, () => {
  it("trusts Fetch Metadata first", () => {
    expect(
      isSameOriginPost(
        new Headers({ origin: ORIGIN, "sec-fetch-site": "cross-site" }),
        ORIGIN
      )
    ).toBeFalsy();
  });

  it("falls back to Origin", () => {
    expect(
      isSameOriginPost(new Headers({ origin: ORIGIN }), ORIGIN)
    ).toBeTruthy();
  });

  it("refuses a request with no source", () => {
    expect(isSameOriginPost(new Headers(), ORIGIN)).toBeFalsy();
  });
});

describe(handleAccessLogout, () => {
  it("sets the opt-out cookie on a successful logout", async () => {
    const { calls, response } = await run("/_emdash/api/auth/logout", {
      method: "POST",
    });

    expect(calls).toBe(1);
    await expect(response.text()).resolves.toBe("upstream");
    expect(response.headers.get("set-cookie")).toMatch(
      new RegExp(
        `^${ACCESS_OPT_OUT_COOKIE}=1; Max-Age=3600; Path=/; HttpOnly; SameSite=Lax; Secure$`,
        "u"
      )
    );
  });

  it("leaves a failed logout alone", async () => {
    const { response } = await run(
      "/_emdash/api/auth/logout",
      { method: "POST" },
      new Response("no", { status: 500 })
    );

    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("passes admin pages through without the cookie", async () => {
    const { calls } = await run("/_emdash/admin/login");

    expect(calls).toBe(1);
  });

  it.each([
    "/_emdash/admin",
    "/_emdash/admin/login",
    "/_emdash/oauth/authorize",
  ])("shows the signed-out page on %s while held", async (path) => {
    const { calls, response } = await run(path, {
      headers: { cookie: HELD },
    });

    expect(calls).toBe(0);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.text()).resolves.toContain(ACCESS_SIGN_IN_PATH);
  });

  it("refuses the admin API while held", async () => {
    const { calls, response } = await run("/_emdash/api/content/pages", {
      headers: { "cf-access-jwt-assertion": "jwt", cookie: HELD },
    });

    expect(calls).toBe(0);
    expect(response.status).toBe(401);
  });

  it.each(["authorization", "cf-access-token", "cf-access-client-id"])(
    "lets an API call with %s through while held",
    async (header) => {
      const { calls } = await run("/_emdash/api/content/pages", {
        headers: {
          "cf-access-jwt-assertion": "jwt",
          cookie: HELD,
          [header]: "token",
        },
      });

      expect(calls).toBe(1);
    }
  );

  it("keeps public media and form rewrites working while held", async () => {
    const { calls } = await run("/_emdash/api/media/file/photo.jpg", {
      headers: { cookie: HELD },
    });

    expect(calls).toBe(1);
  });

  it("leaves public pages alone while held", async () => {
    const { calls } = await run("/news", { headers: { cookie: HELD } });

    expect(calls).toBe(1);
  });

  it("clears the cookie on a same-origin sign-in", async () => {
    const { calls, response } = await run(ACCESS_SIGN_IN_PATH, {
      headers: { cookie: HELD, "sec-fetch-site": "same-origin" },
      method: "POST",
    });

    expect(calls).toBe(0);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/_emdash/admin");
    expect(response.headers.get("set-cookie")).toMatch(
      new RegExp(`^${ACCESS_OPT_OUT_COOKIE}=; Max-Age=0;`, "u")
    );
  });

  it("refuses a cross-site sign-in", async () => {
    const { response } = await run(ACCESS_SIGN_IN_PATH, {
      headers: { "sec-fetch-site": "cross-site" },
      method: "POST",
    });

    expect(response.status).toBe(403);
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("refuses a GET to the sign-in route", async () => {
    const { response } = await run(ACCESS_SIGN_IN_PATH);

    expect(response.status).toBe(405);
  });
});
