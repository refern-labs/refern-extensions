// Builds the Stock & Museum Archives dialog into dist/:
//   search.html, search.js (React and the SDK bundled: the frame loads
//   nothing from outside the package) and search.css (theme.css plus the
//   Tailwind classes of these sources and the bundled refern controls).
//
//   node plugins/stock-import/build.mjs
//
// In the refern repository the SDK is bundled from its sources, as
// `@refern/plugin-sdk` builds it, so no package needs to be built first. In
// the public repository (refern-labs/refern-extensions) packages/ does not
// exist: run `npm install` here and the build uses the published
// @refern/plugin-sdk from node_modules instead.
import {
  copyFileSync,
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

const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(dir, "../..");
const sdk = path.join(root, "packages/plugin-sdk");
const fromSource = existsSync(path.join(sdk, "src/index.ts"));
// theme.css and tailwind-theme.js: @refern/ui's, or the SDK's copies.
const ui = fromSource
  ? path.join(root, "packages/ui")
  : path.dirname(
      createRequire(import.meta.url).resolve("@refern/plugin-sdk/theme.css"),
    );
const dist = path.join(dir, "dist");

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const result = await build({
  absWorkingDir: dir,
  entryPoints: { search: "src/main.tsx" },
  outdir: "dist",
  bundle: true,
  format: "esm",
  platform: "browser",
  // refern's oldest supported WebView (Safari 15).
  target: ["safari15"],
  jsx: "automatic",
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
  alias: fromSource
    ? {
        "@refern/plugin-sdk/ui": path.join(sdk, "src/ui/index.ts"),
        "@refern/plugin-sdk": path.join(sdk, "src/index.ts"),
        "@lingui/react/macro": path.join(sdk, "build/linguiMacroShim.ts"),
      }
    : {},
  tsconfig: path.join(dir, "tsconfig.json"),
  metafile: true,
  // Third-party licenses (React, Base UI, Motion) in search.LEGAL.txt.
  legalComments: "linked",
  logLevel: "warning",
});

// Tailwind scans exactly the source files the bundle holds (and the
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
  pathToFileURL(path.join(ui, "tailwind-theme.js")).href
);
const css = await postcss([tailwindcss({ content, theme })]).process(
  "@tailwind base;\n@tailwind components;\n@tailwind utilities;\n:root:not([data-theme]){color-scheme:light dark;}\nhtml,body{background:transparent;}\n",
  { from: undefined },
);
// LF on every platform (a Windows checkout and the published SDK have CRLF).
writeFileSync(
  path.join(dist, "search.css"),
  `${readFileSync(path.join(ui, "theme.css"), "utf8").replace(/\r\n/g, "\n")}\n${css.css}`,
);
copyFileSync(path.join(dir, "search.html"), path.join(dist, "search.html"));

const bytes = Object.values(result.metafile.outputs).reduce(
  (sum, output) => sum + output.bytes,
  0,
);
console.log(
  `stock-import: dist/search.js and search.css, ${(bytes / 1024).toFixed(0)} KiB of script`,
);
