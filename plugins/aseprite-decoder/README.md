# Aseprite & Swatch Decoder (`refern.aseprite-decoder`)

A Tier 3 WebAssembly format decoder for Aseprite sprites (`.ase`, `.aseprite`) and Adobe Swatch Exchange palettes (`.ase`), with a custom file viewer page (`viewer/index.html`).

## Build and validate

Requires Rust 1.90+ with `wasm32-unknown-unknown` and Node 20+:

```sh
rustup target add wasm32-unknown-unknown
cargo build --release --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/refern_aseprite_decoder.wasm decoder.wasm
npx @refern/cli plugin validate .
npx @refern/cli plugin pack .
```
