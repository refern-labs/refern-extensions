// Builds the decoder: `cargo build` for wasm32-unknown-unknown, then copies
// the module to decoder.wasm (the file manifest.json names).
//
//   node build.mjs                       build with your default Rust
//   node build.mjs --toolchain 1.90.0    build with that rustup toolchain
//
// Needs Rust 1.90 or later and the target:
//   rustup target add wasm32-unknown-unknown
import { execFileSync } from "node:child_process";
import { copyFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const dir = path.dirname(fileURLToPath(import.meta.url));
const { values } = parseArgs({ options: { toolchain: { type: "string" } } });
const target = "wasm32-unknown-unknown";

const cargoToml = readFileSync(path.join(dir, "Cargo.toml"), "utf8");
const crate = /^name\s*=\s*"([^"]+)"/m.exec(cargoToml)?.[1];
if (!crate) throw new Error("No package name in Cargo.toml.");

execFileSync(
  "cargo",
  [
    ...(values.toolchain ? [`+${values.toolchain}`] : []),
    "build",
    "--release",
    "--target",
    target,
  ],
  { cwd: dir, stdio: "inherit" },
);
const built = path.join(
  dir,
  "target",
  target,
  "release",
  `${crate.replace(/-/g, "_")}.wasm`,
);
copyFileSync(built, path.join(dir, "decoder.wasm"));
console.log(`decoder.wasm: built from ${path.relative(dir, built)}`);
