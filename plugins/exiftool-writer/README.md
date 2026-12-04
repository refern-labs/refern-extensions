# ExifTool Metadata Writer (`refern.exiftool-writer`)

The first-party extension that writes refern's metadata into files with the
ExifTool that refern manages. It never runs a program or sees a path: it
names items and fields, and refern does the rest.

| Surface                                                                                                                             | Page             | What it does                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Item and folder menus, commands (a key in Settings > Shortcuts): **Write Metadata to Files...**, **Export Copies with Metadata...** | `dialog.html`    | Counts the files (a folder with its subfolders), picks fields, writes in place (asking first) or exports copies, shows progress with **Stop** and a summary |
| Metadata sidebar (one file)                                                                                                         | `sidebar.html`   | **Sync metadata to file**, and a link to the inspector                                                                                                      |
| **Inspect All Raw ExifTool Tags...**                                                                                                | `inspector.html` | Every tag ExifTool reads (`-j -G1 -s`, at most 256 KB), grouped and searchable                                                                              |

Writes go in batches of 10 files, so progress moves and **Stop** ends the run
after the current batch. Writing into more than 20 files always asks first;
20 or fewer ask until the user ticks "Don't ask again" (kept in the plugin's
storage) or turns off `confirmInPlaceUnder20`. `autoWriteOnEdit` runs in
refern itself, not in these pages.

## Build

```sh
node plugins/exiftool-writer/build.mjs                 # dist/ (not committed)
npx tsc -p plugins/exiftool-writer/tsconfig.json       # type check
```

In the refern repository the build compiles `@refern/plugin-sdk` from its
sources. Elsewhere it uses the published package: run `npm install` in
this folder first. Either way it takes `ui.css` from the SDK's own build.
