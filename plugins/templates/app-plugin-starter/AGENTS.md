# Agent guide: refern app plugin (Tier 2, TypeScript + Vite)

You are editing a refern app plugin. Its pages run inside refern in
`<iframe sandbox="allow-scripts">`: an opaque origin with no network, no
storage, no cookies, no Tauri or Node APIs, no popups and no navigation.
Everything goes through `refern` from `@refern/plugin-sdk`, which refern
checks against the scopes in `manifest.json`.

## Files

- `manifest.json`: id, scopes, commands, menus, panels, settings. Strict:
  unknown keys are errors.
- `index.html` + `src/summary.tsx`: the dialog page (panel `summary`).
- `sidebar.html` + `src/sidebar.tsx`: the metadata sidebar page (panel
  `details`).
- `vite.config.ts`: one `rollupOptions.input` entry per HTML page. A new
  page needs an HTML file here and an `entry: "dist/<page>.html"` in the
  manifest.

## Hard rules

1. Never use `fetch`, `XMLHttpRequest`, `WebSocket`, `localStorage`,
   `indexedDB`, `document.cookie`, `window.open`, `<form>` posts or
   `<img src="https://...">`: the sandbox and CSP block them. Use
   `refern.net.fetch` (hosts listed in `permissions.network`),
   `refern.storage.*` (4 MiB of JSON), `refern.ui.openExternal` (asks the
   user first).
2. Load nothing from outside the package: no CDN scripts, fonts or images.
   Bundle with Vite. Images from the library come as bytes
   (`refern.items.getThumbnail`); show them through `URL.createObjectURL`.
3. No inline `<script>` blocks in HTML (the CSP allows only the package's
   own script files). Inline `style` is allowed.
4. A selection is a handle: `refern.selection.current()` then
   `refern.selection.page({ selection: handle, limit })` (up to 500 per
   page). Never assume an array of all items.
5. Every call can fail with `PluginRpcError`. Common `code` values:
   `scope_required` and `forbidden` (not granted), `not_found`,
   `invalid_request`, `invalid_field`, `limit_exceeded`,
   `needs_user_action`, `no_workspace`, `workspace_changed`, `unavailable`,
   `busy`, `timeout`, `internal`. Show the message; do not crash.
6. `refern.ui.openDialog`, `refern.ui.openExternal`,
   `refern.ui.pickExportFolder` and running another plugin's command need a
   click or key press in the last 5 seconds.
7. Ask for the fewest scopes: `read` (read the library), `write` (metadata,
   tags, imports, undo), `organize` (rename, move, trash, edit or delete
   tags). `includeNsfw: true` only when the plugin must see NSFW items.
8. Use the refern controls from `@refern/plugin-sdk/ui` (`FButton`,
   `FSwitch`, `FTextField`, `FSlider`, `FCheckbox`, `FToggleGroup`,
   `DropdownMenu`, `MenuButton`, `IconButton`, `Tooltip`, `Collapsible`,
   `ProgressBar`, `SearchField`, `TagChip`, `LabelBadge`, `icons`) inside
   `<PluginShell>`, and import `@refern/plugin-sdk/ui.css` once per page.
   Colors: `rgb(var(--color-<token>))`.
9. Keep `minAppVersion` at `1.12.0` or the refern version you test with.

## How a command reaches the plugin

- A command whose `id` equals a `dialog` panel's `id` opens that dialog.
- A command whose `id` equals an overlay's `id` opens the overlay at the
  pointer.
- Any other command loads the manifest's `entry` page hidden and sends it
  the `command.run` event `{ commandId, args }`. Listen with
  `refern.on("command.run", handler)` at the top level of that page.
- From a context menu, `args` is `{ menu, entityId, selectionCount }`.

## Frame context (`usePluginContext().init.context`)

- Metadata sidebar, one item: `{ workspaceId, entityIds: [id] }`.
- Metadata sidebar, several items: `{ workspaceId, selectionCount }`.
- Dialog or overlay opened by a command: `{ commandId, args }`.
- `refern.ui.openDialog({ panelId, context })`: your `context`.

## Commands

```sh
npm install
npm run dev          # vite build --watch
npm run typecheck
npm run build
npm run validate     # must print "... is valid"
npm run pack
```

## Workflow

1. Change `manifest.json` first (id, name, scopes, contributions), then the
   pages. Run `npm run validate` after each manifest change.
2. Run `npm run typecheck && npm run build` until both pass.
3. Tell the user to load this folder with **Load Developer Folder...** on refern's **Extensions** page. After a manifest change they turn the
   plugin off and on there; after a code change they reopen the dialog.

Full API and manifest reference: https://www.refern.app/docs/extensions/llms-full
(more detail: https://www.refern.app/docs/extensions/sdk-and-cli and
https://www.refern.app/docs/extensions/manifest).
