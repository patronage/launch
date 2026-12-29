import {
  PAYLOAD_CACHE_LIFE,
  trackReads,
} from "@patronage/launch-payload-cache";
import { cacheLife, cacheTag } from "next/cache";
import { getPayload } from "payload";
import { cache } from "react";

import {
  findNews,
  findPage,
  findPost,
  findRedirects,
  findSiteMap,
  findSiteSettings,
} from "./content-queries";
import type { Reader } from "./content-queries";
import { getEditor } from "./payload";
import { getPayloadConfig } from "./payload-config";
import { postPath } from "./posts";

// What the public pages show. A visitor's reads come from the shared data
// cache (KV), so a cached page opens no database connection. A signed-in
// editor's reads, drafts included, always go to the database.
//
// "use cache: remote" keeps an entry where every isolate of a build reads it,
// and vinext puts the build ID in its key, so each build starts empty. A read
// that throws is never stored. Payload clears an entry's tags when an editor
// publishes, unpublishes or deletes something it shows (payloadCache in
// payload.config.ts).

/** Runs a cached read, always as an anonymous visitor, and tags what it touched. */
const asVisitor = async <Result>(
  query: (reader: Reader) => Promise<Result>
): Promise<Result> => {
  const { context, tags } = trackReads();
  const payload = await getPayload({ config: getPayloadConfig() });
  const result = await query({ context, draft: false, payload, user: null });

  cacheTag(...tags());
  cacheLife(PAYLOAD_CACHE_LIFE);

  return result;
};

const publicSiteSettings = async () => {
  "use cache: remote";

  return await asVisitor(findSiteSettings);
};

const publicPage = async (path: string) => {
  "use cache: remote";

  return await asVisitor((reader) => findPage(reader, path));
};

const publicPost = async (slug: string) => {
  "use cache: remote";

  return await asVisitor((reader) => findPost(reader, slug));
};

const publicNews = async () => {
  "use cache: remote";

  return await asVisitor(findNews);
};

/** Every public address. Read as a visitor, also for a signed-in editor. */
export const publicSiteMap = async () => {
  "use cache: remote";

  return await asVisitor(findSiteMap);
};

/** Every redirect. Read as a visitor, so nobody is sent to a draft. */
export const publicRedirects = async () => {
  "use cache: remote";

  return await asVisitor(findRedirects);
};

// React's cache() shares one read between a page and its generateMetadata.

export const getSiteSettings = cache(async () => {
  const editor = await getEditor();

  return editor ? findSiteSettings(editor) : publicSiteSettings();
});

/**
 * The page at a path, or null. A visitor's path is looked up among the public
 * addresses first, so a made-up one costs no query and stores nothing.
 */
export const getPage = cache(async (path: string) => {
  const editor = await getEditor();

  if (editor) {
    return findPage(editor, path);
  }

  const { pages } = await publicSiteMap();

  return pages.some((page) => page.path === path) ? publicPage(path) : null;
});

/** The post with a slug, or null. */
export const getPost = cache(async (slug: string) => {
  const editor = await getEditor();

  if (editor) {
    return findPost(editor, slug);
  }

  const { posts } = await publicSiteMap();
  const path = postPath({ slug });

  return posts.some((post) => post.path === path) ? publicPost(slug) : null;
});

export const getNews = cache(async () => {
  const editor = await getEditor();

  return editor ? findNews(editor) : publicNews();
});

/** The pages this reader can open, by title. */
export const getPageList = cache(async () => {
  const editor = await getEditor();
  const { pages } = await (editor ? findSiteMap(editor) : publicSiteMap());

  return pages;
});
