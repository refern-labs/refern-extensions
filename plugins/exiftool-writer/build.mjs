import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, "dist");
const require = createRequire(import.meta.url);

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const PAGES = {
  "dialog": "Write Metadata",
  "inspector": "Raw ExifTool Tags",
  "sidebar": "Embedded metadata"
};

await build({
  absWorkingDir: here,
  entryPoints: Object.fromEntries(
    Object.keys(PAGES).map((page) => [page, `src/${page}.tsx`]),
  ),
  outdir: dist,
  bundle: true,
  splitting: true,
  format: "esm",
  platform: "browser",
  target: ["safari15"],
  jsx: "automatic",
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
  chunkNames: "chunks/[name]-[hash]",
  legalComments: "linked",
  logLevel: "warning",
});

const html = (title, script) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <link rel="stylesheet" href="./app.css" />
    <style>html, body, #root { height: 100%; background: transparent; }</style>
    ${script ? `<script type="module" src="./${script}"></script>` : ""}
  </head>
  <body class="font-sans text-xs text-on-background">
    <div id="root"></div>
  </body>
</html>
`;

for (const [page, title] of Object.entries(PAGES)) {
  writeFileSync(path.join(dist, `${page}.html`), html(title, `${page}.js`));
}
writeFileSync(path.join(dist, "index.html"), html("ExifTool Metadata Writer", null));
const { default: theme } = await import(
  pathToFileURL(require.resolve("@refern/plugin-sdk/tailwind-theme")).href
);
const own = await postcss([
  tailwindcss({ content: [path.join(here, "src", "*.{ts,tsx}")], theme }),
]).process("@tailwind utilities;\n", { from: undefined });
writeFileSync(
  path.join(dist, "app.css"),
  `${readFileSync(require.resolve("@refern/plugin-sdk/ui.css"), "utf8")}\n${own.css}`,
);
console.log("refern.exiftool-writer: built dist/");
