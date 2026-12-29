# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.12.0] - 2026-12-29

### Added

- Review CrossPoint full-screen sleep images and their ZIP file names in a grid. Open a screen to edit it individually and return to the same card.

## [0.11.0] - 2026-12-26

### Changed

- Import up to 100 images of up to 100 MiB each. Preview and export now decode originals on demand with a bounded bitmap cache.

### Added

- Transparent 1072×1448 PNG overlays for Kobo Clara BW with Nickel Screensaver v1.3.1. Batch ZIPs extract directly into `.adds/screensaver/` at the root of the reader.

## [0.10.0] - 2026-12-19

### Added

- CrossPoint full-screen sleep image export for Xteink X4 Pro and X4 Classic (X4C) as a 480×800 2-bit `sleep.bmp` or a ZIP with images in `.sleep/`.

## [0.9.0] - 2026-12-12

### Added

- Save and restore one local batch draft with its original images, output names, reader, mode and edits. The draft holds up to 100 MiB of originals and can be restored in the prepared offline app.

## [0.8.0] - 2026-12-01

### Added

- Full-screen sleep image export for Xteink X3 and X4 with CrossPoint 2.0.0. Download a screen-sized 2-bit `sleep.bmp` or extract a batch ZIP with images in `.sleep/` directly to the SD card.

### Changed

- Group manual settings, processing profiles, installation help, offline preparation, language selection and a link to the GitHub repository in the header menu. The main workspace keeps image import, reader selection and filters, preview and download controls visible.

### Fixed

- Refresh offline readiness in an already open WebKit tab after another tab prepares the app.

## [0.7.0] - 2026-11-25

### Added

- Export a saved processing profile as a versioned JSON file and import it with a settings preview and name conflict resolution. Both actions work in the prepared offline app. Keep the file separately to restore the profile after clearing site data if its format version is supported.

### Changed

- Shorten the README and organise the user guide, device catalog, image processing reference and development instructions under `docs/`.
- Include Preact's full MIT notice in the production build.

## [0.6.1] - 2026-11-24

### Fixed

- Convert SDR HEIC photos with the verified Apple Display P3 profile to sRGB in the WebAssembly decoder. Preview and export use the corrected colours for single-image and tiled photos, including during offline import.

## [0.6.0] - 2026-11-22

### Added

- Named processing profiles for each reader model and output mode. Save, apply, rename or delete batch settings with per-image overrides taking priority. Profiles are available after reopening the prepared app offline. Clearing site data deletes them.

## [0.5.0] - 2026-11-21

### Added

- **Prepare for offline use** saves a complete build for reopening `/inkdoze/` after closing the tab, including the first HEIC import with the WASM fallback. Offline updates wait for tabs using the previous build to close. If an update fails, the previous build stays available.

## [0.4.0] - 2026-11-20

### Added

- Batch export for CrossPoint 2.0.0 sleep overlays. The ZIP contains transparent PNGs in `.sleep-overlay/`, ready to extract to the SD card root. Each PNG uses the selected reader’s screen size and the image’s own framing settings.

## [0.3.0] - 2026-11-19

### Added

- CrossPoint 2.0.0 sleep overlay mode with a reading-page preview and single-image `sleep-overlay.png` export. The PNG preserves transparency and uses the selected reader’s screen size. The installation guide covers both overlay modes and BMP file priority.

## [0.2.0] - 2026-11-18

### Added

- HEIC import for still photos in the iPhone layout (tiled HEVC grid with stored rotation; verified with samples written by Apple's ImageIO and a real camera photo in Safari, Chrome and Firefox engines; not yet with iPhone originals or on iOS): files are recognised by content, the HEIF container is checked for damage and size (all tiles of a grid count towards the pixel limit) before decoding, and the image is checked again afterwards. Browsers that decode HEIC themselves, as verified with a built-in sample in the render worker, are used first; otherwise a WebAssembly build of libheif (libheif-js 1.23.5, LGPL-3.0) decodes the photo in its own worker, loaded from the app's files on first use. Container orientation is applied once, metadata is not exported. Sequences, AVIF, other HEIF codings and auxiliary images (depth, gain maps) are not supported and are reported per file.
- Separate error messages for an unsupported HEIC/HEIF variant and an unavailable HEIC decoder.
- Third-party license texts in the build under `licenses/`.
- Playwright tests for HEIC in Chromium, Firefox and WebKit; CI installs all three.

### Changed

- The damaged-file message now reads "The file is damaged or incomplete", as it also covers damaged image data.

## [0.1.0] - 2026-11-14

### Added

- Browser-only converter for e-reader sleep screens: drag and drop or file picker for PNG, JPEG and WebP; per-file errors; limits on file count, file size and decoded pixels.
- Catalog of 367 e-readers from 35 brands, including every ONYX BOOX model listed on onyx-boox.ru and discontinued models back to 2004, with search, brand and colour filters, custom size and sourced install methods. The device list is ordered by approximate popularity.
- Screen Saver Hack install method for Kindles with firmware 2.x–4.x.
- Fit, Fill and Stretch framing, aspect-locked crop, zoom, offset, rotation and background colour.
- Automatic e-ink adjustment, on by default: per-image contrast stretch and midtone curve, colour or grayscale chosen from the e-reader, manual settings folded away. The last selected e-reader is remembered.
- Grayscale or colour, brightness, contrast, invert, 256/16/4/2 gray levels with Floyd–Steinberg or Atkinson dithering.
- PNG, JPEG and BMP (24, 8, 4, 2, 1 bit) export; ZIP download for batches; editable file names; per-file settings.
- EPUB export for Kindle Display Cover: the selected image, rendered as in the image export, becomes the cover of an EPUB 3 book built in the browser, to be sent manually with Send to Kindle. The sleep screen follows the last opened book; not yet verified on a real Kindle.
- PXC encoder for CrossPoint's 2-bit layout, not exposed until a CrossPoint release reads PXC sleep images.
- English, Russian, Spanish, German, French, Japanese and Brazilian Portuguese interface.
- Type checking with TypeScript 7.0; TypeScript 6.0 is kept for typescript-eslint.
- CI with catalog validation, type checks, lint, unit tests, production build and Playwright tests.
- GitHub Pages deployment after CI passes on `main`.

[Unreleased]: https://github.com/0then0/inkdoze/compare/v0.12.0...HEAD
[0.12.0]: https://github.com/0then0/inkdoze/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/0then0/inkdoze/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/0then0/inkdoze/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/0then0/inkdoze/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/0then0/inkdoze/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/0then0/inkdoze/compare/v0.6.1...v0.7.0
[0.6.1]: https://github.com/0then0/inkdoze/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/0then0/inkdoze/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/0then0/inkdoze/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/0then0/inkdoze/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/0then0/inkdoze/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/0then0/inkdoze/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/0then0/inkdoze/releases/tag/v0.1.0
