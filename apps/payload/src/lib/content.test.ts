import { beforeEach, describe, expect, it, vi } from "vitest";

import type { User } from "@/payload-types";

import { getNews, getPage, getPost, getSiteSettings } from "./content";

interface FindArgs {
  collection: string;
  draft?: boolean;
  overrideAccess?: boolean;
  user: User | null;
  where?: { slug: { equals: string } };
}

const local = vi.hoisted(() => ({
  editor: vi.fn<() => { draft: boolean; user: { id: number } } | null>(),
  find: vi.fn<(args: FindArgs) => Promise<{ docs: { slug: string }[] }>>(),
  findGlobal: vi.fn<(args: FindArgs) => Promise<{ siteName: string }>>(),
}));

const cacheCalls = vi.hoisted(() => ({
  cacheLife: vi.fn<(life: { expire: number; revalidate: number }) => void>(),
  cacheTag: vi.fn<(...tags: string[]) => void>(),
}));

// oxlint-disable-next-line anti-slop/no-module-mocking, vitest/prefer-import-in-mock -- a partial stand-in; the data cache exists only inside a vinext request.
vi.mock("next/cache", () => cacheCalls);

// oxlint-disable-next-line anti-slop/no-module-mocking, vitest/prefer-import-in-mock -- the config needs the Worker's bindings.
vi.mock("./payload-config", () => ({ getPayloadConfig: () => ({}) }));

// oxlint-disable-next-line anti-slop/no-module-mocking, vitest/prefer-import-in-mock -- a partial stand-in for the Local API.
vi.mock("payload", () => ({ getPayload: () => Promise.resolve(local) }));

// oxlint-disable-next-line anti-slop/no-module-mocking, vitest/prefer-import-in-mock -- who is signed in depends on the request.
vi.mock("./payload", () => ({
  getEditor: () => {
    const editor = local.editor();

    return Promise.resolve(editor && { ...editor, payload: local });
  },
}));

/** What the database holds, by collection. */
const storedIn = (collection: string) =>
  collection === "pages"
    ? [{ breadcrumbs: [{ url: "/about" }], slug: "about" }]
    : [{ slug: "launch" }];

const collectionsRead = () =>
  local.find.mock.calls.map(([{ collection, where }]) =>
    where ? `${collection}:${where.slug.equals}` : collection
  );

describe("content", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    local.editor.mockReturnValue(null);
    local.findGlobal.mockResolvedValue({ siteName: "Launch" });
    local.find.mockImplementation(({ collection, where }) =>
      Promise.resolve({
        docs: storedIn(collection).filter(
          ({ slug }) => !where || slug === where.slug.equals
        ),
      })
    );
  });

  it("reads as an anonymous visitor, and stores the read for a visitor", async () => {
    await getSiteSettings();
    await getNews();

    expect(local.findGlobal.mock.calls[0]?.[0]).toMatchObject({
      overrideAccess: false,
      user: null,
    });
    expect(local.find.mock.calls[0]?.[0]).toMatchObject({
      overrideAccess: false,
      user: null,
    });
    expect(cacheCalls.cacheTag).toHaveBeenCalledWith("payload");
    expect(cacheCalls.cacheLife).toHaveBeenCalledTimes(2);
  });

  it("queries a page or post at a public address", async () => {
    await expect(getPage("/about")).resolves.toMatchObject({ slug: "about" });
    await expect(getPost("launch")).resolves.toMatchObject({ slug: "launch" });

    expect(collectionsRead()).toStrictEqual([
      "pages",
      "posts",
      "pages:about",
      "pages",
      "posts",
      "posts:launch",
    ]);
  });

  it("makes no query of its own for a made-up address", async () => {
    await expect(getPage("/wrong/about")).resolves.toBeNull();
    await expect(getPost("made-up")).resolves.toBeNull();

    // Only the list of public addresses, which every visitor shares.
    expect(collectionsRead()).toStrictEqual([
      "pages",
      "posts",
      "pages",
      "posts",
    ]);
  });

  it("reads as the editor, drafts included, and stores nothing", async () => {
    const user = { id: 1 };

    local.editor.mockReturnValue({ draft: true, user });

    await getSiteSettings();
    await getNews();
    await getPost("launch");
    await getPage("/about");

    expect(collectionsRead()).toStrictEqual([
      "posts",
      "posts:launch",
      "pages:about",
    ]);

    for (const [args] of local.find.mock.calls) {
      expect(args).toMatchObject({ overrideAccess: false, user });
    }

    expect(local.find.mock.calls.at(-1)?.[0]).toMatchObject({ draft: true });
    expect(cacheCalls.cacheTag).not.toHaveBeenCalled();
  });

  it("does not store a read that fails", async () => {
    local.findGlobal.mockRejectedValue(new Error("connection lost"));

    await expect(getSiteSettings()).rejects.toMatchObject({
      message: "connection lost",
    });
    expect(cacheCalls.cacheLife).not.toHaveBeenCalled();
  });
});
