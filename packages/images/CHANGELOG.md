# @patronage/launch-images

## 0.1.3

### Patch Changes

- 94f21d4: Updated dependencies to their latest minor and patch releases.
- 8575bd1: New `imageDensitySrcset(src, renderedWidth, width?, height?)`: `1x`, `1.5x` and `2x` candidates for an image drawn at a fixed CSS width, each from the narrowest route width that covers it, with repeated widths dropped and widths the original or its crop can't fill left out. Use it on an `<img>` without `sizes`; keep `imageSrcset` with `sizes` for images that stretch with the layout.
- 6c60313: `serveImage` falls back when a resize fails. It tries AVIF (only when the output is 1,200 px or less on both sides), WebP and JPEG in turn by `Accept`, leaving out types at `q=0`, then the last once more; buffers the output and sets `content-type` from the bytes' file signature; and answers 503 with `no-store` and `retry-after` when every attempt fails. `original` may be a function that fetches it again for each attempt. New options: `onFailure(format, error)` and `cache` (a Workers Cache keyed by the new `imageCacheKey`). New exports: `negotiateFormats`, `imageCacheKey`, `sniffImageType`, `MAX_AVIF_SIZE`. `negotiateFormat` is deprecated.

## 0.1.2

### Patch Changes

- ef56cfe: The media route can crop: `ar` picks an aspect ratio from a fixed set and `g` the point to keep (`auto`, `face` or a focal point), mapped to the Images binding's `fit: "cover"` and `gravity`. `cropSrc` and `signedCropSrc` build crop URLs, `imageSrcset` offers only the widths a crop fills, and `serveImage` takes `ratios` and an optional `signingKey` that requires signed crops.

## 0.1.1

### Patch Changes

- f1edbf7: `sourcePath` rejects a segment that contains a `/` or `\` of its own.

## 0.1.0

### Minor Changes

- b0bd828: First npm releases. `@patronage/launch-images` (formerly the private `@launch/images`) serves CMS images through the Cloudflare Images binding. `@patronage/launch-logging` publishes the Worker wide-event wrapper and the Cloudflare log-store helpers. `@patronage/launch-wpgraphql` is the framework-neutral WPGraphQL transport taken out of the headless WordPress front-end: Access service token and preview identity, persisted query IDs, Smart Cache tags, typed read errors and `upstream.wordpress` timing.
