---
"@patronage/launch-images": patch
---

`serveImage` falls back when a resize fails. It tries AVIF (only when the output is 1,200 px or less on both sides), WebP and JPEG in turn by `Accept`, leaving out types at `q=0`, then the last once more; buffers the output and sets `content-type` from the bytes' file signature; and answers 503 with `no-store` and `retry-after` when every attempt fails. `original` may be a function that fetches it again for each attempt. New options: `onFailure(format, error)` and `cache` (a Workers Cache keyed by the new `imageCacheKey`). New exports: `negotiateFormats`, `imageCacheKey`, `sniffImageType`, `MAX_AVIF_SIZE`. `negotiateFormat` is deprecated.
