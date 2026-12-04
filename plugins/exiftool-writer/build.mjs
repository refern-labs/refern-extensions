// Builds the plugin into dist/ (the folder the manifest names):
//   - index.html, dialog.html, inspector.html, sidebar.html: one page per
//     surface; each loads its module script and app.css by relative URL,
//     which the plugin scheme's CSP allows.
//   - *.js: ESM bundles with React and @refern/plugin-sdk (from its
//     sources, Lingui macros resolved to English as the SDK's build does),
//     with shared chunks so the pages share one `refern` client.
//   - app.css: the SDK's ui.css (theme tokens and the controls' classes,
//     from the SDK's build) plus the Tailwind classes of this plugin's
//     sources.
//
//   node plugins/exiftool-writer/build.mjs
//
// In the public repository (refern-labs/refern-extensions) packages/ does
// not exist: run `npm install` here and the build uses the published
// @refern/plugin-sdk from node_modules (its modules and ui.css) instead.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, "dist");
const sdk = path.resolve(here, "../../packages/plugin-sdk");
const fromSource = existsSync(path.join(sdk, "src", "index.ts"));
const sdkDist = fromSource
  ? path.join(sdk, "dist")
  : path.dirname(
      createRequire(import.meta.url).resolve("@refern/plugin-sdk/ui.css"),
    );

// The SDK's modules and ui.css (no declarations needed here).
if (fromSource)
  execFileSync(process.execPath, [path.join(sdk, "build", "build.mjs")], {
    stdio: "inherit",
  });

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const pages = {
  dialog: "Write Metadata",
  inspector: "Raw ExifTool Tags",
  sidebar: "Embedded metadata",
};

// In the refern repository, the SDK from its sources, compiled as its own
// build compiles them (Lingui macros resolved to English). Elsewhere, the
// published package's modules from node_modules.
const sdkEntries = {
  "@refern/plugin-sdk": path.join(sdk, "src", "index.ts"),
  "@refern/plugin-sdk/ui": path.join(sdk, "src", "ui", "index.ts"),
};

await build({
  absWorkingDir: here,
  entryPoints: Object.fromEntries(
    Object.keys(pages).map((page) => [page, `src/${page}.tsx`]),
  ),
  outdir: dist,
  bundle: true,
  splitting: true,
  format: "esm",
  platform: "browser",
  // refern's oldest supported WebView (Safari 15).
  target: ["safari15"],
  jsx: "automatic",
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
  alias: fromSource
    ? { "@lingui/react/macro": path.join(sdk, "build", "linguiMacroShim.ts") }
    : {},
  tsconfig: path.join(fromSource ? sdk : here, "tsconfig.json"),
  chunkNames: "chunks/[name]-[hash]",
  legalComments: "linked",
  logLevel: "warning",
  plugins: fromSource
    ? [
        {
          name: "plugin-sdk",
          setup(b) {
            b.onResolve({ filter: /^@refern\/plugin-sdk(\/ui)?$/ }, (args) => ({
              path: sdkEntries[args.path],
            }));
          },
        },
      ]
    : [],
});

const html = (title, script) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <link rel="stylesheet" href="app.css" />
    <style>html, body, #root { height: 100%; background: transparent; }</style>
    ${script ? `<script type="module" src="${script}"></script>` : ""}
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>
`;

for (const [page, title] of Object.entries(pages))
  writeFileSync(path.join(dist, `${page}.html`), html(title, `${page}.js`));
// The manifest's `entry`. Every command of this plugin opens a dialog panel
// of the same id, so the hidden entry frame never has work to do.
writeFileSync(path.join(dist, "index.html"), html("ExifTool Metadata Writer"));

const { default: theme } = await import(
  pathToFileURL(path.join(sdkDist, "tailwind-theme.js")).href
);
const own = await postcss([
  tailwindcss({ content: [path.join(here, "src", "*.tsx")], theme }),
]).process("@tailwind utilities;\n", { from: undefined });
// LF on every platform (a Windows checkout and the published SDK have CRLF).
writeFileSync(
  path.join(dist, "app.css"),
  `${readFileSync(path.join(sdkDist, "ui.css"), "utf8").replace(/\r\n/g, "\n")}\n${own.css}`,
);
console.log("refern.exiftool-writer: built dist/");
