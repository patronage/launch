import { sourcePath, serveImage } from "@patronage/launch-images";
import { env } from "cloudflare:workers";

import { wordpressEnv } from "@/lib/wordpress/env";
import { wordpressFetch } from "@/lib/wordpress/fetch";
import { UPLOADS_PATH } from "@/lib/wordpress/sections";

interface Context {
  params: Promise<{ path: string[] }>;
}

/**
 * WordPress uploads, resized by the Cloudflare Images binding. Only paths
 * under wp-content/uploads are fetched, so this is not an open proxy.
 */
export const GET = async (request: Request, { params }: Context) => {
  const { path: segments } = await params;
  const path = sourcePath(segments);

  // A function, so each resize attempt fetches the original again (it is
  // cached at the CMS's edge) instead of holding it in memory.
  const original = path
    ? () => wordpressFetch(`${wordpressEnv().origin}${UPLOADS_PATH}${path}`)
    : null;

  return serveImage(request, original, env.IMAGES, {
    onFailure: (format, error) => {
      console.warn("image resize failed", { error: String(error), format });
    },
  });
};
