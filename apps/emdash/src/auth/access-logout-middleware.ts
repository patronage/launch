import { defineMiddleware } from "astro:middleware";

import { handleAccessLogout } from "./access-logout";

// EmDash's outer middleware (astro.config.mjs), which runs before EmDash's own
// auth. See access-logout.ts.
export const onRequest = defineMiddleware((context, next) =>
  handleAccessLogout(context.request, context.url, () => next())
);
