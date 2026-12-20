---
"@patronage/launch-images": patch
---

New `imageDensitySrcset(src, renderedWidth, width?, height?)`: `1x`, `1.5x` and `2x` candidates for an image drawn at a fixed CSS width, each from the narrowest route width that covers it, with repeated widths dropped and widths the original or its crop can't fill left out. Use it on an `<img>` without `sizes`; keep `imageSrcset` with `sizes` for images that stretch with the layout.
