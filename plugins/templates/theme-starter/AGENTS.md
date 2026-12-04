# Agent guide: refern theme (Tier 1)

You are editing a refern theme package. A theme is JSON data only: no
code, no CSS. refern checks it and refuses anything that is not listed here.

## Files

- `manifest.json`: `kind: "theme"`, `apiVersion: 1`, and `themes`, the list
  of theme JSON files (at most 16, each a `.json` path in this package). A
  package holds at most one `"base": "dark"` and one `"base": "light"`
  palette; refern picks one by the user's Light/Dark setting.
- `theme-dark.json`, `theme-light.json`: `{ id, name, base, colors, fonts? }`.
- `fonts/`: font files named by `fonts[].file`, and their license.

## Hard rules

1. Every color value is exactly `"R G B"`: three integers 0 to 255 with one
   space between them, such as `"30 33 40"`. Never hex, `rgb()`, `url()`,
   `;` or any CSS.
2. Color keys must be from this list: `primary`, `secondary`, `accent`,
   `neutral`, `info`, `success`, `warning`, `danger`, `favourite`, `rating`,
   `focus-ring`, `drop`, `drop-fill`, `background`, `surface`,
   `surface-elevated`, `surface-raised`, `border`, `shadow`, `on-primary`,
   `on-secondary`, `on-accent`, `on-neutral`, `on-background`, `muted`,
   `on-surface`, `on-danger`, `on-warning`, `on-info`, `on-success`.
3. `background`, `surface`, `on-background` and `on-surface` are required.
4. WCAG AA contrast of at least 4.5:1: `on-background` on `background` and
   `on-surface` on `surface` (errors). Also keep 4.5:1 for `muted` on the
   backgrounds and surfaces, `on-surface` on `surface-elevated` and
   `surface-raised`, and each `on-X` on `X` (`on-primary` on `primary`).
5. Theme `id`: 1 to 64 of `a-z 0-9 . _ -`. `name`: 1 to 64 characters.
6. `fonts`: at most 2, one per `role` (`"sans"` or `"serif"`). `family`:
   letters, digits, spaces, `_`, `-`. `file`: a `.ttf`, `.otf`, `.woff` or
   `.woff2` path from the package's top folder. `weight` 1 to 1000, `style`
   `"normal"` or `"italic"`. Both are optional.
7. Manifest `id`: lowercase reverse-domain, such as `yourname.my-theme`, at
   most 64 characters. `version`: `1.0.0` form. Unknown keys are errors.

## Commands

```sh
npx @refern/cli plugin validate .   # must print "... is valid"
npx @refern/cli plugin pack .       # writes <id>-<version>.refernplugin
```

## Workflow

1. Change `manifest.json` `id`, `name`, `author`, `description` first.
2. Change colors. Compute the contrast ratio for each pair in rule 4 before
   you finish; raise or lower lightness until each pair is 4.5:1 or more.
3. Run `validate`. Fix every error and warning.
4. Tell the user to load this folder with **Load Developer Folder...** on
   refern's **Extensions** page, then choose the theme in
   **Settings > General > Custom Theme**.

Full reference: https://www.refern.app/docs/extensions/llms-full (the
manifest in detail: https://www.refern.app/docs/extensions/manifest).
