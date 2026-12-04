# Font Specimens

See your font files as specimen cards in your refern library, and try them
out in a type tester, a waterfall and a glyph map.

## What it does

- **Thumbnails** for `.ttf`, `.otf`, `.woff` and `.woff2` files: the family
  and style, the number of glyphs, a large sample, a pangram at three sizes,
  and the alphabet, digits and symbols. A font for Cyrillic, Greek,
  Japanese, Chinese or Korean shows a sample in that script.
- **Viewer:** open a font to type your own text, change the size (12 to
  200 px) and the tracking, move the axes of a variable font, see a
  waterfall of sizes, and browse up to 3,000 glyphs. Click a glyph to copy
  it.

## How to use it

It is on by default. Add font files to your library and their specimen
cards appear. Double-click one to open the viewer. To change the sample
text on the thumbnails, open its details on the Extensions page and fill in
**Sample text for font previews**.

## What it can access

Only the file you look at. refern hands it the bytes of one font file at a
time, and it gives back a picture. It cannot read or change your library,
and it cannot use the network. It does not install fonts on your computer.

## Limits

- Font collections (`.ttc`) are not supported.
- The viewer opens files up to 32 MB.

## Build

Needs Rust 1.90 or later. From this folder:

```sh
rustup target add wasm32-unknown-unknown
cargo build --release --locked --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/refern_font_preview.wasm decoder.wasm
npx @refern/cli plugin pack .     # writes <id>-<version>.refernplugin
```
