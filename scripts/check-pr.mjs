// Checks a pull request to the registry (docs/extensions/publishing.md).
//
//   node scripts/check-pr.mjs --base <base checkout>/registry
//     --head <pull request checkout>/registry --changed <file> --author <login>
//     [--index <file|url>] [--app-version <v>] [--summary <file>] [--approved]
//
// `--changed` is a file with the changed paths, one per line, relative to
// the repository root (`git diff --name-only base...head`). The script reads
// the pull request as data and never runs its code.
//
// Result: `fail`, `review` (a maintainer must look: a new listing, grown
// permissions, an ownership change) or `pass`. `fail` exits 1. `review`
// exits 1 too until a maintainer approves: the Validate workflow passes
// --approved when the pull request has the label `maintainer-approved`. A
// new push removes the label, so an approval covers only the commits a
// maintainer saw. It writes a summary an author can act on to `--summary`
// or $GITHUB_STEP_SUMMARY, and `result=<result>` to $GITHUB_OUTPUT.
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BOTS,
  checkEntry,
  compareVersions,
  flags,
  downloadAsset,
  github,
  grownPermissions,
  INDEX_URL,
  MAINTAINERS,
  readJson,
  sameLogin,
  scanPackage,
  VERSION_KEYS,
} from "./lib.mjs";

const LISTING_KEYS = [
  "repo",
  "owners",
  "categories",
  "tags",
  "license",
  "payment",
  "supportUrl",
  "official",
  "builtin",
  "createdAt",
];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const pick = (entry, keys) =>
  Object.fromEntries(keys.map((k) => [k, entry[k]]));

export async function checkPullRequest(options) {
  const failures = [];
  const reviews = [];
  const notes = [];
  const done = (id) => ({
    id,
    result: failures.length ? "fail" : reviews.length ? "review" : "pass",
    failures,
    reviews,
    notes,
  });

  // 1. One folder: registry/<id>/<file>, nothing else.
  const changed = options.changed.map((p) => p.trim()).filter(Boolean);
  if (changed.length === 0) failures.push("The pull request changes no file.");
  const ids = new Set();
  for (const file of changed) {
    const match = /^registry\/([^/]+)\/([^/]+)$/.exec(file);
    if (!match || match[1].startsWith("."))
      failures.push(
        `\`${file}\` is outside \`registry/<id>/\`. A submission changes only its own folder.`,
      );
    else ids.add(match[1]);
  }
  if (ids.size > 1)
    failures.push(
      `The pull request changes ${[...ids].join(", ")}. Open one pull request per extension.`,
    );
  if (failures.length || ids.size !== 1) return done(null);
  const [id] = ids;
  const baseFile = path.join(options.base, id, "entry.json");
  const headDir = path.join(options.head, id);
  const base = existsSync(baseFile) ? readJson(baseFile) : null;
  if (!existsSync(path.join(headDir, "entry.json"))) {
    failures.push(
      `The pull request deletes \`registry/${id}\`. A maintainer removes a listing with the block workflow.`,
    );
    return done(id);
  }
  let head;
  try {
    head = readJson(path.join(headDir, "entry.json"));
  } catch (error) {
    failures.push(
      `\`registry/${id}/entry.json\` is not valid JSON: ${error.message}`,
    );
    return done(id);
  }

  // 2. Who may change it.
  const author = options.author;
  const isMaintainer = MAINTAINERS.some((m) => sameLogin(m, author));
  const isBot = BOTS.some((b) => sameLogin(b, author));
  const owners = base ?? head;
  const repoOwner =
    typeof owners.repo === "string" ? owners.repo.split("/")[0] : "";
  const isOwner =
    sameLogin(repoOwner, author) ||
    (Array.isArray(owners.owners) &&
      owners.owners.some((o) => sameLogin(o, author)));
  if (id.startsWith("refern.") || head.official || head.builtin) {
    if (!isMaintainer)
      failures.push(
        `Only refern's maintainers may change \`${id}\`: IDs under \`refern.\` and official listings are first-party.`,
      );
  } else if (isBot) {
    const listingSame =
      base && same(pick(base, LISTING_KEYS), pick(head, LISTING_KEYS));
    if (
      !base ||
      !listingSame ||
      changed.some((f) => !f.endsWith("/entry.json"))
    )
      failures.push(
        "The registry bot may only change the version of a listed extension.",
      );
  } else if (!isOwner && !isMaintainer)
    failures.push(
      `@${author} is not an owner of \`${id}\`. The owner of \`${owners.repo}\`${base ? " or a login in its `owners`" : ""} opens this pull request.`,
    );
  if (base && (!same(base.repo, head.repo) || !same(base.owners, head.owners)))
    reviews.push(
      "The repository or the owners change. A maintainer checks that an existing owner agrees (developer policy, ownership).",
    );
  if (!base)
    reviews.push(
      "This is a new listing. A maintainer looks at it once for spam and misleading text.",
    );
  if (isMaintainer && !isOwner && base && !id.startsWith("refern."))
    reviews.push("A maintainer changes another author's listing.");

  // 3. The package, through the API: the asset must be a published release
  // asset of the pinned repository.
  const args = [];
  let packageBytes = null;
  const asset =
    typeof head.asset === "string" && typeof head.repo === "string"
      ? /^https:\/\/github\.com\/([^/]+\/[^/]+)\/releases\/download\/([^/]+)\/([^/]+)$/.exec(
          head.asset,
        )
      : null;
  if (!asset || !sameLogin(asset[1], head.repo))
    failures.push(`\`asset\` is not a release asset of \`${head.repo}\`.`);
  else
    try {
      const tag = decodeURIComponent(asset[2]);
      const name = decodeURIComponent(asset[3]);
      const release = await github(
        "GET",
        `/repos/${head.repo}/releases/tags/${encodeURIComponent(tag)}`,
      );
      const found = release.draft
        ? null
        : release.assets.find((a) => a.name === name);
      if (!found)
        failures.push(
          `The release ${tag} of \`${head.repo}\` has no published asset ${name}.`,
        );
      else {
        packageBytes = await downloadAsset(found.url);
        const file = path.join(
          mkdtempSync(path.join(tmpdir(), "refern-pr-")),
          name,
        );
        writeFileSync(file, packageBytes);
        args.push("--package", file);
      }
    } catch (error) {
      failures.push(
        `The release asset could not be read from GitHub (${error.message}).`,
      );
    }

  // 4. The checks every author runs: refern-cli plugin check-entry.
  if (options.index) args.push("--index", options.index);
  if (options.appVersion) args.push("--app-version", options.appVersion);
  const report = await checkEntry(headDir, args);
  for (const error of report.errors) failures.push(error);
  for (const warning of report.warnings) notes.push(warning);
  if (!report.errors.length && report.listing)
    notes.push(
      `${report.listing.name} ${report.version} by ${report.listing.author}: package and listing checks pass.`,
    );

  // 5. Versions: a new build is a higher version; history stays as it was.
  if (base && typeof head.version === "string") {
    const order = compareVersions(head.version, base.version);
    if (order < 0)
      failures.push(
        `The version ${head.version} is lower than the listed ${base.version}.`,
      );
    else if (order === 0) {
      if (!same(pick(base, VERSION_KEYS), pick(head, VERSION_KEYS)))
        failures.push(
          `${head.version} is listed already. Release a new build under a higher version.`,
        );
      if (!same(base.versions, head.versions))
        failures.push("Earlier versions cannot change.");
    } else {
      const expected = [pick(base, VERSION_KEYS), ...base.versions];
      if (!same(expected, head.versions))
        failures.push(
          "Keep the listed version and the earlier ones in `versions`, newest first, unchanged.",
        );
      const grown = grownPermissions(base.permissions, head.permissions ?? {});
      if (grown.length)
        reviews.push(
          `The permissions grow (${grown.join(", ")}). A maintainer approves a permission increase.`,
        );
    }
  }

  // 6. GitHub: the repository is public, and its license is the entry's.
  if (typeof head.repo === "string")
    try {
      const repo = await github("GET", `/repos/${head.repo}`);
      if (repo.private)
        failures.push(
          `\`${head.repo}\` is private. The source must be public.`,
        );
      const detected = repo.license?.spdx_id;
      if (!detected || detected === "NOASSERTION")
        failures.push(
          `GitHub detects no license in \`${head.repo}\`. Add a LICENSE file with an OSI license.`,
        );
      else if (detected !== head.license)
        failures.push(
          `GitHub detects ${detected} in \`${head.repo}\`, the entry says ${head.license}.`,
        );
      if (repo.archived) notes.push(`\`${head.repo}\` is archived.`);
    } catch (error) {
      notes.push(
        `The repository was not checked on GitHub (${error.message}).`,
      );
    }

  // 7. VirusTotal, when a key is set (never on pull request runs).
  if (process.env.VIRUSTOTAL_API_KEY && packageBytes && !failures.length) {
    const scan = await scanPackage(packageBytes, path.basename(head.asset));
    if (scan.state === "malicious")
      failures.push(`VirusTotal: ${scan.detail}.`);
    else if (scan.state !== "clean")
      reviews.push(`VirusTotal: ${scan.detail}.`);
    else notes.push(`VirusTotal: ${scan.detail}.`);
  }
  return done(id);
}

export function summary(result, approved = false) {
  const title = {
    fail: "The checks failed. Fix the items below and push again.",
    review: approved
      ? "The checks pass, and a maintainer approved the items below."
      : "The checks pass. A maintainer reviews the items below, then approves with the label maintainer-approved.",
    pass: "The checks pass.",
  }[result.result];
  const lines = [
    `## Extension directory: ${result.id ?? "pull request"}`,
    "",
    `**${title}**`,
    "",
  ];
  const list = (heading, items) => {
    if (!items.length) return;
    lines.push(`### ${heading}`, "", ...items.map((item) => `- ${item}`), "");
  };
  list("Errors", result.failures);
  list("For a maintainer", result.reviews);
  list("Notes", result.notes);
  lines.push(
    "Run `npx @refern/cli plugin check-entry registry/<id>` to repeat the package checks on your computer. Rules: docs/extensions/publishing.md and docs/extensions/developer-policy.md.",
  );
  return `${lines.join("\n")}\n`;
}

async function main() {
  const args = flags(process.argv.slice(2), { booleans: ["approved"] });
  for (const name of ["base", "head", "changed", "author"])
    if (!args[name]) throw new Error(`--${name} is required`);
  const result = await checkPullRequest({
    base: path.resolve(args.base),
    head: path.resolve(args.head),
    changed: readFileSync(args.changed, "utf8").split(/\r?\n/),
    author: args.author,
    index: args.index === "none" ? undefined : (args.index ?? INDEX_URL),
    appVersion: args["app-version"],
  });
  const approved = Boolean(args.approved);
  const text = summary(result, approved);
  process.stdout.write(text);
  const target = args.summary ?? process.env.GITHUB_STEP_SUMMARY;
  if (target) (args.summary ? writeFileSync : appendFileSync)(target, text);
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `result=${result.result}\n`);
  process.exitCode =
    result.result === "fail" || (result.result === "review" && !approved)
      ? 1
      : 0;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main();
