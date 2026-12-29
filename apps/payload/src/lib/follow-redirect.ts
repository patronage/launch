import { permanentRedirect, redirect } from "next/navigation";

import { publicRedirects } from "./content";
import { fromCandidates, isSelfRedirect } from "./redirects";
import { siteOrigin } from "./seo";

/**
 * Sends the visitor on if an editor has redirected this path, and returns if
 * not. Routes call it just before notFound(), so a published page always wins
 * and normal page views cost no extra read. Redirects are read as an anonymous
 * visitor, even for a signed-in editor, so nobody is sent to a draft.
 */
export const followRedirect = async (path: string): Promise<void> => {
  const candidates = fromCandidates(path);
  const redirects = await publicRedirects();
  const match = redirects.find(({ from }) => candidates.includes(from));

  if (!match || isSelfRedirect(match.target, path, await siteOrigin())) {
    return;
  }

  if (match.permanent) {
    permanentRedirect(match.target);
  }

  redirect(match.target);
};
