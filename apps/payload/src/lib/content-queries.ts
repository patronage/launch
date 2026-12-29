import type { Payload, RequestContext } from "payload";

import type { User } from "@/payload-types";

import { PAGE_QUERY } from "./page-query";
import { postPath } from "./posts";
import { redirectTarget } from "./redirects";
import { payloadAdapter } from "./sections";
import type { SitemapDocument } from "./seo";

// Every read the public pages make, through the Local API with the reader's
// own access. lib/content.ts decides whether a read is cached.

/** Who a read is for. A cached read is always for an anonymous visitor. */
export interface Reader {
  /** Collects a cached read's tags (`trackReads`). */
  context?: RequestContext;
  /** Read the newest drafts, for an editor's preview. */
  draft: boolean;
  payload: Payload;
  user: User | null;
}

const HOME_SLUG = "home";

const as = ({ context, user }: Reader) => ({
  ...(context && { context }),
  overrideAccess: false,
  user,
});

// Every match in one query, without the second one that counts pages.
const ALL = { limit: 0, pagination: false } as const;
const ONE = { limit: 1, pagination: false } as const;

export const findSiteSettings = (reader: Reader) =>
  reader.payload.findGlobal({ ...as(reader), slug: "site-settings" });

/**
 * The page at a path. Slugs are unique, so the last segment picks the document
 * (the home slug at /), and its nested-docs breadcrumbs must give back the
 * same path, so /home and /wrong-parent/child are not found.
 */
export const findPage = async (reader: Reader, path: string) => {
  const slug = path.split("/").findLast(Boolean) ?? HOME_SLUG;

  const {
    docs: [page],
  } = await reader.payload.find({
    ...PAGE_QUERY,
    ...ONE,
    ...as(reader),
    collection: "pages",
    draft: reader.draft,
    where: { slug: { equals: slug } },
  });

  return page && payloadAdapter.pagePath(page) === path ? page : null;
};

/** A post by slug: its newest draft in preview, else the published one. */
export const findPost = async (reader: Reader, slug: string) => {
  const {
    docs: [post],
  } = await reader.payload.find({
    ...ONE,
    ...as(reader),
    collection: "posts",
    depth: 1,
    draft: reader.draft,
    where: { slug: { equals: slug } },
  });

  return post ?? null;
};

/** The news listing: featured posts first, then newest first. */
export const findNews = async (reader: Reader) => {
  const { docs } = await reader.payload.find({
    ...as(reader),
    collection: "posts",
    depth: 1,
    limit: 24,
    pagination: false,
    select: {
      excerpt: true,
      hero: true,
      publishedAt: true,
      slug: true,
      title: true,
    },
    sort: ["-featured", "-publishedAt"],
  });

  return docs;
};

export interface ListedDocument extends SitemapDocument {
  path: string;
  title: string;
}

interface DocumentRow extends SitemapDocument {
  title: string;
}

/** Leaves out a document that has no address yet. */
const listed = ({ path, ...row }: DocumentRow): ListedDocument[] =>
  path ? [{ ...row, path }] : [];

const LISTED_FIELDS = {
  meta: { noindex: true },
  slug: true,
  title: true,
  updatedAt: true,
} as const;

/**
 * The address of every page and post the reader can open. The sitemap lists
 * it, and a visitor's request for an address that isn't on it is not found
 * without a query of its own.
 */
export const findSiteMap = async (reader: Reader) => {
  const [pages, posts] = await Promise.all([
    reader.payload.find({
      ...ALL,
      ...as(reader),
      collection: "pages",
      depth: 0,
      select: { ...LISTED_FIELDS, breadcrumbs: true },
      sort: "title",
    }),
    reader.payload.find({
      ...ALL,
      ...as(reader),
      collection: "posts",
      depth: 0,
      select: LISTED_FIELDS,
    }),
  ]);

  return {
    pages: pages.docs.flatMap((page) =>
      listed({
        meta: page.meta,
        path: payloadAdapter.pagePath(page),
        title: page.title,
        updatedAt: page.updatedAt,
      })
    ),
    posts: posts.docs.flatMap((post) =>
      listed({
        meta: post.meta,
        path: postPath(post),
        title: post.title,
        updatedAt: post.updatedAt,
      })
    ),
  };
};

/** Every redirect that leads somewhere the reader can open. */
export const findRedirects = async (reader: Reader) => {
  const { docs } = await reader.payload.find({
    ...ALL,
    ...as(reader),
    collection: "redirects",
    depth: 1,
    populate: {
      pages: { breadcrumbs: true, slug: true },
      posts: { slug: true },
    },
    sort: "from",
  });

  return docs.flatMap((redirect) => {
    const target = redirectTarget(redirect, payloadAdapter.pagePath);

    return target
      ? [{ from: redirect.from, permanent: redirect.type === "308", target }]
      : [];
  });
};
