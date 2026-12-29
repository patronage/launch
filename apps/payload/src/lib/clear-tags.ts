import { revalidateTag } from "next/cache";

/**
 * Expires every cached read with one of these tags now, instead of serving it
 * stale once more. vinext finishes the clears before the request ends. When
 * the Payload CLI runs in Node, `next/cache` is a stand-in that clears the
 * local cache (scripts/next-cache-node.mjs).
 */
export const clearTags = async (tags: string[]): Promise<void> => {
  await Promise.all(tags.map((tag) => revalidateTag(tag, { expire: 0 })));
};
