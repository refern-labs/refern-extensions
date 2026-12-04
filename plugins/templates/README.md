# refern extension starter templates

Three working starter projects, one per extension tier. Copy a folder,
change its `id`, and load it in refern with **Load Developer Folder...** on the **Extensions** page. Each folder has a `README.md` for people and an
`AGENTS.md` (with `CLAUDE.md` pointing to it) for AI coding agents.

| Folder                  | Tier | What it is                                                                                         |
| ----------------------- | ---- | -------------------------------------------------------------------------------------------------- |
| `theme-starter/`        | 1    | A theme: a dark and a light palette of `"R G B"` tokens and an optional font. No code.             |
| `app-plugin-starter/`   | 2    | TypeScript, React and Vite in a sandboxed frame: a command, a dialog and a metadata sidebar panel. |
| `wasm-decoder-starter/` | 3    | A Rust decoder compiled to WebAssembly: thumbnails for QOI images (`.qoi`).                        |

The developer guide is in [`docs/extensions/`](../../docs/extensions/index.md)
(start with `quickstart.md`; `llms-full.md` is a one-file reference for
agents).

## Check a template

In your copy of the template's folder:

```sh
# Tier 1
npx @refern/cli plugin validate .

# Tier 2
npm install
npm run typecheck && npm run build
npm run validate

# Tier 3 (Rust 1.90 or later, with the wasm32-unknown-unknown target)
node build.mjs
node check-decoder.mjs
npx @refern/cli plugin validate .
```

Build output (`dist/`, `node_modules/`, `target/`, `decoder.wasm`,
`*.refernplugin`) is ignored by each template's `.gitignore`.

refern does not ship the templates, and the directory does not list them.
