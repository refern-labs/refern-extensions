# Agent guide: refern format decoder (Tier 3, Rust to WebAssembly)

You are editing a refern format plugin. refern runs `decoder.wasm` to make
thumbnails for the file extensions in `manifest.json`. The current code
decodes QOI images; the user usually wants another format.

## Hard rules (refern refuses or traps otherwise)

1. Target `wasm32-unknown-unknown`. The module must import **nothing**: no
   WASI, no `wasm-bindgen`, no JavaScript glue, no `getrandom` with `js`.
   Check with `node check-decoder.mjs`.
2. Exports, exactly: `memory`, `refern_alloc(u32) -> u32`,
   `refern_dealloc(u32, u32)`, `refern_decode(u32, u32, u32, u32, u32) -> u64`.
   They are in `src/lib.rs`. Do not rename them.
3. Keep `src/abi.rs` as it is. It writes the 32-byte header (8 little-endian
   `u32`: status, preview_w, preview_h, canvas_w, canvas_h, flags,
   rgba_ptr, rgba_len) and returns `(32 << 32) | header_ptr`.
4. Status `0` = preview, `1` = unsupported (not this format: return it for
   any bytes you do not recognize), `2` = corrupt (this format, bad data).
5. Preview: straight (not premultiplied) RGBA, row by row, each edge 1 to
   4096, longest edge at most `abi::max_edge(max_edge)`. `rgba_len` must be
   exactly `w * h * 4`.
6. Limits per decode: 500,000,000 instructions of fuel, 128 MiB of memory,
   input at most 64 MiB (`maxInputBytes`). Plan memory: input + decoded
   image + preview must fit. Return `Fail::Unsupported` for files too large
   for you instead of trapping.
7. Never panic and never index without a bounds check: a trap is "no
   preview", and 5 traps in one pass turn the plugin off until the next pass.
8. `cfg_ptr`/`cfg_len` hold the plugin's settings as JSON (from
   `contributes.settings`), `"{}"` when there are none. Parse it without
   `serde_json` if you want a small module (see `font-preview`).
9. Dependencies must build for `wasm32-unknown-unknown` with no imports.
   Prefer `no_std`-friendly crates with default features off.

## Manifest

- `kind: "format"`, `apiVersion: 1`, `permissions: { "scopes": [] }`.
- `contributes.formats[]`: `extensions` (1 to 16, lowercase, no dot, 1 to
  10 letters or digits), `wasm` (a `.wasm` path in the package),
  `categoryHint` (optional text, at most 32 characters), `maxInputBytes`
  (optional, at most 67108864), `viewer` (optional
  `{ entry, maxFileBytes }`, an HTML page in the package).
- At most 8 formats per plugin; an extension appears once.

## Commands

```sh
node build.mjs                              # cargo build + copy to decoder.wasm
node build.mjs --toolchain 1.90.0           # the minimum Rust version
node check-decoder.mjs                      # ABI + self-test; must pass
node check-decoder.mjs <file> --out out.png # decode one real file
npx @refern/cli plugin validate .
npx @refern/cli plugin pack .
```

## Workflow for a new format

1. Change `manifest.json` (`id`, `name`, `description`, `extensions`) and
   `Cargo.toml` `name`.
2. Rewrite `src/decode.rs`: detect the format's magic bytes first and
   return `Fail::Unsupported` when they do not match.
3. Replace `selfTest` in `check-decoder.mjs` with real and broken files of
   the format. Run `node build.mjs && node check-decoder.mjs` until it
   passes.
4. Tell the user to load this folder with **Load Developer Folder...** on refern's **Extensions** page, and to load it again after each rebuild.

Reference implementations: `plugins/aseprite-decoder` (pixel art, a viewer)
and `plugins/font-preview` (settings, a viewer) in
https://github.com/refern-labs/refern-extensions.
Full reference: https://www.refern.app/docs/extensions/llms-full (the
decoder ABI: https://www.refern.app/docs/extensions/sdk-and-cli#format-decoder-abi).
