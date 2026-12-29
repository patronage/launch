# @patronage/access

## 0.3.2

### Patch Changes

- 94f21d4: Updated dependencies to their latest minor and patch releases.

## 0.3.1

### Patch Changes

- Updated dependencies to their latest minor and patch releases.
- 9e987f2: Refuses Access tokens without a subject. `verifyAccessJwt` now requires a user token's `sub` in Access's subject format and `type: "app"`, requires `iat` no later than the 60 second leeway, refuses a token that carries both `email` and `common_name` and a service token whose `sub` isn't empty or whose `type` isn't `app`, gives up on the team's signing keys after 5 seconds, and returns `not_configured` unless the team domain is an https `*.cloudflareaccess.com` origin (or a loopback origin, for a local Access stand-in). A verified user identity no longer has an empty `subject`.

## 0.3.0

### Minor Changes

- 527b261: Adds `verifyForwardedUser` and `hasForwardedJwt`, for a CMS that trusts the Access JWT a gateway forwards in `X-Access-User-Jwt`: the gateway proof must verify before the JWT is checked, and a service token's identity is refused.

## 0.2.1

### Patch Changes

- fe5c197: Updated dependencies to their latest minor and patch releases.

## 0.2.0

### Minor Changes

- Cloudflare list endpoints are read page by page. `CloudflareClient` has a new `list` method, and `ensurePolicy` and `ensureApplication` use it, so a policy or application past the first page is updated instead of created again. Paging follows `total_pages`, else `total_count`, else a full page (`LIST_PAGE_SIZE`). A custom `CloudflareClient` must now implement `list`.
- `isAccessRejection` treats an origin's own JSON 401 or 403 as the origin's answer, not an Access refusal.
- `provisionLockdown` takes `onServiceToken`, called as soon as each service token exists, so a one-time secret survives a later failing step. It refuses a spec that admits nobody before creating anything, and `ServiceTokenResult` reports `expiresAt` where Cloudflare gives it.

## 0.1.0

### Minor Changes

- First npm release (2026-11-03): verify Access JWTs, call Access-protected origins with a service token, bind forwarded JWTs with a gateway proof, an Access auth strategy for Payload (`@patronage/access/payload`), and Access provisioning through the Cloudflare API (`@patronage/access/cloudflare`).
