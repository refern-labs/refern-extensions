# refern extension starter templates

Three working starter projects, one per extension tier. Copy a folder,
change its `id`, and load it in refern with **Settings > Extensions > Load
Developer Folder...**. Each folder has a `README.md` for people and an
`AGENTS.md` (with `CLAUDE.md` pointing to it) for AI coding agents.

| Folder | Tier | What it is |
| --- | --- | --- |
| `theme-starter/` | 1 | A theme: a dark and a light palette of `"R G B"` tokens and an optional font. No code. |
| `app-plugin-starter/` | 2 | TypeScript, React and Vite in a sandboxed frame: a command, a dialog and a metadata sidebar panel. |
| `wasm-decoder-starter/` | 3 | A Rust decoder compiled to WebAssembly: thumbnails for QOI images (`.qoi`). |

The developer guide is in [`docs/extensions/`](../../docs/extensions/index.md)
and at [refern.app/docs/extensions](https://www.refern.app/docs/extensions).

## Build and validate all three

```sh
# Tier 1
npx @refern/cli plugin validate plugins/templates/theme-starter

# Tier 2
cd plugins/templates/app-plugin-starter
npm install
npm run typecheck
npm run build
npm run validate
cd ../../..

# Tier 3 (requires Rust 1.90+ and wasm32-unknown-unknown)
node plugins/templates/wasm-decoder-starter/build.mjs
node plugins/templates/wasm-decoder-starter/check-decoder.mjs
npx @refern/cli plugin validate plugins/templates/wasm-decoder-starter
```
