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

<!-- registry:start: written by refern's export script -->
## Extension directory (`registry/`)

The [refern extension directory](https://www.refern.app/extensions) is built
from `registry/`. Each listed extension has one folder. An author adds or
changes only that folder, in one pull request.

```
registry/
  <id>/
    entry.json            a pinned pointer to a GitHub release, and the listing facts
    icon.png              256 x 256 PNG
    screenshot-<n>.png    1 to 6 images (.png, .webp or .jpg), 1600 x 1000, each at most 500 KB
  entry.schema.json       the schema of entry.json
  kill-list.json          blocked IDs, versions and hashes, each with a reason and a date
  removed.json            removed listings with reasons; a removed ID is never listed again
```

To submit an extension, read the
[publishing guide](./docs/extensions/publishing.md) and the
[developer policy](./docs/extensions/developer-policy.md). In short:

1. Publish a GitHub release with the file from `refern-cli plugin pack`
   (the starter templates have a release workflow that does this on a tag).
2. Fork this repository and run
   `npx @refern/cli plugin submit <your plugin folder> --registry registry --release <owner/repo@tag> --category <name>`.
3. Open the pull request and fill in the template.

After the first listing, publish a GitHub release for each new version.
The registry finds it within 3 hours and opens the update itself.

### `entry.json`

| Key                                          | Meaning                                                                                                                          |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                         | The manifest ID, equal to the folder name. `refern.` is reserved.                                                                |
| `repo`                                       | The public GitHub repository of the source, `owner/name`.                                                                        |
| `owners`                                     | GitHub logins that may change the entry, besides the owner of `repo`.                                                            |
| `version`, `asset`, `sha256`, `bytes`        | The listed version: its release asset in `repo`, and the SHA-256 and size of that file.                                          |
| `minAppVersion`, `apiVersion`, `permissions` | Copied from the package's manifest. `permissions` is a pin: the package must ask for exactly these.                              |
| `publishedAt`, `notes`                       | The release date and release notes (at most 2000 characters).                                                                    |
| `categories`                                 | 1 to 3 of `import`, `export`, `search`, `tagging`, `metadata`, `canvas`, `viewer`, `productivity`, `themes`, `formats`, `other`. |
| `tags`                                       | Up to 8 lowercase words.                                                                                                         |
| `license`                                    | The SPDX ID of an OSI-approved license, the one GitHub detects in `repo`.                                                        |
| `payment`                                    | `free`, or `needs-paid-service` when the extension needs a paid account of another service.                                      |
| `supportUrl`                                 | Where users report bugs, usually the issue tracker.                                                                              |
| `official`, `builtin`                        | refern's own extensions only.                                                                                                    |
| `createdAt`                                  | When the extension was first listed.                                                                                             |
| `versions`                                   | Earlier versions, newest first, with the same keys as the listed version.                                                        |

The name, author, description, homepage and `fundingUrl` come from the
package's `manifest.json`, so the listing always matches the package.

### Checks

Every pull request runs the Validate workflow. It fails when:

- the pull request changes a file outside its own `registry/<id>/` folder;
- the author is not the owner of `repo` and not in `owners`;
- the package is not the pinned file (SHA-256, size), its manifest is not
  valid, it holds an unsafe path, a decoder imports anything, a page loads
  anything from outside the package, a theme has text below a 4.5:1
  contrast, or it asks for other permissions than the pin;
- the asset is not a release asset of `repo`;
- the ID is taken, removed, one edit away from a listed ID, or under
  `refern.`; or the name is one edit away from a listed name;
- the version is not higher than the listed one;
- the license is not OSI-approved or not the one in `repo`;
- the package has no `README.md`;
- the images do not have the sizes above.

A new listing, a permission increase and an ownership change also wait for
a maintainer. `npx @refern/cli plugin check-entry registry/<id>` runs the
same package and listing checks on your computer.

### Scripts and workflows

| Script                      | Workflow                                                              | What it does                                                                                                                                     |
| --------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `scripts/check-pr.mjs`      | Validate (`pull_request_target`: base scripts, read-only, no secrets) | The checks above.                                                                                                                                |
| `scripts/build-index.mjs`   | Publish                                                               | Builds `plugins/index.json`, the packages, the README copies and the images.                                                                     |
| `scripts/publish.mjs`       | Publish (push to `main`, daily, by hand)                              | Uploads them to `dl.refern.app` (never overwrites a package), then rebuilds the site.                                                            |
| `scripts/find-releases.mjs` | Find releases (every 3 hours)                                         | Opens a pull request for each new release. It merges on its own when the checks pass, the permissions did not grow and the release is in `repo`. |
| `scripts/block.mjs`         | Block (by hand)                                                       | Adds a kill-list entry or removes a listing, then publishes.                                                                                     |

Settings:

- The `registry-publish` environment holds `R2_ENDPOINT`,
  `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and optionally
  `LANDING_DEPLOY_HOOK_URL` and `DISCORD_EXTENSIONS_WEBHOOK_URL`. Publish
  writes to the R2 bucket `refern-extensions` (keys under `plugins/`), which
  holds only the directory. The R2 key must be an Object Read and Write key
  for the bucket `refern-extensions` only, so it can never reach the app
  installers in another bucket.
- The `registry-bot` environment holds the registry bot, a GitHub App named
  `refern-registry` (its login `refern-registry[bot]` is in
  `scripts/lib.mjs`): the variable `REGISTRY_BOT_APP_ID` and the secret
  `REGISTRY_BOT_PRIVATE_KEY`. It needs contents and pull requests write,
  and may push to `main` past branch protection (for Block).
- `VIRUSTOTAL_API_KEY`, optional, is a repository secret. Publish scans each
  package new to the bucket, and Find releases scans each new release. The
  Validate workflow has no secrets, so it never scans.
- The repository variable `REFERN_APP_VERSION`, when set, is the newest
  refern version a `minAppVersion` may name.
- Allow `pull_request_target` for the Validate workflow. GitHub blocks that
  event on a public repository by default, and Validate then does not start
  (`startup_failure`). Add a repository Actions policy that allows it for
  `.github/workflows/validate.yml` only (Settings, Actions, General).
- Branch protection or a ruleset on `main`: require the Validate check
  (the job `check`), allow automatic merge, and turn on "Dismiss stale pull
  request approvals when new commits are pushed" and "Require approval of
  the most recent reviewable push". These two cover a push made just before
  a maintainer adds the label. They act only when the rule also requires
  one approving review, and that review then holds the bot's `automerge`
  pull requests too, until someone approves them. Choose one: approve the
  bot's updates by hand, or leave the review off and rely on the label (a
  push removes it, so it never covers a later commit; only a push in the
  moments before the label is added is not covered). Create the labels
  `maintainer-approved`, `automerge` and `needs-review`.
- A maintainer approves a new listing, a permission increase or an
  ownership change with the label `maintainer-approved`. Each Validate run
  reads the labels the pull request has, so a later label does not undo the
  approval. A new push removes the label: look at the new commits, then add
  it again. Maintainers are listed in `scripts/lib.mjs`.
<!-- registry:end -->

## License

MIT. See [`LICENSE`](./LICENSE).
