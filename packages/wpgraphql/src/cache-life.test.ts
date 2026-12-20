import { describe, expect, it } from "vitest";

import { cacheLifeFor } from "./cache-life.ts";
import { pathTag, smartCacheTags, WORDPRESS_CACHE_TAG } from "./cache-tags.ts";

const DAY = 86_400;
const THIRTY_DAYS = 30 * DAY;

describe(cacheLifeFor, () => {
  it("keeps a read with Smart Cache node keys for 30 days", () => {
    const tags = [
      WORDPRESS_CACHE_TAG,
      ...smartCacheTags("graphql:Query operation:Page cG9zdDoxMg=="),
    ];

    expect(cacheLifeFor(tags)).toStrictEqual({
      expire: THIRTY_DAYS,
      revalidate: 3600,
    });
  });

  it("keeps a read with only list or skipped keys for 30 days", () => {
    expect(cacheLifeFor([WORDPRESS_CACHE_TAG, "list:post"]).expire).toBe(
      THIRTY_DAYS
    );
    expect(cacheLifeFor([WORDPRESS_CACHE_TAG, "skipped:post"]).expire).toBe(
      THIRTY_DAYS
    );
  });

  it("keeps a read with only a path tag for 30 days", () => {
    expect(
      cacheLifeFor([WORDPRESS_CACHE_TAG, pathTag("/not-yet-published/")])
    ).toStrictEqual({ expire: THIRTY_DAYS, revalidate: 3600 });
  });

  it("keeps a read with only the catch-all tag for one day", () => {
    expect(cacheLifeFor([WORDPRESS_CACHE_TAG])).toStrictEqual({
      expire: DAY,
      revalidate: 3600,
    });
    expect(cacheLifeFor([]).expire).toBe(DAY);
  });

  it("doesn't count a tag no edit purges", () => {
    expect(
      cacheLifeFor([WORDPRESS_CACHE_TAG, "site-settings", "bm90IGFuIGlk"])
        .expire
    ).toBe(DAY);
  });

  it("doesn't count list:user, which Smart Cache never purges", () => {
    expect(cacheLifeFor([WORDPRESS_CACHE_TAG, "list:user"]).expire).toBe(DAY);
  });

  it("doesn't count malformed path, list or skipped tags", () => {
    expect(
      cacheLifeFor([WORDPRESS_CACHE_TAG, "path:about", "list:", "skipped:"])
        .expire
    ).toBe(DAY);
  });

  it("doesn't count a path tag too long for the cache to keep", () => {
    const longPath = `/${"%E3%81%82".repeat(20)}/${"%E3%81%84".repeat(20)}/`;
    const tag = pathTag(longPath);

    expect(tag.length).toBeGreaterThan(256);
    expect(cacheLifeFor([WORDPRESS_CACHE_TAG, tag]).expire).toBe(DAY);
    expect(cacheLifeFor([WORDPRESS_CACHE_TAG, tag, "cG9zdDox"]).expire).toBe(
      THIRTY_DAYS
    );
  });
});
