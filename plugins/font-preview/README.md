# Font Specimen Preview (`refern.font-preview`)

A Tier 3 WebAssembly format decoder that renders specimen thumbnails for `.ttf`, `.otf`, and `.woff` fonts, with plugin settings passed through `cfg` and an interactive specimen viewer page (`viewer/index.html`).

## Build and validate

Requires Rust 1.90+ with `wasm32-unknown-unknown` and Node 20+:

```sh
rustup target add wasm32-unknown-unknown
cargo build --release --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/refern_font_preview.wasm decoder.wasm
npx @refern/cli plugin validate .
npx @refern/cli plugin pack .
```
