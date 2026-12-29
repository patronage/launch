import { describe, expect, it } from "vitest";

import { mayBeSignedIn } from "./credentials.ts";

const headers = (init: Record<string, string>) => new Headers(init);

describe(mayBeSignedIn, () => {
  it.each([
    {},
    { cookie: "_ga=1; theme=dark" },
    { cookie: "not-payload-token=abc" },
    { cookie: "payload-access-off=1" },
    { "x-user-jwt": "abc" },
  ])("takes %o for a visitor", (init) => {
    expect(mayBeSignedIn(headers(init))).toBeFalsy();
  });

  it.each([
    { cookie: "payload-token=abc" },
    { cookie: "_ga=1; payload-token=abc" },
    { authorization: "users API-Key abc" },
  ])("asks Payload about %o", (init) => {
    expect(mayBeSignedIn(headers(init))).toBeTruthy();
  });

  it("knows a site's own cookie prefix and headers", () => {
    expect(
      mayBeSignedIn(headers({ cookie: "site-token=abc" }), {
        cookiePrefix: "site",
      })
    ).toBeTruthy();
    expect(
      mayBeSignedIn(headers({ "x-user-jwt": "abc" }), {
        headerNames: ["X-User-Jwt"],
      })
    ).toBeTruthy();
  });
});
