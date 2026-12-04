// Builds the directory from `registry/`, as the files the download host
// (dl.refern.app) serves and the app and the website read:
//
//   <out>/plugins/index.json
//   <out>/plugins/<id>/<version>/<id>-<version>.refernplugin
//   <out>/plugins/<id>/<version>/README.md
//   <out>/plugins/<id>/assets/icon.png, screenshot-<n>.<png|webp|jpg>
//
//   node scripts/build-index.mjs --registry registry --out build
//     [--packages <dir>] [--mirror <url>] [--generated-at <time>]
//
// Each version's package comes from `--packages` (files named
// <id>-<version>.refernplugin), else from the mirror (dl.refern.app, where
// publish copied it), else from the GitHub release. Every version passes
// `refern-cli plugin check-entry` before it is listed. A newest version that
// fails leaves its extension out and the script exits 2; an earlier version
// that fails is left out with a warning. A blocked version (kill list) is
// left out, and an extension with no version left is not listed. The kill
// list and the removed list are always in the index.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkEntry,
  DOWNLOAD_BASE,
  entryIds,
  flags,
  getBytes,
  readJson,
  sha256,
  utcSeconds,
  writeJson,
} from "./lib.mjs";

const packageName = (id, version) => `${id}-${version}.refernplugin`;

/** The package bytes of one version, checked against its pin. */
async function fetchPackage(id, version, options) {
  const name = packageName(id, version.version);
  const sources = [];
  if (options.packages)
    sources.push(["file", path.join(options.packages, name)]);
  if (options.mirror)
    sources.push(["url", `${options.mirror}/${id}/${version.version}/${name}`]);
  sources.push(["url", version.asset]);
  const tried = [];
  for (const [kind, where] of sources) {
    try {
      if (kind === "file" && !existsSync(where)) continue;
      const bytes =
        kind === "file" ? readFileSync(where) : await getBytes(where);
      if (sha256(bytes) === version.sha256) return bytes;
      tried.push(`${where}: other bytes than the pin`);
    } catch (error) {
      tried.push(error.message);
    }
  }
  throw new Error(`no copy of ${name} matches its pin (${tried.join("; ")})`);
}

const permissionsOf = (p) => ({
  scopes: p.scopes,
  includeNsfw: p.includeNsfw,
  network: p.network,
  managedTools: p.managedTools,
});

export async function buildIndex(options) {
  const registry = path.resolve(options.registry);
  const out = path.resolve(options.out);
  const errors = [];
  const warnings = [];
  const plugins = [];
  const kill = readJson(path.join(registry, "kill-list.json"), { entries: [] });
  const removed = readJson(path.join(registry, "removed.json"), {
    entries: [],
  });
  const blocked = (id, v) =>
    kill.entries.some(
      (e) =>
        e.id === id &&
        ((!e.versions?.length && !e.sha256?.length) ||
          e.versions?.includes(v.version) ||
          e.sha256?.includes(v.sha256)),
    );
  const work = mkdtempSync(path.join(tmpdir(), "refern-index-"));
  try {
    for (const id of entryIds(registry)) {
      const dir = path.join(registry, id);
      const entry = readJson(path.join(dir, "entry.json"));
      const versions = [];
      let listing = null;
      for (const version of [entry, ...(entry.versions ?? [])]) {
        // A blocked version is left out; the newest one left is the listing.
        if (blocked(id, version)) continue;
        const newest = listing === null;
        const where = `${id} ${version.version}`;
        let bytes;
        try {
          bytes = await fetchPackage(id, version, options);
        } catch (error) {
          (newest ? errors : warnings).push(`${where}: ${error.message}`);
          if (newest) break;
          continue;
        }
        const file = path.join(work, packageName(id, version.version));
        writeFileSync(file, bytes);
        const report = await checkEntry(dir, [
          "--package",
          file,
          "--version",
          version.version,
        ]);
        if (!report.ok) {
          (newest ? errors : warnings).push(
            ...report.errors.map((e) => `${where}: ${e}`),
          );
          if (newest) break;
          continue;
        }
        if (newest) listing = report.listing;
        const folder = path.join(out, "plugins", id, version.version);
        mkdirSync(folder, { recursive: true });
        copyFileSync(file, path.join(folder, packageName(id, version.version)));
        if (report.readme !== null)
          writeFileSync(path.join(folder, "README.md"), report.readme);
        versions.push({
          version: version.version,
          minAppVersion: version.minAppVersion,
          apiVersion: version.apiVersion,
          package: packageName(id, version.version),
          sha256: version.sha256,
          bytes: version.bytes,
          publishedAt: version.publishedAt,
          notes: version.notes,
          permissions: permissionsOf(version.permissions),
        });
      }
      if (!listing) continue;

      const assets = path.join(out, "plugins", id, "assets");
      mkdirSync(assets, { recursive: true });
      const screenshots = [];
      for (const name of readdirSync(dir).sort((a, b) =>
        a.localeCompare(b, "en", { numeric: true }),
      )) {
        if (name === "entry.json") continue;
        copyFileSync(path.join(dir, name), path.join(assets, name));
        if (name.startsWith("screenshot-")) screenshots.push(`assets/${name}`);
      }
      plugins.push({
        id,
        name: listing.name,
        author: listing.author,
        description: listing.description,
        kind: listing.kind,
        official: entry.official === true,
        builtin: entry.builtin === true,
        repo: entry.repo,
        homepage: listing.homepage,
        fundingUrl: listing.fundingUrl,
        supportUrl: entry.supportUrl,
        license: entry.license,
        payment: entry.payment,
        categories: entry.categories,
        tags: entry.tags,
        formats: listing.formats,
        icon: "assets/icon.png",
        screenshots,
        createdAt: entry.createdAt,
        updatedAt: versions[0].publishedAt,
        versions,
      });
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }

  const index = {
    schemaVersion: 1,
    generatedAt: options.generatedAt ?? utcSeconds(new Date()),
    plugins,
    killList: {
      entries: kill.entries.map((e) => ({
        id: e.id,
        ...(e.versions?.length ? { versions: e.versions } : {}),
        ...(e.sha256?.length ? { sha256: e.sha256 } : {}),
        reason: e.reason,
        date: e.date,
      })),
    },
    removed: removed.entries.map((e) => ({
      id: e.id,
      reason: e.reason,
      date: e.date,
    })),
  };
  writeJson(path.join(out, "plugins", "index.json"), index);
  return { index, errors, warnings };
}

async function main() {
  const args = flags(process.argv.slice(2));
  if (!args.registry || !args.out)
    throw new Error("--registry and --out are required");
  const { index, errors, warnings } = await buildIndex({
    registry: args.registry,
    out: args.out,
    packages: args.packages,
    mirror: args.mirror === "none" ? undefined : (args.mirror ?? DOWNLOAD_BASE),
    generatedAt: args["generated-at"],
  });
  for (const w of warnings) console.warn(`warning  ${w}`);
  for (const e of errors) console.error(`error    ${e}`);
  console.log(
    `index.json: ${index.plugins.length} extensions, ${index.killList.entries.length} blocked, ${index.removed.length} removed.`,
  );
  process.exitCode = errors.length ? 2 : 0;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main();
