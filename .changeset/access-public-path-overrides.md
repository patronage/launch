---
"@patronage/access": minor
---

Access applications can list public path overrides. `provisionLockdown` sends `destinations[].overrides` only when `publicPaths` is set, and `HEADLESS_WORDPRESS_PUBLIC_PATHS` is the fleet health route plus its trailing-slash twin. A pattern must start with `/`, have at most one `*` per segment, and a trailing slash has to be listed beside the path without it.
