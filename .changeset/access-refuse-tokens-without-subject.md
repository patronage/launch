---
"@patronage/access": patch
---

Refuses Access tokens without a subject. `verifyAccessJwt` now requires a user token's `sub` in Access's subject format and `type: "app"`, requires `iat` no later than the 60 second leeway, refuses a token that carries both `email` and `common_name` and a service token whose `sub` isn't empty or whose `type` isn't `app`, gives up on the team's signing keys after 5 seconds, and returns `not_configured` unless the team domain is an https `*.cloudflareaccess.com` origin (or a loopback origin, for a local Access stand-in). A verified user identity no longer has an empty `subject`.
