# Pie Menu (`refern.pie-menu`)

A radial menu at the pointer with eight slices.

- **Open:** `Alt+Q` (command `plugin:refern.pie-menu:radial`). Bind a mouse
  side button or pen button to **Open Pie Menu** in Settings, Shortcuts.
- **Hold, flick, release:** hold the shortcut, move toward a slice, let go.
  A mouse or pen button works the same way.
- **Tap, then choose:** let go in the center; then click a slice or press
  `1` to `8`. The center button cancels, or goes back from a nested ring.
  `Escape` or a click outside closes the menu (the host owns this).
- **Slices:** an app command (any command `refern.commands.list()` gives
  this plugin), a tag macro (tags to add and remove, rating, favourite, NSFW,
  pixelated; one `items.update` call per 500 selected items, so one
  undoable change in Settings, Local API, Extension changes), or a nested
  ring of eight more slices.
- **Edit the slices:** command **Edit Pie Menu Slices...** opens the
  configurator. The slices are kept in the plugin's storage (`config`).

## Build

```sh
node plugins/pie-menu/build.mjs
```

It bundles `src/radial.tsx` and `src/configure.tsx` with React, the SDK
client and the refern controls into `dist/`, with `app.css` from the theme
tokens and Tailwind. `dist/` is not committed. Check types with
`npx tsc -p plugins/pie-menu/tsconfig.json`.
