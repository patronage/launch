import { serveImage, sourcePath } from "@patronage/launch-images";
import { REST_GET } from "@payloadcms/next/routes";
import { env } from "cloudflare:workers";

import { payloadRoute } from "@/lib/payload-config";

interface Context {
  params: Promise<{ path: string[] }>;
}

const payloadRest = payloadRoute(REST_GET);

/**
 * Media resized by the Cloudflare Images binding. The original comes from
 * Payload's own file endpoint, called in-process and without the visitor's
 * cookies, so R2 keys (Payload 4 prefixes each file) and media access rules
 * stay Payload's business.
 */
export const GET = async (request: Request, { params }: Context) => {
  const { path: segments } = await params;
  const path = sourcePath(segments);

  // A function, so each resize attempt reads a fresh copy of the original.
  const original = path
    ? () =>
        payloadRest(
          new Request(new URL(`/api/media/file/${path}`, request.url)),
          { params: Promise.resolve({ slug: ["media", "file", ...segments] }) }
        )
    : null;

  return serveImage(request, original, env.IMAGES, {
    onFailure: (format, error) => {
      console.warn("image resize failed", { error: String(error), format });
    },
  });
};
