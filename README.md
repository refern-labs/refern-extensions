# refern extensions

Official starter templates, first-party reference extensions, and developer guides for [refern](https://www.refern.app) (v1.13+).

- **Developer guide:** [refern.app/docs/extensions](https://www.refern.app/docs/extensions) (also in [`docs/extensions/`](./docs/extensions/index.md))
- **One-file reference for AI coding agents:** [`docs/extensions/llms-full.md`](./docs/extensions/llms-full.md)
- **Packages on npm:** `@refern/plugin-sdk`, `@refern/sdk`, and `@refern/cli`

## Starter templates (`plugins/templates/`)

Copy a template folder, build it, and load it in refern with **Extensions > Load Developer Folder...**. Each template includes a `README.md` and an `AGENTS.md` for AI coding agents.

| Template | Tier | Description |
| --- | --- | --- |
| [`plugins/templates/theme-starter`](./plugins/templates/theme-starter) | 1 (`theme`) | Dark and light `"R G B"` palettes plus optional fonts and shell `backgroundImage`. No code. |
| [`plugins/templates/app-plugin-starter`](./plugins/templates/app-plugin-starter) | 2 (`app`) | TypeScript, React, and Vite using `@refern/plugin-sdk` and `@refern/plugin-sdk/ui`. |
| [`plugins/templates/wasm-decoder-starter`](./plugins/templates/wasm-decoder-starter) | 3 (`format`) | Rust compiled to WebAssembly: thumbnails for QOI images (`.qoi`). |

Or scaffold a minimal project directly with the CLI:

```sh
npx @refern/cli plugin init my-plugin --template app   # app | theme | wasm-format
```

## Reference extensions (`plugins/`)

refern's built-in extensions use the exact same public SDK, manifest schema, and sandbox rules:

| Extension | Tier | Demonstrates |
| --- | --- | --- |
| [`plugins/themes/`](./plugins/themes) | 1 | `studio-clay`, `oled-midnight`, `daylight-paper`, `solarized-slate`, and `twilight-sky` (shell `backgroundImage` + light/dark palettes). |
| [`plugins/exiftool-writer`](./plugins/exiftool-writer) | 2 | Metadata sidebar panel, multi-page dialogs, settings, item/folder menus, Managed ExifTool (`tools.exiftool.*`). |
| [`plugins/pie-menu`](./plugins/pie-menu) | 2 | Radial overlay at the pointer with a default shortcut, `commands.list` / `commands.execute`, `refern.storage`. |
| [`plugins/reverse-image-search`](./plugins/reverse-image-search) | 2 | `net.fetch` allowlists, OS keychain secrets (`settings.getSecret`), thumbnail bytes, `links.add`, `changes.undo`. |
| [`plugins/stock-import`](./plugins/stock-import) | 2 | Import source dialog, `imports.enqueueUrls`, `imports.checkOrigins`, `{{secret:...}}` header substitution. |
| [`plugins/aseprite-decoder`](./plugins/aseprite-decoder) | 3 | Multi-format WASM decoder (`.ase`/`.aseprite` + `.ase` palettes), pixelated preview flag, custom viewer page. |
| [`plugins/font-preview`](./plugins/font-preview) | 3 | WASM font specimen renderer (`.ttf`, `.otf`, `.woff`), settings passed via `cfg`, custom viewer page. |

## Building a Tier 2 reference plugin

```sh
cd plugins/pie-menu   # or exiftool-writer, reverse-image-search, stock-import
npm install
npm run typecheck
npm run build
npm run validate
```

## License

MIT. See [`LICENSE`](./LICENSE).
