// Builds the Pie Menu plugin into dist/ (the manifest names dist/*.html):
//   - one ESM bundle per page, with React, the SDK client and the refern
//     desktop controls inside (the frame loads nothing from outside the
//     package; its CSP allows only the package's own files);
//   - app.css: the theme tokens plus the Tailwind classes the bundles use;
//   - one HTML file per page, loading ./app.css and ./<page>.js.
// Run: node plugins/pie-menu/build.mjs
//
// In the refern repository the SDK is bundled from its sources in
// packages/plugin-sdk. In the public repository (refern-labs/refern-extensions)
// that folder does not exist: run `npm install` here and the build uses the
// published @refern/plugin-sdk from node_modules instead.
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

const PAGES = {
  radial: "Pie Menu",
  configure: "Pie Menu Slices",
};

const dir = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(dir, "../..");
const sdk = path.join(repo, "packages/plugin-sdk");
const fromSource = existsSync(path.join(sdk, "src/index.ts"));
const dist = path.join(dir, "dist");
const require = createRequire(
  path.join(fromSource ? sdk : dir, "package.json"),
);
// theme.css and tailwind-theme.js: @refern/ui's, or the SDK's copies.
const uiRoot = path.dirname(
  require.resolve(
    fromSource ? "@refern/ui/theme.css" : "@refern/plugin-sdk/theme.css",
  ),
);

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const result = await build({
  absWorkingDir: dir,
  entryPoints: Object.fromEntries(
    Object.keys(PAGES).map((page) => [page, `src/${page}.tsx`]),
  ),
  outdir: "dist",
  bundle: true,
  splitting: true,
  format: "esm",
  platform: "browser",
  // refern's oldest supported WebView (Safari 15).
  target: ["safari15"],
  jsx: "automatic",
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
  // The SDK from its source, as its own build bundles it: plugin frames
  // have no refern catalogs, so the controls' Lingui macros become English.
  // Outside the repository, @refern/ui/motion's values come from the
  // published SDK's ui entry, which re-exports them.
  alias: fromSource
    ? {
        "@refern/plugin-sdk/ui": path.join(sdk, "src/ui/index.ts"),
        "@refern/plugin-sdk": path.join(sdk, "src/index.ts"),
        "@lingui/react/macro": path.join(sdk, "build/linguiMacroShim.ts"),
      }
    : { "@refern/ui/motion": "@refern/plugin-sdk/ui" },
  nodePaths: fromSource ? [path.join(repo, "node_modules")] : [],
  chunkNames: "chunks/[name]-[hash]",
  metafile: true,
  legalComments: "linked",
  logLevel: "warning",
});

// Tailwind scans exactly the source files the bundles hold (and the
// published SDK's files, which hold the controls' classes).
const content = Object.keys(result.metafile.inputs)
  .map((input) => path.resolve(dir, input))
  .filter(
    (file) =>
      /\.(tsx?|jsx?)$/.test(file) &&
      (!file.includes(`${path.sep}node_modules${path.sep}`) ||
        (!fromSource &&
          file.includes(`${path.sep}@refern${path.sep}plugin-sdk${path.sep}`))),
  );
const { default: theme } = await import(
  pathToFileURL(path.join(uiRoot, "tailwind-theme.js")).href
);
const css = await postcss([tailwindcss({ content, theme })]).process(
  "@tailwind base;\n@tailwind components;\n@tailwind utilities;\n:root:not([data-theme]){color-scheme:light dark;}\nhtml,body{background:transparent;}\n",
  { from: undefined },
);
// LF on every platform (a Windows checkout and the published SDK have CRLF).
writeFileSync(
  path.join(dist, "app.css"),
  `${readFileSync(path.join(uiRoot, "theme.css"), "utf8").replace(/\r\n/g, "\n")}\n${css.css}`,
);

for (const [page, title] of Object.entries(PAGES))
  writeFileSync(
    path.join(dist, `${page}.html`),
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${title}</title>
    <link rel="stylesheet" href="./app.css" />
    <script type="module" src="./${page}.js"></script>
  </head>
  <body class="font-sans text-xs text-on-background">
    <div id="root"></div>
  </body>
</html>
`,
  );

console.log(
  `refern.pie-menu: ${Object.keys(result.metafile.outputs).length} files, ${content.length} sources scanned for app.css`,
);
