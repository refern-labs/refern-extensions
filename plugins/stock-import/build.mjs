import {
  copyFileSync,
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
const dist = path.join(dir, "dist");
const require = createRequire(import.meta.url);

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

await build({
  absWorkingDir: dir,
  entryPoints: { search: "src/main.tsx" },
  outdir: "dist",
  bundle: true,
  format: "esm",
  platform: "browser",
  target: ["safari15"],
  jsx: "automatic",
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
  legalComments: "linked",
  logLevel: "warning",
});

const { default: theme } = await import(
  pathToFileURL(require.resolve("@refern/plugin-sdk/tailwind-theme")).href
);
const own = await postcss([
  tailwindcss({ content: [path.join(dir, "src", "*.{ts,tsx}")], theme }),
]).process("@tailwind utilities;\n", { from: undefined });
writeFileSync(
  path.join(dist, "search.css"),
  `${readFileSync(require.resolve("@refern/plugin-sdk/ui.css"), "utf8")}\n${own.css}`,
);
copyFileSync(path.join(dir, "search.html"), path.join(dist, "search.html"));
console.log("refern.stock-import: built dist/");
