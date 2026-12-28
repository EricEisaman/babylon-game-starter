---
name: sharp-image-processing
description: Query and manipulate images with Sharp. Use when inspecting image metadata, stats, alpha, dominant color, trim bounds, or raw pixels; resizing, cropping, compositing, converting, or optimizing images; or regenerating branding and PWA assets.
---

# Sharp Image Processing

Sharp is the declared image tool for this repo. Do not assume ImageMagick, FFmpeg, `cwebp`, `pngquant`, or similar system tools exist in Codespaces, and do not add a dependency for a one-off image task before checking whether Sharp already covers it.

## Query first

Before manipulating an image, record what it actually is:

- `metadata()`: format, width, height, color space, channels, depth, density, profile, orientation, and whether an alpha channel exists.
- `stats()`: per-channel min, max, mean, and standard deviation, plus `isOpaque` and the dominant color.
- `trim()`: content bounds after removing near-uniform borders. Inspect the returned dimensions and trim offsets before using them.
- `raw()`: decoded pixels for exact sampling or custom analysis.

`hasAlpha` only says an alpha channel exists. `isOpaque` says whether every pixel is fully opaque. Do not treat them as the same fact.

```bash
node --input-type=module -e '
import sharp from "sharp";
const file = "resources/icon-basis.png";
const image = sharp(file);
console.log("metadata", await image.metadata());
console.log("stats", await image.stats());
const trimmed = await sharp(file).trim({ threshold: 10 }).toBuffer({ resolveWithObject: true });
console.log("trim info", trimmed.info);
'
```

For an exact pixel, decode once and index by row, column, and channel count:

```bash
node --input-type=module -e '
import sharp from "sharp";
const file = "resources/icon-basis.png";
const x = 0;
const y = 0;
const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const index = (y * info.width + x) * info.channels;
console.log({ info, rgba: [...data.subarray(index, index + 4)] });
'
```

Check coordinates against `info.width` and `info.height` before sampling. A trim threshold is a judgment call: report it with the result, and never trim or overwrite the master source in place.

## Probe formats without writing

Compare encoders in memory before changing asset formats or generator options:

```bash
node --input-type=module -e '
import fs from "node:fs";
import sharp from "sharp";
const file = "src/client/public/branding/icons/icon-512.png";
const probes = [
  ["png current", null],
  ["png optimized", sharp(file).png({ compressionLevel: 9, effort: 10 })],
  ["webp lossless", sharp(file).webp({ lossless: true, effort: 6 })],
  ["webp q90", sharp(file).webp({ quality: 90, effort: 6 })]
];
for (const [label, pipeline] of probes) {
  const bytes = pipeline ? (await pipeline.toBuffer()).length : fs.statSync(file).size;
  console.log(label, bytes);
}
'
```

Bytes alone do not decide the format:

- Lossy WebP can be much smaller, but it changes pixels and needs a visual check.
- Lossless WebP is not automatically smaller than optimized PNG. Measure both.
- Keep PNG for favicons, `apple-touch-icon`, PWA manifest icons, and Open Graph images unless every consumer is verified to accept WebP.
- WebP is reasonable for in-page images when the consuming browsers and fallbacks are known.
- Palette PNG can band smooth gradients. Treat it as a visual tradeoff, not a free optimization.

## Manipulate

- Call `clone()` before branching one input into multiple output pipelines.
- `resize(..., { fit: "contain", background })` fills letterbox space only. It does not flatten transparent pixels already inside the image.
- Use `flatten({ background })` when the output must be opaque. Use `ensureAlpha()` when downstream code requires an alpha channel.
- Use `extract({ left, top, width, height })` for crops, `extend()` for canvas padding, and `composite()` for overlays and maskable-icon assembly.
- Sharp strips metadata by default. Use `withMetadata()` only when preserving metadata is intentional.
- Optimize final file writes, not intermediate buffers that will be composited or resized again.
- For branding PNG final writes, use `{ compressionLevel: 9, effort: 10 }` unless measurements justify a change.

## Branding and PWA assets

- `resources/icon-basis.png` is the master icon source.
- `src/client/public/branding/images/logo.png`, `icon-192.png`, `icon-512.png`, and `icon-512-maskable.png` are derived. Do not edit them directly.
- Run `npm run generate:icons` for the logo and icons only.
- Run `npm run generate:pwa-assets` only when screenshots or the OG card should also regenerate from the banner. The full run can churn unrelated assets.
- The maskable icon places 410 by 410 content centered on a 512 by 512 opaque canvas, keeping content inside the adaptive-icon safe zone.
- A new master PNG under `resources/` may match the repo PNG ignore rules. Check `git status` and `git check-ignore -v <path>`. Add a narrow exception for the master file instead of broadly unignoring PNGs.
- When the source path or generator script changes, update `README.md` and `docs/development/BRANDING.md` in the same change. Do not rewrite historical changelog entries.

## Verify

After generation, query every changed image and check dimensions, format, alpha, opacity, and byte size. Then inspect `git status --short --branch` and `git diff --stat` to confirm only intended assets changed. For icons-only work, screenshots and the OG card must stay untouched.

Run the narrowest relevant validation next: `npm run pwa:test` for installability, `npm run social:test` when social metadata or the OG card changed, `npm run docs:links` after documentation edits, and `npm run predeploy` before committing.
