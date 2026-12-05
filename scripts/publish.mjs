// Uploads the output of build-index to the download host's bucket, then
// tells the landing site and Discord.
//
//   node scripts/publish.mjs --from build --target s3://refern-extensions
//   node scripts/publish.mjs --from build --target <folder>      (dry run)
//
// Order: packages, README copies, images, and `plugins/index.json` last, so
// the index never names a file that is not there. A package key is never
// overwritten: the same bytes are skipped, other bytes stop the publish
// before the index changes. With VIRUSTOTAL_API_KEY set, a package new to
// the bucket is scanned first and a flagged one stops the publish.
// Then it calls LANDING_DEPLOY_HOOK_URL (POST) and, with
// DISCORD_EXTENSIONS_WEBHOOK_URL set, posts each new or updated extension.
// S3 settings: see openTarget in lib.mjs.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { flags, openTarget, scanPackage } from "./lib.mjs";

const SITE = "https://www.refern.app/extensions";

/** Plain text in one inline code span (as the API's report alert does). */
const quoted = (text, length) =>
  `\`${
    String(text ?? "")
      .replace(/[`\s]+/g, " ")
      .trim()
      .slice(0, length) || "-"
  }\``;

// The download Worker sets the Cache-Control header browsers get
// (infra/online-service/downloads/worker.mjs); this table only keeps the
// stored value in step with it.
const TYPES = {
  ".refernplugin": [
    "application/octet-stream",
    "public, max-age=31536000, immutable",
  ],
  ".md": ["text/markdown; charset=utf-8", "public, max-age=3600"],
  ".png": ["image/png", "public, max-age=300"],
  ".webp": ["image/webp", "public, max-age=300"],
  ".jpg": ["image/jpeg", "public, max-age=300"],
  ".json": ["application/json; charset=utf-8", "public, max-age=300"],
};

function filesUnder(dir, prefix = "") {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const key = prefix ? `${prefix}/${name}` : name;
    if (statSync(full).isDirectory()) out.push(...filesUnder(full, key));
    else out.push([key, full]);
  }
  return out;
}

const rank = (key) =>
  key === "plugins/index.json"
    ? 3
    : key.endsWith(".refernplugin")
      ? 0
      : key.endsWith(".md")
        ? 1
        : 2;

export async function publish({ from, target, log = console.log }) {
  const bucket = openTarget(target);
  const files = filesUnder(path.resolve(from))
    .filter(([key]) => key.startsWith("plugins/"))
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]));
  if (!files.some(([key]) => key === "plugins/index.json"))
    throw new Error(`${from} has no plugins/index.json; run build-index first`);

  // Packages first: refuse the whole publish before anything changes.
  const uploads = [];
  for (const [key, file] of files) {
    const bytes = readFileSync(file);
    const existing = await bucket.get(key);
    if (existing && existing.equals(bytes)) continue;
    if (existing && key.endsWith(".refernplugin"))
      throw new Error(
        `${key} is in the bucket with other bytes; a package is never overwritten`,
      );
    if (!existing && key.endsWith(".refernplugin")) {
      const scan = await scanPackage(bytes, path.basename(key));
      if (scan.state === "malicious" || scan.state === "suspicious")
        throw new Error(
          `${key}: VirusTotal ${scan.detail}; nothing was published`,
        );
      if (scan.state !== "skipped") log(`VirusTotal ${key}: ${scan.detail}`);
    }
    uploads.push([key, bytes]);
  }
  const previous = await bucket.get("plugins/index.json");
  for (const [key, bytes] of uploads) {
    const [type, cache] = TYPES[path.extname(key)] ?? [
      "application/octet-stream",
      "public, max-age=300",
    ];
    await bucket.put(key, bytes, type, cache);
    log(`uploaded ${key}`);
  }
  log(`${uploads.length} file(s) uploaded to ${bucket.describe}`);

  const index = JSON.parse(
    readFileSync(path.join(from, "plugins/index.json"), "utf8"),
  );
  const before = new Map(
    (previous ? JSON.parse(previous.toString("utf8")).plugins : []).map((p) => [
      p.id,
      p.versions[0]?.version,
    ]),
  );
  const changed = index.plugins.filter(
    (p) => before.get(p.id) !== p.versions[0]?.version,
  );

  if (process.env.LANDING_DEPLOY_HOOK_URL) {
    const response = await fetch(process.env.LANDING_DEPLOY_HOOK_URL, {
      method: "POST",
    });
    log(`landing deploy hook: HTTP ${response.status}`);
    if (!response.ok) process.exitCode = 1;
  }
  if (process.env.DISCORD_EXTENSIONS_WEBHOOK_URL)
    for (const plugin of changed) {
      const version = plugin.versions[0].version;
      // The author writes the name, author and description: each goes in a
      // code span, so no Markdown or masked link renders in the channel.
      const content = `${before.has(plugin.id) ? "Updated" : "New extension"}: ${quoted(plugin.name, 64)} ${version} by ${quoted(plugin.author, 64)}\n${quoted(plugin.description, 400)}\n<${SITE}/${plugin.id}>`;
      const response = await fetch(process.env.DISCORD_EXTENSIONS_WEBHOOK_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          content: content.slice(0, 2000),
          allowed_mentions: { parse: [] },
        }),
      });
      log(`Discord ${plugin.id} ${version}: HTTP ${response.status}`);
    }
  return {
    uploaded: uploads.map(([key]) => key),
    changed: changed.map((p) => p.id),
  };
}

async function main() {
  const args = flags(process.argv.slice(2));
  if (!args.from || !args.target)
    throw new Error("--from and --target are required");
  await publish({ from: args.from, target: args.target });
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main();
