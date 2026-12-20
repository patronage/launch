import { WORDPRESS_CACHE_TAG } from "./cache-tags.ts";

/** How long a cached read lives, in seconds, as `cacheLife` takes it. */
export interface WordPressCacheLife {
  /** After this, the next read is served the stored copy once while it refreshes. */
  revalidate: number;
  /** After this, the stored copy is dropped and the next read waits on WordPress. */
  expire: number;
}

const HOUR = 3600;
const DAY = 24 * HOUR;

/**
 * Every read refreshes in the background after an hour, a safety net for a
 * purge that never arrived.
 */
const REVALIDATE_SECONDS = HOUR;

/** A read that an edit expires through its tags is kept this long. */
const EDIT_EXPIRABLE_EXPIRE_SECONDS = 30 * DAY;

/** A read that no single edit expires is kept this long. */
const CATCH_ALL_EXPIRE_SECONDS = DAY;

/**
 * Next.js and vinext drop a cache tag longer than this (vinext 1.4 warns and
 * ignores it), so such a tag can't expire the read and mustn't lengthen it.
 */
const MAX_CACHE_TAG_LENGTH = 256;

const PATH_TAG = /^path:\/\S*$/u;
const LIST_OR_SKIPPED_KEY = /^(?:list|skipped):[\w-]+$/u;

/**
 * List keys WPGraphQL sends that Smart Cache (2.6) never purges: no edit
 * expires them, so on their own they don't earn the long life.
 */
const UNPURGED_LIST_KEYS = new Set(["list:user"]);

const BASE64 = /^[\d+/a-z]+={0,2}$/iu;
const GLOBAL_ID = /^[a-z_][\w-]*:\S+$/iu;

/**
 * A WPGraphQL global ID, such as cG9zdDox: base64 of "<type>:<id>". Smart
 * Cache's node keys are global IDs, and WordPress purges them when the post,
 * term, menu item or user behind them changes.
 */
const isGlobalId = (tag: string): boolean => {
  if (!BASE64.test(tag)) {
    return false;
  }

  try {
    return GLOBAL_ID.test(atob(tag));
  } catch {
    return false;
  }
};

/**
 * Whether an edit in WordPress expires a read tagged this way: a Smart Cache
 * node key, a `list:` or `skipped:` key, or a `path:` tag from pathTag(). The
 * catch-all WORDPRESS_CACHE_TAG, tags a site made up itself, `list:user`
 * (which Smart Cache never purges) and tags too long for the cache to keep
 * don't count.
 */
const isEditExpirable = (tag: string): boolean =>
  tag !== WORDPRESS_CACHE_TAG &&
  tag.length <= MAX_CACHE_TAG_LENGTH &&
  !UNPURGED_LIST_KEYS.has(tag) &&
  (PATH_TAG.test(tag) || LIST_OR_SKIPPED_KEY.test(tag) || isGlobalId(tag));

/**
 * The cache life for a WordPress read, from the tags it ends up with. A read
 * an edit can expire (it carries a Smart Cache node or list key, or a `path:`
 * tag) is kept for 30 days, so a page nobody opens for a while still answers
 * without waiting on WordPress. A read with only the catch-all tag, which no
 * single edit expires, is kept for one day. Both refresh after an hour.
 *
 * The long life relies on WPGraphQL Smart Cache sending X-GraphQL-Keys and on
 * WordPress purging those keys on publish. Call it after the response has
 * arrived, with the same tags passed to `cacheTag`.
 */
export const cacheLifeFor = (tags: readonly string[]): WordPressCacheLife => {
  for (const tag of tags) {
    if (isEditExpirable(tag)) {
      return {
        expire: EDIT_EXPIRABLE_EXPIRE_SECONDS,
        revalidate: REVALIDATE_SECONDS,
      };
    }
  }

  return { expire: CATCH_ALL_EXPIRE_SECONDS, revalidate: REVALIDATE_SECONDS };
};
