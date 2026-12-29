import type { MetadataRoute } from "next";

import { publicSiteMap } from "@/lib/content";
import { NEWS_PATH } from "@/lib/posts";
import { siteOrigin, sitemapEntries } from "@/lib/seo";

export const dynamic = "force-dynamic";

const sitemap = async (): Promise<MetadataRoute.Sitemap> => {
  const origin = await siteOrigin();
  const { pages, posts } = await publicSiteMap();

  return [
    { url: new URL(NEWS_PATH, origin).href },
    ...sitemapEntries(origin, [...pages, ...posts]),
  ];
};

export default sitemap;
