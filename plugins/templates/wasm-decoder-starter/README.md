# QOI Previews (format decoder starter)

A refern format plugin (Tier 3): a Rust decoder compiled to WebAssembly that
turns `.qoi` files ([QOI, the "Quite OK Image" format](https://qoiformat.org))
into preview pixels. It works as it is: install it and refern shows
thumbnails for your QOI files. Replace `src/decode.rs` to preview your own
format.

refern runs the decoder in Wasmtime with **no imports** (no WASI, no file
system, no network, no clock), **500,000,000 instructions of fuel** and
**128 MiB of memory** per decode. It gives the decoder the file's bytes,
never its path, and takes RGBA pixels back.

| File                | What it is                                                             |
| ------------------- | ---------------------------------------------------------------------- |
| `manifest.json`     | `kind: "format"`: the extensions and the `.wasm` file                  |
| `src/lib.rs`        | The three exported functions refern calls                              |
| `src/abi.rs`        | The result header and memory helpers (keep as it is)                   |
| `src/decode.rs`     | The QOI decoder and the downscale: your format goes here               |
| `build.mjs`         | `cargo build` for `wasm32-unknown-unknown`, then copies `decoder.wasm` |
| `check-decoder.mjs` | Runs `decoder.wasm` the way refern does, with a self-test              |
| `fuel-check/`       | Optional: measures the fuel one decode uses, with refern's Wasmtime    |

## Build and check

Needs Rust 1.90 or later and Node 20 or later.

```sh
rustup target add wasm32-unknown-unknown
node build.mjs                 # writes decoder.wasm
node check-decoder.mjs         # self-test: must end with "The decoder passes."
node check-decoder.mjs photo.qoi --out preview.png   # look at one preview
npx @refern/cli plugin validate .
npx @refern/cli plugin pack .  # writes yourname.qoi-preview-0.1.0.refernplugin
```

## Fuel: measure your largest files

Fuel counts WebAssembly instructions, and each `local.get`, add or store
counts, so a decoder uses much more fuel than a native program runs
instructions. `check-decoder.mjs` cannot count fuel (Node has no fuel).
`fuel-check` runs one decode in Wasmtime 41 with refern's limits:

```sh
cargo run --release --manifest-path fuel-check/Cargo.toml -- decoder.wasm big.qoi
# ok: 1754x1754 preview, fuel 393795042 of 500000000 (79%), memory 18 MiB
```

The first build takes a few minutes (it compiles Wasmtime). This QOI
decoder uses at most about 128 fuel per pixel, so `src/decode.rs` estimates
the fuel from the image size and answers `Unsupported` for a file over 80%
of the limit (about 3 megapixels). Measure again after you change the code,
and update the constants at the top of `src/decode.rs`.

## Try it in refern

1. Build `decoder.wasm` (above).
2. In refern, open **Settings > Extensions**, select **Load Developer
   Folder...** and choose this folder.
3. Add a `.qoi` file to a library folder. Its thumbnail comes from this
   decoder. Files you already had are queued again when the plugin is
   turned on.
4. After you rebuild `decoder.wasm`, load the folder again with **Load
   Developer Folder...** (or turn the plugin off and on) so refern reads
   the new module.

To make test files: GIMP, ImageMagick (`magick input.png output.qoi`) and
many other tools write QOI.

## The ABI

refern calls, in a fresh instance for each file:

1. `refern_alloc(len) -> ptr` for the file's bytes, and again for the
   plugin's settings as JSON (`"{}"` when it has none).
2. `refern_decode(in_ptr, in_len, max_edge, cfg_ptr, cfg_len) -> u64`. The
   result packs the header's length (32) in the high 32 bits and its
   address in the low 32 bits.
3. It reads the header: 8 little-endian `u32` values, `status`,
   `preview_w`, `preview_h`, `canvas_w`, `canvas_h`, `flags`, `rgba_ptr`,
   `rgba_len`.

| `status` | Meaning                                                                    |
| -------- | -------------------------------------------------------------------------- |
| `0`      | A preview: `rgba_len` = `preview_w` x `preview_h` x 4, each edge 1 to 4096 |
| `1`      | Unsupported: not this format; refern tries the OS preview                  |
| `2`      | Corrupt: this format, but unreadable; refern keeps any older preview       |

`flags` bit 0 (`FLAG_PIXELATED`) asks refern to scale the preview without
smoothing (pixel art). `canvas_w` and `canvas_h` are the file's own size
(0 means the preview's size). A trap (panic, out-of-bounds access, fuel or
memory exhausted) counts as no preview; after 5 traps in one preview pass,
refern skips the plugin until the next pass.

## Make it yours

1. Change `id`, `name`, `author` and `description` in `manifest.json`, and
   `name` in `Cargo.toml`.
2. Change `contributes.formats[0].extensions` to your extensions
   (lowercase, no dot).
3. Rewrite `src/decode.rs`. Return `Fail::Unsupported` when the bytes are
   not your format. Check every length before you index.
4. Update `selfTest` in `check-decoder.mjs` with files of your format.

A format plugin can also add a viewer page (`formats[].viewer`) that reads
the open file with `refern.viewer.readCurrentFile()`; see the first-party
`aseprite-decoder` and `font-preview` plugins.
