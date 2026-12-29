import type { RequestContext } from "payload";

/** Every cached Payload read carries this tag, so clearing it clears them all. */
export const PAYLOAD_CACHE_TAG = "payload";

/** The tag of a read that touched this collection or global. */
export const tagFor = (kind: "collection" | "global", slug: string): string =>
  `${PAYLOAD_CACHE_TAG}:${kind}:${slug}`;

const HOUR = 3600;

/**
 * How long a cached read lives, in seconds, as `cacheLife` takes it. A publish
 * clears it at once. The hourly refresh is a safety net for a change no hook
 * saw, such as a script that writes to the database from outside the Worker.
 */
export const PAYLOAD_CACHE_LIFE = {
  expire: 30 * 24 * HOUR,
  revalidate: HOUR,
} as const;

const CONTEXT_KEY = "launchPayloadCacheReads";

export interface TrackedReads {
  /** Pass this as `context` to each Local API call the cached read makes. */
  context: RequestContext;
  /** The tags for what those calls touched. Call it after they finish. */
  tags: () => string[];
}

/**
 * Collects the tags of a cached read. Payload runs a collection's hooks for
 * each document it populates as well as for the query itself, so a page's tags
 * cover its images, its linked pages and its forms, also when a linked page is
 * not published yet. Needs the `payloadCache` plugin in the Payload config.
 */
export const trackReads = (): TrackedReads => {
  const tags = new Set([PAYLOAD_CACHE_TAG]);

  return {
    context: { [CONTEXT_KEY]: tags },
    tags: () => [...tags],
  };
};

/** Adds a tag to the tracked read this operation belongs to, if there is one. */
export const recordRead = (context: RequestContext, tag: string): void => {
  const tags = context[CONTEXT_KEY];

  if (tags instanceof Set) {
    tags.add(tag);
  }
};
