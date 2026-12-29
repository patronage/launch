export interface CredentialOptions {
  /** Payload's `cookiePrefix`, when the config sets one. */
  cookiePrefix?: string;
  /** Request headers that the site's own auth strategies read. */
  headerNames?: readonly string[];
}

/**
 * Whether a request carries anything that could sign it in: Payload's session
 * cookie, an Authorization header, or a header one of the site's own auth
 * strategies reads. When it doesn't, the visitor is anonymous, and the page can
 * be served from the cache without starting Payload to ask.
 *
 * This proves nothing about who is calling. Run `payload.auth()` when it is
 * true. When it is wrongly false, an editor sees the public page.
 */
export const mayBeSignedIn = (
  headers: Headers,
  { cookiePrefix = "payload", headerNames = [] }: CredentialOptions = {}
): boolean =>
  headers.has("authorization") ||
  headerNames.some((name) => headers.has(name)) ||
  (headers.get("cookie") ?? "")
    .split(";")
    .some((cookie) => cookie.trim().startsWith(`${cookiePrefix}-token=`));
