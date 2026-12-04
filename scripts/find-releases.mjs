// Finds new releases of listed extensions and proposes each as a pull
// request, so authors only publish a GitHub release.
//
//   node scripts/find-releases.mjs --registry registry [--only <id>] [--dry-run]
//
// For each listed extension (built-ins excepted: they come from refern's
// own repository), it reads the releases of the pinned repository and takes
// the highest version above the listed one that is not a draft or a
// prerelease and has the asset `<id>-<version>.refernplugin`. It updates
// entry.json (the new pin, the release notes capped at 2000 characters, the
// listed version moved into `versions`) and runs `refern-cli plugin
// check-entry`. The pull request is marked for automatic merge only when
// the checks pass, the permissions did not grow and the asset is in the
// pinned repository; otherwise it waits for a maintainer.
//
// --dry-run writes the new entry.json into --registry and opens nothing.
// Otherwise it needs GITHUB_TOKEN with contents and pull-requests write on
// the registry (a GitHub App token, so the pull request runs the checks).
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  capNotes,
  checkEntry,
  compareVersions,
  downloadAsset,
  entryIds,
  flags,
  github,
  grownPermissions,
  readJson,
  REGISTRY_REPO,
  scanPackage,
  sha256,
  utcSeconds,
  VERSION_KEYS,
  writeJson,
} from "./lib.mjs";

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SEMVER = "\\d{1,5}\\.\\d{1,5}\\.\\d{1,5}(?:-[0-9A-Za-z.-]{1,32})?";

/** The highest release above `current` with a package asset, or null. */
function newestRelease(id, current, releases) {
  const pattern = new RegExp(`^${escape(id)}-(${SEMVER})\\.refernplugin$`);
  let best = null;
  for (const release of releases) {
    if (release.draft || release.prerelease) continue;
    for (const asset of release.assets ?? []) {
      const match = pattern.exec(asset.name);
      if (!match || compareVersions(match[1], current) <= 0) continue;
      if (!best || compareVersions(match[1], best.version) > 0)
        best = { version: match[1], release, asset };
    }
  }
  return best;
}

async function openPullRequest(id, found, entry, outcome) {
  const branch = `bump/${id}-${found.version}`;
  const main = await github(
    "GET",
    `/repos/${REGISTRY_REPO}/git/ref/heads/main`,
  );
  await github("POST", `/repos/${REGISTRY_REPO}/git/refs`, {
    ref: `refs/heads/${branch}`,
    sha: main.object.sha,
  });
  const file = `registry/${id}/entry.json`;
  const existing = await github(
    "GET",
    `/repos/${REGISTRY_REPO}/contents/${file}?ref=main`,
  );
  await github("PUT", `/repos/${REGISTRY_REPO}/contents/${file}`, {
    message: `Update ${id} to ${found.version}`,
    content: Buffer.from(`${JSON.stringify(entry, null, 2)}\n`).toString(
      "base64",
    ),
    sha: existing.sha,
    branch,
  });
  const lines = [
    `Release: ${found.release.html_url}`,
    "",
    outcome.automerge
      ? "The checks pass, the permissions did not grow and the release is in the pinned repository, so this merges on its own when the required checks pass."
      : "A maintainer reviews this update:",
    ...outcome.reasons.map((r) => `- ${r}`),
  ];
  const pull = await github("POST", `/repos/${REGISTRY_REPO}/pulls`, {
    title: `Update ${id} to ${found.version}`,
    head: branch,
    base: "main",
    body: lines.join("\n"),
  });
  await github("POST", `/repos/${REGISTRY_REPO}/issues/${pull.number}/labels`, {
    labels: [outcome.automerge ? "automerge" : "needs-review"],
  });
  if (outcome.automerge) {
    const answer = await github("POST", "/graphql", {
      query:
        "mutation($id: ID!) { enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: SQUASH }) { clientMutationId } }",
      variables: { id: pull.node_id },
    });
    if (answer?.errors?.length)
      throw new Error(
        `automatic merge of #${pull.number}: ${answer.errors.map((e) => e.message).join("; ")}`,
      );
  }
  return pull.html_url;
}

export async function findReleases({
  registry,
  only,
  dryRun,
  log = console.log,
}) {
  const results = [];
  const work = mkdtempSync(path.join(tmpdir(), "refern-releases-"));
  try {
    for (const id of entryIds(registry)) {
      if (only && id !== only) continue;
      const file = path.join(registry, id, "entry.json");
      const entry = readJson(file);
      if (entry.builtin) continue;
      let releases;
      try {
        releases = await github(
          "GET",
          `/repos/${entry.repo}/releases?per_page=20`,
        );
      } catch (error) {
        log(`${id}: ${error.message}`);
        results.push({ id, state: "error", detail: error.message });
        continue;
      }
      const found = newestRelease(id, entry.version, releases);
      if (!found) continue;
      const branch = `bump/${id}-${found.version}`;
      if (!dryRun) {
        try {
          await github(
            "GET",
            `/repos/${REGISTRY_REPO}/git/ref/heads/${branch}`,
          );
          log(`${id} ${found.version}: proposed already (${branch})`);
          results.push({
            id,
            version: found.version,
            state: "proposed-already",
          });
          continue;
        } catch (error) {
          if (error.status !== 404) throw error;
        }
      }

      const bytes = await downloadAsset(found.asset.url);
      const packageFile = path.join(work, found.asset.name);
      writeFileSync(packageFile, bytes);
      const listed = Object.fromEntries(
        VERSION_KEYS.map((key) => [key, entry[key]]),
      );
      const next = {
        ...entry,
        version: found.version,
        asset: found.asset.browser_download_url,
        sha256: sha256(bytes),
        bytes: bytes.length,
        publishedAt: utcSeconds(found.release.published_at ?? new Date()),
        notes: capNotes(found.release.body),
        versions: [listed, ...entry.versions],
      };
      // First pass reads what the new manifest asks for; the second checks
      // the entry with that pin.
      writeJson(file, next);
      const first = await checkEntry(path.dirname(file), [
        "--package",
        packageFile,
      ]);
      if (first.asked) Object.assign(next, first.asked);
      writeJson(file, next);
      const report = await checkEntry(path.dirname(file), [
        "--package",
        packageFile,
      ]);

      const reasons = [];
      if (!report.ok) reasons.push(...report.errors.map((e) => `Check: ${e}`));
      const grown = grownPermissions(entry.permissions, next.permissions);
      if (grown.length)
        reasons.push(`The permissions grow: ${grown.join(", ")}.`);
      if (
        !next.asset
          .toLowerCase()
          .startsWith(
            `https://github.com/${entry.repo.toLowerCase()}/releases/download/`,
          )
      )
        reasons.push(`The asset is not in ${entry.repo}.`);
      const scan = await scanPackage(bytes, found.asset.name);
      if (scan.state !== "clean" && scan.state !== "skipped")
        reasons.push(`VirusTotal: ${scan.detail}.`);
      const outcome = { automerge: reasons.length === 0, reasons };

      let url = null;
      if (dryRun)
        log(
          `${id} ${found.version}: ${outcome.automerge ? "would merge on its own" : `needs review (${reasons.join(" ")})`}`,
        );
      else {
        writeJson(file, entry);
        url = await openPullRequest(id, found, next, outcome);
        log(
          `${id} ${found.version}: ${url}${outcome.automerge ? " (automatic merge)" : " (needs review)"}`,
        );
      }
      results.push({
        id,
        version: found.version,
        state: "found",
        automerge: outcome.automerge,
        reasons,
        url,
      });
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return results;
}

async function main() {
  const args = flags(process.argv.slice(2), { booleans: ["dry-run"] });
  if (!args.registry) throw new Error("--registry is required");
  const results = await findReleases({
    registry: path.resolve(args.registry),
    only: args.only,
    dryRun: Boolean(args["dry-run"]),
  });
  console.log(JSON.stringify(results, null, 2));
  if (results.some((r) => r.state === "error")) process.exitCode = 1;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main();
