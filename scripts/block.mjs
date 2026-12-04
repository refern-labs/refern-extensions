// Blocks an extension or removes a listing (docs/extensions/publishing.md).
//
//   node scripts/block.mjs --registry registry --id <id> --reason <text>
//     [--action block|remove|both] [--version <v>]... [--sha256 <hash>]...
//     [--date YYYY-MM-DD]
//
// block: adds a kill-list entry. With no --version and no --sha256 it blocks
//   every version of the ID. The app turns a blocked extension off at its
//   next index read (at start and every 24 hours).
// remove: moves the listing to removed.json and deletes registry/<id>/. The
//   ID is never listed again. Installed copies keep working unless blocked.
// The publish workflow then rebuilds and uploads the index.
import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { flags, readJson, writeJson } from "./lib.mjs";

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)+$/;
const SEMVER = /^\d{1,5}\.\d{1,5}\.\d{1,5}(?:-[0-9A-Za-z.-]{1,32})?$/;

export function block({
  registry,
  id,
  reason,
  action = "block",
  versions = [],
  hashes = [],
  date,
}) {
  if (!ID.test(id ?? "")) throw new Error(`"${id}" is not an extension ID`);
  if (!reason?.trim())
    throw new Error(
      "--reason is required: it is shown to users and in the registry",
    );
  if (!["block", "remove", "both"].includes(action))
    throw new Error("--action is block, remove or both");
  for (const v of versions)
    if (!SEMVER.test(v)) throw new Error(`"${v}" is not a version`);
  for (const h of hashes)
    if (!/^[0-9a-f]{64}$/.test(h)) throw new Error(`"${h}" is not a SHA-256`);
  const day = date ?? new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("--date is YYYY-MM-DD");
  const done = [];

  // Running the same block or remove again changes nothing and says so, so
  // the workflow commits only a real change.
  const what = `${id}${versions.length ? ` ${versions.join(", ")}` : ""}${hashes.length ? ` (${hashes.length} hash(es))` : ""}${versions.length || hashes.length ? "" : ", every version"}`;
  if (action !== "remove") {
    const file = path.join(registry, "kill-list.json");
    const list = readJson(file, { entries: [] });
    const same = (a = [], b = []) =>
      a.length === b.length && [...a].sort().join() === [...b].sort().join();
    if (
      list.entries.some(
        (e) =>
          e.id === id && same(e.versions, versions) && same(e.sha256, hashes),
      )
    ) {
      done.push(`already blocked: ${what}`);
    } else {
      list.entries.push({
        id,
        ...(versions.length ? { versions } : {}),
        ...(hashes.length ? { sha256: hashes } : {}),
        reason: reason.trim(),
        date: day,
      });
      writeJson(file, list);
      done.push(`blocked ${what}`);
    }
  }
  if (action !== "block") {
    const folder = path.join(registry, id);
    const file = path.join(registry, "removed.json");
    const list = readJson(file, { entries: [] });
    const removed = list.entries.some((e) => e.id === id);
    if (!existsSync(path.join(folder, "entry.json"))) {
      if (!removed) throw new Error(`${id} is not listed`);
      done.push(`already removed: ${id}`);
    } else {
      if (!removed) list.entries.push({ id, reason: reason.trim(), date: day });
      writeJson(file, list);
      rmSync(folder, { recursive: true, force: true });
      done.push(`removed ${id} from the directory`);
    }
  }
  return done;
}

function main() {
  const args = flags(process.argv.slice(2), { lists: ["version", "sha256"] });
  if (!args.registry) throw new Error("--registry is required");
  const done = block({
    registry: path.resolve(args.registry),
    id: args.id,
    reason: args.reason,
    action: args.action,
    versions: (args.version ?? [])
      .flatMap((v) => v.split(","))
      .map((v) => v.trim())
      .filter(Boolean),
    hashes: (args.sha256 ?? [])
      .flatMap((v) => v.split(","))
      .map((v) => v.trim())
      .filter(Boolean),
    date: args.date,
  });
  for (const line of done) console.log(line);
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main();
