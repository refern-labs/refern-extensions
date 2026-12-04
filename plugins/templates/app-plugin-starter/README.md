# App Plugin Starter

A refern app plugin (Tier 2): TypeScript, React and Vite, using
`@refern/plugin-sdk` and the refern desktop controls from
`@refern/plugin-sdk/ui`. It adds:

- a command, **Show Selection Summary...**, in the item context menu and in
  **Settings > Shortcuts > Extensions and tools** (where you can give it a
  key). It opens a dialog
  that lists the selected items and their most used tags;
- a **Starter Details** panel in the metadata sidebar when one item is
  selected: its thumbnail, size, tags and rating;
- a setting, **Items to list in the summary**, on the **Extensions** page.

It asks only for the `read` scope.

| File             | What it is                                                        |
| ---------------- | ----------------------------------------------------------------- |
| `manifest.json`  | id, permissions, the command, menu entry, panels and setting      |
| `index.html`     | The dialog page (`src/summary.tsx`)                               |
| `sidebar.html`   | The sidebar panel page (`src/sidebar.tsx`)                        |
| `src/shared.ts`  | The `Item` type and error text                                    |
| `src/styles.css` | Layout, with refern's theme colors                                |
| `vite.config.ts` | Builds both pages into `dist/` (the manifest names `dist/*.html`) |
| `AGENTS.md`      | Instructions for AI coding agents (`CLAUDE.md` points to it)      |

## Build and load it in refern

Needs Node 20 or later.

```sh
npm install
npm run build        # writes dist/
```

1. In refern, open the **Extensions** page and select **Load Developer Folder...**. Choose this folder (the one with `manifest.json`) and
   confirm the permissions.
2. Select some items, right-click one and choose **Show Selection
   Summary...**.
3. Select one item and open the metadata sidebar: **Starter Details** is at
   the end.

## Edit, rebuild, reload

```sh
npm run dev          # rebuilds dist/ on every save
```

refern reads a developer folder from disk each time a frame opens, so:

- **Code or CSS change:** close and open the dialog again; for the sidebar
  panel, select another item and back.
- **`manifest.json` change** (a new command, panel, permission or setting):
  on the **Extensions** page, turn the plugin off and on, or select **Load
  Developer Folder...** again.

To see errors, open the WebView's developer tools where your build of refern
allows it, or show them in the page (`errorText` in `src/shared.ts`).

## Check and pack

```sh
npm run typecheck
npm run validate     # refern-cli plugin validate .
npm run pack         # writes yourname.app-plugin-starter-0.1.0.refernplugin
```

People install the `.refernplugin` file with **Install from File...** on the **Extensions** page. The package holds `manifest.json`, `README.md` and
`dist/`, never `src/` or `node_modules/`.

## Make it yours

1. Change `id` (a lowercase reverse-domain id such as
   `yourname.color-tools`), `name`, `author` and `description` in
   `manifest.json`, and `name` in `package.json`.
2. Ask only for the scopes you use: `read` to read the library, `write` to
   change metadata and tags or import, `organize` to move, rename or delete.
3. A command opens the dialog panel or overlay with the same `id`. Any other
   command goes to the hidden `entry` page as the `command.run` event.
4. Network: add each host to `permissions.network` and call
   `refern.net.fetch`. `fetch()` and `<img src="https://...">` are blocked.

The first-party plugins in
[refern-labs/refern-extensions](https://github.com/refern-labs/refern-extensions)
are full examples: [`plugins/pie-menu`](../../pie-menu) (an overlay at the
pointer, storage), [`plugins/reverse-image-search`](../../reverse-image-search)
(network, secrets, imports), [`plugins/stock-import`](../../stock-import)
(an import source) and [`plugins/exiftool-writer`](../../exiftool-writer)
(a sidebar panel, settings, Managed ExifTool).
