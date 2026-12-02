# Starter Theme

A refern theme (Tier 1): data only, no code. It holds a dark palette, a
light palette and one font. refern shows the dark palette when the app is
set to Dark and the light palette when it is set to Light.

| File                                 | What it is                                                    |
| ------------------------------------ | ------------------------------------------------------------- |
| `manifest.json`                      | The package: id, name, version, and the theme files it holds  |
| `theme-dark.json`                    | The dark palette (`"base": "dark"`)                           |
| `theme-light.json`                   | The light palette (`"base": "light"`)                         |
| `fonts/SchibstedGrotesk-Regular.ttf` | An optional font (SIL Open Font License, see `fonts/OFL.txt`) |

## Try it in refern

1. In refern, open **Settings > Extensions** and select **Load Developer
   Folder...**. Choose this folder and confirm.
2. Open **Settings > General**. In **Custom Theme**, choose **Starter
   Theme**. Switch between Light and Dark to see both palettes.
3. Edit a color and save. To see the change, choose **Built-in** in
   **Custom Theme**, then choose **Starter Theme** again (or restart
   refern). refern reads the theme files from this folder each time.

## Make it yours

1. Change `id` in `manifest.json` to your own reverse-domain id, such as
   `yourname.ocean-theme` (lowercase letters, digits, `-` and `.`).
2. Change `name`, `author` and `description`.
3. Edit the colors. Each color is three channels from 0 to 255 separated by
   spaces: `"30 33 40"`. Hex values, `rgb()`, CSS or `url()` are refused.
4. Validate and pack (needs Node 20 or later):

   ```sh
   npx @refern/cli plugin validate .
   npx @refern/cli plugin pack .
   ```

   `pack` writes `<id>-<version>.refernplugin`. Share that file; people
   install it with **Settings > Extensions > Install from File...**.

## Rules the validator checks

- `background`, `surface`, `on-background` and `on-surface` are required.
- Text must reach a contrast of at least 4.5:1 (WCAG AA): `on-background` on
  `background`, and `on-surface` on `surface`. A lower value is an error.
  `muted` below 4.5:1 is a warning.
- Also keep 4.5:1 for each `on-*` color on its colored button (`on-primary`
  on `primary`, and so on) and for `on-surface` and `muted` on
  `surface-elevated` and `surface-raised`. The first-party themes hold all
  of these pairs.
- Allowed color tokens: `primary`, `secondary`, `accent`, `neutral`, `info`,
  `success`, `warning`, `danger`, `favourite`, `rating`, `focus-ring`,
  `drop`, `drop-fill`, `background`, `surface`, `surface-elevated`,
  `surface-raised`, `border`, `shadow`, `on-primary`, `on-secondary`,
  `on-accent`, `on-neutral`, `on-background`, `muted`, `on-surface`,
  `on-danger`, `on-warning`, `on-info`, `on-success`. Leave a token out to
  keep refern's own value for it.

## The font is optional

`fonts` sets at most one `sans` and one `serif` font. `file` is a `.ttf`,
`.otf`, `.woff` or `.woff2` file in this package, with a path from the
package's top folder. Keep the theme JSON files at the top of the package so
that path is the same for the app and the CLI.

To keep refern's own fonts, delete the `fonts` list from both theme files
and delete the `fonts/` folder. Ship only fonts whose license allows it, and
keep the license file next to the font.

## Optional shell background image

Each theme JSON file may also set `backgroundImage` to draw an image behind the
outer window frame (top bar, sidebars and frame gutter) while keeping the main
content viewport solid `surface`:

```json
"backgroundImage": {
  "file": "images/backdrop.webp",
  "opacity": 0.5,
  "blur": 0,
  "fit": "cover",
  "position": "center"
}
```

`file` must be a relative `.png`, `.jpg`, `.jpeg`, `.webp` or `.avif` path
inside the package (at most 16 MiB). `opacity` is `0.05` to `1` (default
`0.45`), `blur` is `0` to `64` pixels (default `0`), `fit` is `"cover"`,
`"contain"` or `"repeat"`, and `position` is `"center"`, `"top"`, `"bottom"`,
`"left"` or `"right"`.

More: the refern extension docs, "Themes" in the manifest reference.
