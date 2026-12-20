import { describe, expect, it, vi } from "vitest";

import type { ImagesBinding } from ".";
import {
  cropSrc,
  formatGravity,
  imageDensitySrcset,
  imagePath,
  imageCacheKey,
  imageSrcset,
  imageTransform,
  negotiateFormat,
  negotiateFormats,
  rewriteMediaUrls,
  serveImage,
  signedCropSrc,
  sniffImageType,
  sourcePath,
} from ".";

describe(imagePath, () => {
  const prefix = "https://cms.example.com/wp-content/uploads/";

  it("routes images below the prefix through the image route", () => {
    expect(imagePath(`${prefix}2026/10/beds.jpg`, prefix)).toBe(
      "/media/2026/10/beds.jpg"
    );
  });

  it("leaves other URLs alone", () => {
    expect(imagePath("https://elsewhere.example/a.jpg", prefix)).toBe(
      "https://elsewhere.example/a.jpg"
    );
    expect(imagePath(prefix, prefix)).toBe(prefix);
  });
});

describe(imageSrcset, () => {
  it("offers each route width up to the original's", () => {
    expect(imageSrcset("/media/beds.jpg", 1000)).toBe(
      "/media/beds.jpg?w=480 480w, /media/beds.jpg?w=768 768w, /media/beds.jpg?w=1024 1000w"
    );
  });

  it("stops at an original that matches a route width", () => {
    expect(imageSrcset("/media/beds.jpg", 480)).toBe(
      "/media/beds.jpg?w=480 480w"
    );
  });

  it("offers every width when the original's is unknown or wider", () => {
    const all =
      "/media/a.png?w=480 480w, /media/a.png?w=768 768w, /media/a.png?w=1024 1024w, /media/a.png?w=1280 1280w, /media/a.png?w=1600 1600w";

    expect(imageSrcset("/media/a.png")).toBe(all);
    expect(imageSrcset("/media/a.png", 4000)).toBe(all);
  });

  it("has none for files the route doesn't resize", () => {
    expect(imageSrcset("/media/logo.svg", 300)).toBeUndefined();
    expect(imageSrcset("https://elsewhere.example/a.jpg", 300)).toBeUndefined();
    expect(imageSrcset("/api/media/file/a.jpg", 300)).toBeUndefined();
  });
});

describe(imageDensitySrcset, () => {
  it("offers 1x, 1.5x and 2x from the narrowest covering widths", () => {
    expect(imageDensitySrcset("/media/photo.jpg", 400)).toBe(
      "/media/photo.jpg?w=480 1x, /media/photo.jpg?w=768 1.5x, /media/photo.jpg?w=1024 2x"
    );
  });

  it("drops a width already offered", () => {
    expect(imageDensitySrcset("/media/photo.jpg", 300)).toBe(
      "/media/photo.jpg?w=480 1x, /media/photo.jpg?w=768 2x"
    );
  });

  it("stops at the widest route width", () => {
    expect(imageDensitySrcset("/media/photo.jpg", 900)).toBe(
      "/media/photo.jpg?w=1024 1x, /media/photo.jpg?w=1600 1.5x"
    );
    expect(imageDensitySrcset("/media/photo.jpg", 1500)).toBe(
      "/media/photo.jpg?w=1600 1x"
    );
  });

  it("never offers more than the original fills", () => {
    expect(imageDensitySrcset("/media/photo.jpg", 400, 700)).toBe(
      "/media/photo.jpg?w=480 1x, /media/photo.jpg?w=768 1.5x"
    );
  });

  it("works on cropped and signed URLs", () => {
    const src = "/media/photo.jpg?ar=3:2&g=0.5x0.3&sig=abc";

    expect(imageDensitySrcset(src, 400, 4000, 3000)).toBe(
      `${src}&w=480 1x, ${src}&w=768 1.5x, ${src}&w=1024 2x`
    );
    // A 1000x600 original fills a 3:2 crop up to 900 wide.
    expect(imageDensitySrcset(src, 400, 1000, 600)).toBe(
      `${src}&w=480 1x, ${src}&w=768 1.5x`
    );
  });

  it("has none for files the route doesn't resize", () => {
    expect(imageDensitySrcset("/media/logo.svg", 200)).toBeUndefined();
    expect(
      imageDensitySrcset("https://elsewhere.example/a.jpg", 200)
    ).toBeUndefined();
    expect(imageDensitySrcset("/media/a.jpg", 0)).toBeUndefined();
  });
});

describe(cropSrc, () => {
  it("adds the ratio and a canonical gravity", () => {
    expect(
      cropSrc("/media/beds.jpg", {
        gravity: { x: 0.504, y: 0.3 },
        ratio: "3:2",
      })
    ).toBe("/media/beds.jpg?ar=3%3A2&g=0.5x0.3");
    expect(cropSrc("/media/beds.jpg?v=2", { ratio: "1:1" })).toBe(
      "/media/beds.jpg?v=2&ar=1%3A1"
    );
  });
});

describe(formatGravity, () => {
  it("clamps and rounds coordinates", () => {
    expect(formatGravity({ x: -1, y: 1.4 })).toBe("0x1");
    expect(formatGravity({ x: 0.125, y: 0.999 })).toBe("0.13x1");
    expect(formatGravity("face")).toBe("face");
  });
});

describe("imageSrcset for crops", () => {
  it("offers only widths the crop fills without enlarging", () => {
    const src = cropSrc("/media/beds.jpg", { ratio: "3:2" });

    // 2000 x 800 fits a 3:2 crop 1200 wide.
    expect(imageSrcset(src, 2000, 800)).toBe(
      `${src}&w=480 480w, ${src}&w=768 768w, ${src}&w=1024 1024w`
    );
  });

  it("offers the narrowest width for a small original", () => {
    const src = cropSrc("/media/a.jpg", { ratio: "1:1" });

    expect(imageSrcset(src, 300, 300)).toBe(`${src}&w=480 480w`);
  });

  it("offers every width when the original's size is unknown", () => {
    const src = cropSrc("/media/a.jpg", { ratio: "1:1" });

    expect(imageSrcset(src)?.split(", ")).toHaveLength(5);
  });
});

const at = (query: string) =>
  new Request(`https://site.example/media/2026/10/a.jpg${query}`);

describe(imageTransform, () => {
  it("resizes without a crop", async () => {
    await expect(imageTransform(at("?w=768"))).resolves.toStrictEqual({
      fit: "scale-down",
      width: 768,
    });
  });

  it("crops to a ratio around a point, centered in the crop", async () => {
    await expect(
      imageTransform(at("?w=768&ar=3:2&g=0.25x0.7"))
    ).resolves.toStrictEqual({
      fit: "cover",
      gravity: { mode: "box-center", x: 0.25, y: 0.7 },
      height: 512,
      width: 768,
    });
  });

  it("crops from the center or by saliency", async () => {
    await expect(imageTransform(at("?w=480&ar=16:9"))).resolves.toStrictEqual({
      fit: "cover",
      height: 270,
      width: 480,
    });
    await expect(
      imageTransform(at("?w=480&ar=1:1&g=auto"))
    ).resolves.toMatchObject({ gravity: "auto" });
  });

  it.each([
    ["a gravity without a ratio", "?g=0.5x0.5"],
    ["a ratio outside the set", "?ar=7:3"],
    ["a malformed ratio", "?ar=3x2"],
    ["a non-canonical point", "?ar=1:1&g=0.50x0.5"],
    ["a point outside the image", "?ar=1:1&g=1.2x0.5"],
    ["an unknown gravity", "?ar=1:1&g=entropy"],
    ["a width outside the set", "?w=500&ar=1:1"],
  ])("refuses %s", async (_name, query) => {
    await expect(imageTransform(at(query))).resolves.toBeNull();
  });

  it("takes another set of ratios", async () => {
    await expect(
      imageTransform(at("?ar=7:3"), { ratios: ["7:3"] })
    ).resolves.toMatchObject({ height: 686, width: 1600 });
  });

  describe("with a signing key", () => {
    const key = "test-signing-key";
    const crop = { gravity: { x: 0.4, y: 0.2 }, ratio: "3:2" } as const;

    it("accepts a signed crop at any route width", async () => {
      const src = await signedCropSrc("/media/2026/10/a.jpg", crop, key);

      await expect(
        imageTransform(at(`${src.slice(src.indexOf("?"))}&w=480`), {
          signingKey: key,
        })
      ).resolves.toMatchObject({ fit: "cover", width: 480 });
    });

    it("refuses an unsigned, altered or foreign crop", async () => {
      const src = await signedCropSrc("/media/2026/10/a.jpg", crop, key);
      const query = src.slice(src.indexOf("?"));
      const other = await signedCropSrc("/media/2026/10/b.jpg", crop, key);

      const results = await Promise.all(
        [
          "?ar=3:2&g=0.4x0.2",
          query.replace("0.4x0.2", "0.5x0.2"),
          other.slice(other.indexOf("?")),
        ].map((attempt) => imageTransform(at(attempt), { signingKey: key }))
      );

      expect(results).toStrictEqual([null, null, null]);
    });

    it("lets plain resizes through unsigned", async () => {
      await expect(
        imageTransform(at("?w=768"), { signingKey: key })
      ).resolves.toMatchObject({ fit: "scale-down" });
    });
  });
});

describe(sourcePath, () => {
  it("joins and encodes segments", () => {
    expect(sourcePath(["2026", "10", "raised beds.jpg"])).toBe(
      "2026/10/raised%20beds.jpg"
    );
  });

  it("rejects traversal and empty paths", () => {
    expect(sourcePath([])).toBeNull();
    expect(sourcePath(["..", "wp-config.php"])).toBeNull();
    expect(sourcePath(["2026", ".", "a.jpg"])).toBeNull();
    expect(sourcePath(["2026", "", "a.jpg"])).toBeNull();
  });

  it("rejects a separator inside a segment", () => {
    expect(sourcePath(["../../wp-config.php"])).toBeNull();
    expect(sourcePath(["2026", "..\\a.jpg"])).toBeNull();
    expect(sourcePath(["2026/10", "a.jpg"])).toBeNull();
  });
});

describe(negotiateFormat, () => {
  it("prefers AVIF, then WebP, then JPEG", () => {
    expect(negotiateFormat("image/avif,image/webp,*/*")).toBe("image/avif");
    expect(negotiateFormat("image/webp,*/*")).toBe("image/webp");
    expect(negotiateFormat("*/*")).toBe("image/jpeg");
    expect(negotiateFormat(null)).toBe("image/jpeg");
  });
});

describe(negotiateFormats, () => {
  const accept = "image/avif,image/webp,*/*";

  it("lists AVIF, WebP and JPEG by what the browser accepts", () => {
    expect(negotiateFormats(accept)).toStrictEqual([
      "image/avif",
      "image/webp",
      "image/jpeg",
    ]);
    expect(negotiateFormats("image/webp,*/*")).toStrictEqual([
      "image/webp",
      "image/jpeg",
    ]);
    expect(negotiateFormats(null)).toStrictEqual(["image/jpeg"]);
  });

  it("asks for AVIF at 1024 but not at 1280", () => {
    expect(
      negotiateFormats(accept, { fit: "scale-down", width: 1024 })[0]
    ).toBe("image/avif");
    expect(
      negotiateFormats(accept, { fit: "scale-down", width: 1280 })
    ).toStrictEqual(["image/webp", "image/jpeg"]);
  });

  it("skips AVIF for a crop taller than 1200", () => {
    expect(
      negotiateFormats(accept, { fit: "cover", height: 1536, width: 1024 })
    ).toStrictEqual(["image/webp", "image/jpeg"]);
    expect(
      negotiateFormats(accept, { fit: "cover", height: 1152, width: 768 })[0]
    ).toBe("image/avif");
  });

  it("leaves out a type the browser refuses with q=0", () => {
    expect(
      negotiateFormats("image/avif;q=0,image/webp;q=0.8,*/*")
    ).toStrictEqual(["image/webp", "image/jpeg"]);
    expect(
      negotiateFormats("image/avif; q=0.0, image/webp; Q=0")
    ).toStrictEqual(["image/jpeg"]);
  });
});

const ascii = (text: string) => [...text].map((c) => c.codePointAt(0) ?? 0);

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...ascii("JFIF")]);
const WEBP = new Uint8Array(ascii("RIFF\u0000\u0000\u0000\u0000WEBPVP8 "));

const AVIF = new Uint8Array([
  0,
  0,
  0,
  28,
  ...ascii("ftypmif1"),
  0,
  0,
  0,
  0,
  ...ascii("mif1avifmiaf"),
]);

describe(sniffImageType, () => {
  it("names images by their signature", () => {
    expect(sniffImageType(JPEG)).toBe("image/jpeg");
    expect(sniffImageType(WEBP)).toBe("image/webp");
    expect(sniffImageType(AVIF)).toBe("image/avif");
  });

  it("refuses anything else", () => {
    expect(sniffImageType(new TextEncoder().encode("<html>"))).toBeNull();
    expect(sniffImageType(new Uint8Array())).toBeNull();
  });
});

type Transform = ImagesBinding extends {
  input: (stream: never) => { transform: infer T };
}
  ? T
  : never;

const fakeImages = (bytes: Uint8Array<ArrayBuffer> = WEBP) => {
  const output = vi.fn<ReturnType<Transform>["output"]>(() =>
    Promise.resolve({ response: () => new Response(bytes) })
  );

  const transform = vi.fn<Transform>(() => ({ output }));
  const binding: ImagesBinding = { input: () => ({ transform }) };

  return { binding, output, transform };
};

const jpeg = () =>
  new Response("jpeg bytes", { headers: { "content-type": "image/jpeg" } });

const request = new Request("https://site.example/media/a.jpg", {
  headers: { accept: "image/webp,*/*" },
});

describe(serveImage, () => {
  it("resizes an image to the negotiated format", async () => {
    const { binding, output, transform } = fakeImages();

    const original = new Response("jpeg bytes", {
      headers: { "content-type": "image/jpeg" },
    });

    const response = await serveImage(request, original, binding);

    expect(transform).toHaveBeenCalledWith({ fit: "scale-down", width: 1600 });
    expect(output).toHaveBeenCalledWith({ format: "image/webp", quality: 80 });
    expect(response.headers.get("content-type")).toBe("image/webp");
    expect(response.headers.get("vary")).toBe("accept");
    expect(new Uint8Array(await response.arrayBuffer())).toStrictEqual(WEBP);
  });

  it("resizes to a requested route width", async () => {
    const { binding, transform } = fakeImages();

    const original = new Response("jpeg bytes", {
      headers: { "content-type": "image/jpeg" },
    });

    await serveImage(
      new Request("https://site.example/media/a.jpg?w=768"),
      original,
      binding
    );

    expect(transform).toHaveBeenCalledWith({ fit: "scale-down", width: 768 });
  });

  it("crops through the binding", async () => {
    const { binding, transform } = fakeImages();

    const original = new Response("jpeg bytes", {
      headers: { "content-type": "image/jpeg" },
    });

    const response = await serveImage(
      new Request("https://site.example/media/a.jpg?w=480&ar=1:1&g=0.5x0.1"),
      original,
      binding
    );

    expect(response.status).toBe(200);
    expect(transform).toHaveBeenCalledWith({
      fit: "cover",
      gravity: { mode: "box-center", x: 0.5, y: 0.1 },
      height: 480,
      width: 480,
    });
  });

  it.each(["100", "768.0", "0768", "", "wide"])(
    "answers 404 for width %j",
    async (width) => {
      const { binding, transform } = fakeImages();

      const original = new Response("jpeg bytes", {
        headers: { "content-type": "image/jpeg" },
      });

      const response = await serveImage(
        new Request(`https://site.example/media/a.jpg?w=${width}`),
        original,
        binding
      );

      expect(response.status).toBe(404);
      expect(transform).not.toHaveBeenCalled();
    }
  );

  it("serves SVG unresized in a sandbox", async () => {
    const { binding, transform } = fakeImages();

    const original = new Response("<svg/>", {
      headers: { "content-type": "image/svg+xml; charset=utf-8" },
    });

    const response = await serveImage(request, original, binding);

    expect(transform).not.toHaveBeenCalled();
    expect(response.headers.get("content-type")).toBe("image/svg+xml");
    expect(response.headers.get("content-security-policy")).toMatch(
      /^default-src 'none';.*; sandbox$/u
    );
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    await expect(response.text()).resolves.toBe("<svg/>");
  });

  it("serves PDF unresized", async () => {
    const { binding, transform } = fakeImages();

    const original = new Response("%PDF-1.7", {
      headers: { "content-type": "application/pdf" },
    });

    const response = await serveImage(request, original, binding);

    expect(response.status).toBe(200);
    expect(transform).not.toHaveBeenCalled();
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    await expect(response.text()).resolves.toBe("%PDF-1.7");
  });

  it.each([
    ["a missing original", null],
    ["a 404", new Response("gone", { status: 404 })],
    [
      "HTML",
      new Response("<html>", { headers: { "content-type": "text/html" } }),
    ],
  ])("answers 404 for %s", async (_name, original) => {
    const { binding, transform } = fakeImages();

    const response = await serveImage(request, original, binding);

    expect(response.status).toBe(404);
    expect(transform).not.toHaveBeenCalled();
  });

  const avifRequest = new Request("https://site.example/media/a.jpg?w=768", {
    headers: { accept: "image/avif,image/webp,*/*" },
  });

  it("falls back to the next format when the binding throws once", async () => {
    const { binding, output } = fakeImages();
    const onFailure = vi.fn<(format: string, error: Error) => void>();
    const fetchOriginal = vi.fn<() => Response>(jpeg);

    output.mockRejectedValueOnce(new Error("too large"));

    const response = await serveImage(avifRequest, fetchOriginal, binding, {
      onFailure,
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/webp");
    expect(output.mock.calls.map(([options]) => options.format)).toStrictEqual([
      "image/avif",
      "image/webp",
    ]);
    expect(onFailure).toHaveBeenCalledWith("image/avif", expect.any(Error));
    expect(fetchOriginal).toHaveBeenCalledTimes(2);
  });

  it("re-reads a buffered original for each attempt", async () => {
    const { binding, output } = fakeImages(JPEG);

    output.mockRejectedValueOnce(new Error("busy"));

    const response = await serveImage(avifRequest, jpeg(), binding);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
  });

  it("answers 503 with no-store when every attempt fails", async () => {
    const { binding, output } = fakeImages();
    const onFailure = vi.fn<(format: string, error: Error) => void>();

    output.mockRejectedValue(new Error("down"));

    const response = await serveImage(avifRequest, jpeg, binding, {
      onFailure,
    });

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("retry-after")).toBe("30");
    expect(output.mock.calls.map(([options]) => options.format)).toStrictEqual([
      "image/avif",
      "image/webp",
      "image/jpeg",
      "image/jpeg",
    ]);
    expect(onFailure).toHaveBeenCalledTimes(4);
  });

  it("labels WebP bytes returned for an AVIF request as WebP", async () => {
    const { binding, output } = fakeImages(WEBP);

    const response = await serveImage(avifRequest, jpeg(), binding);

    expect(output).toHaveBeenCalledWith({ format: "image/avif", quality: 80 });
    expect(response.headers.get("content-type")).toBe("image/webp");
  });

  it("labels AVIF bytes as AVIF", async () => {
    const { binding } = fakeImages(AVIF);

    const response = await serveImage(avifRequest, jpeg(), binding);

    expect(response.headers.get("content-type")).toBe("image/avif");
  });

  it("treats a body that is not an image as a failure", async () => {
    const { binding, output } = fakeImages(new TextEncoder().encode("oops"));
    const onFailure = vi.fn<(format: string, error: Error) => void>();

    const response = await serveImage(avifRequest, jpeg, binding, {
      onFailure,
    });

    expect(response.status).toBe(503);
    expect(output).toHaveBeenCalledTimes(4);
    expect(onFailure).toHaveBeenLastCalledWith("image/jpeg", expect.any(Error));
  });

  it("doesn't fetch the original for a request it refuses", async () => {
    const { binding } = fakeImages();
    const fetchOriginal = vi.fn<() => Response>(jpeg);

    const response = await serveImage(
      new Request("https://site.example/media/a.jpg?w=100"),
      fetchOriginal,
      binding
    );

    expect(response.status).toBe(404);
    expect(fetchOriginal).not.toHaveBeenCalled();
  });

  it("serves and stores through a cache", async () => {
    const { binding, output } = fakeImages();
    const entries = new Map<string, Response>();
    const writes: Promise<unknown>[] = [];

    const cache = {
      store: {
        match: (key: RequestInfo | URL) =>
          Promise.resolve(entries.get(String(key))?.clone()),
        put: (key: RequestInfo | URL, response: Response) => {
          entries.set(String(key), response);

          return Promise.resolve();
        },
      },
      waitUntil: (promise: Promise<unknown>) => {
        writes.push(promise);
      },
    };

    const first = await serveImage(avifRequest, jpeg, binding, { cache });
    await Promise.all(writes);

    const second = await serveImage(
      new Request("https://site.example/media/a.jpg?w=768&utm=x", {
        headers: { accept: "image/avif,image/webp,*/*" },
      }),
      jpeg,
      binding,
      { cache }
    );

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(output).toHaveBeenCalledOnce();
    expect([...entries.keys()]).toStrictEqual([
      "https://site.example/media/a.jpg?w=768&f=avif%2Cwebp%2Cjpeg",
    ]);
  });

  it("doesn't store a failure", async () => {
    const { binding, output } = fakeImages();
    const put = vi.fn<() => Promise<void>>(() => Promise.resolve());

    output.mockRejectedValue(new Error("down"));

    const response = await serveImage(avifRequest, jpeg, binding, {
      cache: {
        store: { match: () => Promise.resolve(undefined), put },
        waitUntil: () => {},
      },
    });

    expect(response.status).toBe(503);
    expect(put).not.toHaveBeenCalled();
  });
});

describe(imageCacheKey, () => {
  it("keys on the canonical transform and the ordered formats", async () => {
    await expect(
      imageCacheKey(
        new Request("https://site.example/media/a.jpg?ar=3:2&w=1280&x=1", {
          headers: { accept: "image/webp, image/avif;q=0" },
        })
      )
    ).resolves.toBe(
      "https://site.example/media/a.jpg?w=1280&ar=3%3A2&f=webp%2Cjpeg"
    );
  });

  it("is null for a request the route refuses", async () => {
    await expect(
      imageCacheKey(new Request("https://site.example/media/a.jpg?w=5"))
    ).resolves.toBeNull();
  });
});

describe(rewriteMediaUrls, () => {
  const prefix = "https://cms.example.com/wp-content/uploads/";

  it("rewrites src and every srcset candidate under the prefix", () => {
    const html = `<figure><img src="${prefix}2026/10/beds.jpg" srcset="${prefix}2026/10/beds-300x200.jpg 300w, ${prefix}2026/10/beds.jpg 1024w" alt="Beds"></figure>`;

    expect(rewriteMediaUrls(html, prefix)).toBe(
      '<figure><img src="/media/2026/10/beds.jpg" srcset="/media/2026/10/beds-300x200.jpg 300w, /media/2026/10/beds.jpg 1024w" alt="Beds"></figure>'
    );
  });

  it("rewrites SVG images and links to images, SVG and PDF", () => {
    const html = `<img src="${prefix}logo.svg"><a href="${prefix}2026/10/beds.jpg">Full size</a> <a class="file" href='${prefix}2026/10/guide.pdf'>Guide</a>`;

    expect(rewriteMediaUrls(html, prefix)).toBe(
      `<img src="/media/logo.svg"><a href="/media/2026/10/beds.jpg">Full size</a> <a class="file" href='/media/2026/10/guide.pdf'>Guide</a>`
    );
  });

  it("leaves other hosts, pages and other files alone", () => {
    const html = `<a href="${prefix}../../about/">About</a><a href=" https://elsewhere.example/a.pdf ">PDF</a><img src='https://elsewhere.example/a.jpg'><video src="${prefix}2026/10/tour.mp4"></video><a href="${prefix}2026/10/notes.docx">Notes</a>`;

    expect(rewriteMediaUrls(html, prefix)).toBe(html);
  });

  it("handles newline-separated srcset candidates and spaces around =", () => {
    const html = `<img src = "${prefix}a.jpg" srcset="${prefix}a-300.jpg 300w,\n${prefix}a.jpg 1024w">`;

    expect(rewriteMediaUrls(html, prefix)).toBe(
      '<img src = "/media/a.jpg" srcset="/media/a-300.jpg 300w,\n/media/a.jpg 1024w">'
    );
  });

  it("leaves an escaped tag in a code block alone", () => {
    const html = `<pre><code>&lt;img src="${prefix}a.jpg"&gt;</code></pre>`;

    expect(rewriteMediaUrls(html, prefix)).toBe(html);
  });
});
