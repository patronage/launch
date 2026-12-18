// Logging out of the admin when Cloudflare Access signs editors in, the way
// Payload (apps/payload/src/lib/access-opt-out.ts) and WordPress's
// patronage-access plugin do it.
//
// EmDash's logout ends its own session but leaves the Access session alone,
// and its Access provider signs in whoever the Access JWT names on every
// /_emdash request. So without more, the admin's redirect to its login page
// signs the editor straight back in. Logout therefore also sets a one-hour
// opt-out cookie. While the browser holds it, admin pages show a signed-out
// page instead, with a "Sign in with Access" button that clears the cookie,
// and the admin's API answers 401 to calls that come through Access.
//
// The cookie can only hold sign-in back. It never signs anyone in, so an
// expired, missing or forged one does no harm. It runs as EmDash's outer
// middleware (astro.config.mjs), ahead of EmDash's own auth.

/** How long the opt-out lasts. After it, Access signs the editor in again. */
export const ACCESS_OPT_OUT_SECONDS = 60 * 60;

export const ACCESS_OPT_OUT_COOKIE = "launch-access-off";

/** Where the signed-out page's "Sign in with Access" button posts. */
export const ACCESS_SIGN_IN_PATH = "/_emdash/access-sign-in";

const LOGOUT_PATH = "/_emdash/api/auth/logout";
const ADMIN_PATH = "/_emdash/admin";
const OAUTH_PATH = "/_emdash/oauth";
const API_PREFIX = "/_emdash/api/";

/** The header Access adds to every request it lets through. */
const ACCESS_ASSERTION = "cf-access-jwt-assertion";

/**
 * Headers that carry an explicit credential: an EmDash API token, or an
 * Access JWT or service token sent by a script rather than a browser. Such
 * calls aren't the browser session that logged out, so the hold skips them.
 */
const TOKEN_HEADERS = [
  "authorization",
  "cf-access-token",
  "cf-access-client-id",
];

const hasExplicitToken = (headers: Headers): boolean =>
  TOKEN_HEADERS.some((name) => headers.has(name));

const under = (pathname: string, prefix: string): boolean =>
  pathname === prefix || pathname.startsWith(`${prefix}/`);

const NO_STORE = "no-store";

/** Whether the request carries the opt-out cookie. */
export const accessOptedOut = (headers: Headers): boolean =>
  (headers.get("cookie") ?? "")
    .split(";")
    .some((part) => part.trim().split("=", 1)[0] === ACCESS_OPT_OUT_COOKIE);

const cookie = (secure: boolean, value: string, maxAge: number): string =>
  [
    `${ACCESS_OPT_OUT_COOKIE}=${value}`,
    `Max-Age=${maxAge}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    ...(secure ? ["Secure"] : []),
  ].join("; ");

/** The Set-Cookie value logout sends. */
export const accessOptOutCookie = (secure: boolean): string =>
  cookie(secure, "1", ACCESS_OPT_OUT_SECONDS);

/** The Set-Cookie value that ends the opt-out. */
export const clearAccessOptOutCookie = (secure: boolean): string =>
  cookie(secure, "", 0);

/**
 * Whether a POST came from this site's own pages. Fetch Metadata answers when
 * the browser sends it; otherwise the Origin, then the Referer, must match
 * `origin`. A request with none of them is refused, so another site cannot
 * undo a logout.
 */
export const isSameOriginPost = (headers: Headers, origin: string): boolean => {
  const site = headers.get("sec-fetch-site");

  if (site !== null) {
    return site === "same-origin";
  }

  const source = headers.get("origin") ?? headers.get("referer");

  return (
    source !== null && URL.canParse(source) && new URL(source).origin === origin
  );
};

const signedOutPage = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Signed out</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
  body { display: grid; min-height: 100vh; margin: 0; place-items: center; padding: 16px; }
  main { max-width: 26rem; text-align: center; }
  h1 { font-size: 1.5rem; margin: 0 0 0.5rem; }
  p { line-height: 1.5; margin: 0 0 1.5rem; opacity: 0.8; }
  button { background: #1f6feb; border: 0; border-radius: 6px; color: #fff; cursor: pointer; font: inherit; font-weight: 600; padding: 0.7rem 1.4rem; }
  small { display: block; margin-top: 1.5rem; opacity: 0.7; }
  a { color: inherit; }
</style>
</head>
<body>
<main>
  <h1>You're signed out</h1>
  <p>You've logged out of the EmDash admin. You're still signed in to Cloudflare Access, so getting back in takes one click.</p>
  <form method="post" action="${ACCESS_SIGN_IN_PATH}">
    <button type="submit">Sign in with Access</button>
  </form>
  <small><a href="/cdn-cgi/access/logout">Sign out of Access too</a></small>
</main>
</body>
</html>
`;

const signedOut = (): Response =>
  new Response(signedOutPage, {
    headers: {
      "Cache-Control": NO_STORE,
      "Content-Type": "text/html; charset=utf-8",
    },
    status: 200,
  });

const signedOutApi = (): Response =>
  Response.json(
    { error: { code: "SIGNED_OUT", message: "Signed out of the admin" } },
    { headers: { "Cache-Control": NO_STORE }, status: 401 }
  );

const signIn = (request: Request, url: URL): Response => {
  if (request.method !== "POST") {
    return new Response("Method not allowed.", {
      headers: { Allow: "POST" },
      status: 405,
    });
  }

  if (!isSameOriginPost(request.headers, url.origin)) {
    return new Response("Sign in from the admin's signed-out page.", {
      status: 403,
    });
  }

  return new Response(null, {
    headers: {
      "Cache-Control": NO_STORE,
      Location: ADMIN_PATH,
      "Set-Cookie": clearAccessOptOutCookie(url.protocol === "https:"),
    },
    status: 303,
  });
};

// EmDash's response may have immutable headers; copy it before adding one.
const withOptOut = (url: URL, response: Response): Response => {
  if (response.status >= 400) {
    return response;
  }

  const withCookie = new Response(response.body, response);
  withCookie.headers.append(
    "Set-Cookie",
    accessOptOutCookie(url.protocol === "https:")
  );

  return withCookie;
};

/**
 * Handles one request: the sign-in route, logout, and admin requests while
 * the opt-out holds. Everything else goes to `next` untouched.
 */
export const handleAccessLogout = (
  request: Request,
  url: URL,
  next: () => Promise<Response>
): Promise<Response> => {
  const { pathname } = url;

  if (pathname === ACCESS_SIGN_IN_PATH) {
    return Promise.resolve(signIn(request, url));
  }

  if (pathname === LOGOUT_PATH && request.method === "POST") {
    return next().then((response) => withOptOut(url, response));
  }

  if (!accessOptedOut(request.headers)) {
    return next();
  }

  // The OAuth consent page signs the editor in through Access too, so it
  // shows the signed-out page like the admin does.
  if (under(pathname, ADMIN_PATH) || under(pathname, OAUTH_PATH)) {
    return Promise.resolve(signedOut());
  }

  // Only browser calls that came through Access: /media/* and /forms/submit
  // rewrite to public EmDash routes, and those must keep working for a
  // signed-out editor browsing the site.
  if (
    pathname.startsWith(API_PREFIX) &&
    request.headers.has(ACCESS_ASSERTION) &&
    !hasExplicitToken(request.headers)
  ) {
    return Promise.resolve(signedOutApi());
  }

  return next();
};
