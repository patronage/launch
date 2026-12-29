import {
  ACCESS_ASSERTION_HEADER,
  FORWARDED_JWT_HEADER,
} from "@patronage/access";
import { mayBeSignedIn } from "@patronage/launch-payload-cache";
import { draftMode, headers as getHeaders } from "next/headers";
import { getPayload } from "payload";
import { cache } from "react";

import { getPayloadConfig } from "./payload-config";

// Front-end reads go through the Local API as the requesting user (or anonymous).
// Payload 4 already defaults the Local API to `overrideAccess: false`; the
// front end still passes it with the user on every call, so access control
// does not depend on that default. `draft` is true when a logged-in editor
// opened the page from the admin's preview (app/(frontend)/next/preview).
//
// React's cache() keeps one result per request, so the layout, the page and
// their generateMetadata share one auth check instead of each running it.
export const getFrontendPayload = cache(async () => {
  const payload = await getPayload({ config: getPayloadConfig() });
  const { user } = await payload.auth({ headers: await getHeaders() });
  const { isEnabled } = await draftMode();
  const draft = Boolean(user) && isEnabled;

  return { draft, payload, user };
});

/**
 * The signed-in editor behind this request, or null for a visitor. A request
 * without any credential is a visitor's, so Payload never starts for it: its
 * page comes from the cache (lib/content.ts). The Access strategies
 * (lib/access-strategies.ts) read the two headers.
 */
export const getEditor = cache(async () => {
  const credential = mayBeSignedIn(await getHeaders(), {
    headerNames: [ACCESS_ASSERTION_HEADER, FORWARDED_JWT_HEADER],
  });

  if (!credential) {
    return null;
  }

  const { draft, payload, user } = await getFrontendPayload();

  return user ? { draft, payload, user } : null;
});
