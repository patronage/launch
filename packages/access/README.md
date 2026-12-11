# @patronage/access

Cloudflare Access helpers for Workers and Node. See `docs/spikes/05-access-lockdown.md` for the pattern they implement.

| Export | Use |
| --- | --- |
| `verifyAccessJwt`, `verifyAccessRequest` | Verify an Access JWT (RS256, exact issuer, audience, `exp`/`nbf`/`iat` with 60s leeway). Returns a `user` identity (email, plus the Access subject `sub` and `type: "app"`, both required) or a `service` identity (service token `common_name`, with `type: "app"`, never with an email or a non-empty `sub`). The team domain must be `https://<team>.cloudflareaccess.com`; a loopback origin such as `http://127.0.0.1:<port>` is also accepted, for a local Access stand-in in tests. |
| `accessFetch`, `accessRequestHeaders` | Call an origin behind Access with a service token, optionally forwarding a user's JWT as `X-Access-User-Jwt` with a gateway proof. Redirects are not followed, and `isAccessRejection` spots an Access login redirect. |
| `computeGatewayProof`, `verifyGatewayProof` | HMAC proof binding a forwarded JWT to the gateway; same format as the WordPress plugin. |
| `@patronage/access/payload` → `accessAuthStrategy` | Payload custom auth strategy mapping the Access login's email to a user. No Payload dependency. |
| `@patronage/access/cloudflare` → `provisionLockdown` | Create or update an Access application, its policies and service tokens through the Cloudflare API, by name. |

## Provision Access

From a Launch checkout:

```bash
CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... \
  pnpm --filter @patronage/access access:provision \
  --name "Demo WordPress" --destination cms.example.org \
  --allow-email-domain example.org --service-token "demo web worker" --dry-run
```

Repeat `--destination host/path` to protect only some paths (Payload: `/admin` and `/api`). That is one application with two destinations, not a second Bypass application.

`--public-path /exact/path` (repeatable) adds a public path override on every destination: `destinations[].overrides = [{behavior: "public", path_pattern}]`. A matching request skips Access. Omit the flag and the body stays `{type: "public", uri}` with no `overrides` key, so nothing is opened until a run passes the paths. Each pattern must start with `/`, contain at most one `*` per segment, and is matched exactly. A trailing slash does not cover the path without it, so list both when both must answer; a pattern that ends in `/` is rejected unless that exact path is listed too. `--headless-wordpress` sets the only paths a headless WordPress host should publish, `HEADLESS_WORDPRESS_PUBLIC_PATHS`: `/wp-json/patronage-fleet/v1/health` and `/wp-json/patronage-fleet/v1/health/`. Do not pass `--public-path` with it, and do not use either flag for `wp-cron.php` or Site Health. A later run has to pass the same paths again. The API token needs Access: Apps and Policies Edit and Access: Service Tokens Edit. The script prints the team domain, the AUD and, for a newly created service token, its secret, which Cloudflare shows only once.

The script is not in the npm package. Another project calls `provisionLockdown` from `@patronage/access/cloudflare` in its own script, and passes `publicPaths` (or `HEADLESS_WORDPRESS_PUBLIC_PATHS`) on the spec.
