// Shared helpers of the registry scripts. Plain Node 20, no dependencies:
// the package checks come from `refern-cli plugin check-entry` (@refern/cli),
// so the registry runs exactly the checks an author runs.
import { execFile } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { promisify } from "node:util";

/** The public registry repository. */
export const REGISTRY_REPO =
  process.env.GITHUB_REPOSITORY || "refern-labs/refern-extensions";
/** First-party allow list: may use `refern.` IDs and change any entry. */
export const MAINTAINERS = ["jaks024"];
/** The registry bot (a GitHub App); it may only open version bumps. */
export const BOTS = ["refern-registry[bot]"];
/** Where refern serves the index and the packages (contract 12.2). */
export const DOWNLOAD_BASE = "https://dl.refern.app/plugins";
export const INDEX_URL = `${DOWNLOAD_BASE}/index.json`;
export const MAX_NOTES = 2000;

export const sha256 = (bytes) =>
  createHash("sha256").update(bytes).digest("hex");
export const sameLogin = (a, b) => a.toLowerCase() === b.toLowerCase();
export const utcSeconds = (date) =>
  new Date(date).toISOString().replace(/\.\d{3}Z$/, "Z");
export const capNotes = (text) => {
  const notes = (text ?? "").replace(/\r\n/g, "\n").trim();
  return notes.length > MAX_NOTES
    ? `${notes.slice(0, MAX_NOTES - 3)}...`
    : notes;
};

export function readJson(file, fallback) {
  if (fallback !== undefined && !existsSync(file)) return fallback;
  return JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, ""));
}

export function writeJson(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

/** Command-line flags: `--name value`, repeated flags as lists, `--flag`. */
export function flags(argv, { lists = [], booleans = [] } = {}) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument ${arg}`);
    const name = arg.slice(2);
    if (booleans.includes(name)) {
      out[name] = true;
      continue;
    }
    const value = argv[++i];
    if (value === undefined) throw new Error(`--${name} needs a value`);
    if (lists.includes(name)) (out[name] ??= []).push(value);
    else out[name] = value;
  }
  return out;
}

export function compareVersions(a, b) {
  const [coreA, preA] = a.split("-", 2);
  const [coreB, preB] = b.split("-", 2);
  const pa = coreA.split(".").map(Number);
  const pb = coreB.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  if (preA === preB) return 0;
  if (preA === undefined) return 1;
  if (preB === undefined) return -1;
  return preA < preB ? -1 : 1;
}

export const VERSION_KEYS = [
  "version",
  "asset",
  "sha256",
  "bytes",
  "minAppVersion",
  "apiVersion",
  "permissions",
  "publishedAt",
  "notes",
];

/** The permissions `after` adds to `before`. */
export function grownPermissions(before, after) {
  const grown = [];
  for (const key of ["scopes", "network", "managedTools"])
    for (const value of after[key] ?? [])
      if (!(before[key] ?? []).includes(value)) grown.push(`${key}: ${value}`);
  if (after.includeNsfw && !before.includeNsfw) grown.push("includeNsfw");
  return grown;
}

/** The registry folders that hold an entry.json, sorted. */
export function entryIds(registry) {
  if (!existsSync(registry)) return [];
  return readdirSync(registry)
    .filter((name) => existsSync(path.join(registry, name, "entry.json")))
    .sort();
}

// ---- refern-cli ----

/**
 * How to run refern-cli: `REFERN_CLI` names its entry file (dist/bin.js, or
 * src/bin.ts in the refern repository), else the installed @refern/cli.
 */
function cliCommand() {
  const entry =
    process.env.REFERN_CLI ||
    createRequire(path.join(process.cwd(), "package.json")).resolve(
      "@refern/cli/dist/bin.js",
    );
  return entry.endsWith(".ts")
    ? [process.execPath, ["--import", "tsx", entry]]
    : [process.execPath, [entry]];
}

const run = promisify(execFile);

/** `refern-cli plugin check-entry <dir> --json ...`: the parsed report. */
export async function checkEntry(dir, args = []) {
  const [command, prefix] = cliCommand();
  try {
    const { stdout } = await run(
      command,
      [...prefix, "plugin", "check-entry", dir, "--json", ...args],
      { maxBuffer: 64 * 1024 * 1024 },
    );
    return JSON.parse(stdout);
  } catch (error) {
    // Exit code 1 is a failed check; its report is still on stdout.
    if (error.code === 1 && error.stdout) return JSON.parse(error.stdout);
    throw new Error(`refern-cli failed: ${error.stderr || error.message}`);
  }
}

// ---- HTTP ----

export async function getBytes(url, headers = {}) {
  const response = await fetch(url, {
    headers: { "user-agent": "refern-registry", ...headers },
  });
  if (!response.ok) {
    const error = new Error(`GET ${url}: HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return Buffer.from(await response.arrayBuffer());
}

/** GitHub's REST API (`GITHUB_API_URL`, `GITHUB_TOKEN`, as in Actions). */
export async function github(method, route, body) {
  const base = (process.env.GITHUB_API_URL || "https://api.github.com").replace(
    /\/$/,
    "",
  );
  const headers = {
    accept: "application/vnd.github+json",
    "user-agent": "refern-registry",
    "x-github-api-version": "2022-11-28",
  };
  if (process.env.GITHUB_TOKEN)
    headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${base}${route}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const error = new Error(
      `GitHub ${method} ${route}: HTTP ${response.status} ${data?.message ?? ""}`,
    );
    error.status = response.status;
    throw error;
  }
  return data;
}

/** A release asset through the API (works for any public repository). */
export function downloadAsset(apiUrl) {
  return getBytes(apiUrl, {
    accept: "application/octet-stream",
    ...(process.env.GITHUB_TOKEN
      ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` }
      : {}),
  });
}

// ---- VirusTotal (only when VIRUSTOTAL_API_KEY is set) ----

/**
 * Looks the package up by hash and uploads it when VirusTotal has not seen
 * it. Returns { state: "clean" | "malicious" | "suspicious" | "pending" |
 * "skipped", detail }.
 */
export async function scanPackage(bytes, name) {
  const key = process.env.VIRUSTOTAL_API_KEY;
  if (!key)
    return { state: "skipped", detail: "VIRUSTOTAL_API_KEY is not set" };
  const api = "https://www.virustotal.com/api/v3";
  const headers = { "x-apikey": key };
  const verdict = (stats) =>
    stats.malicious > 0
      ? { state: "malicious", detail: `${stats.malicious} engines flag it` }
      : stats.suspicious > 0
        ? {
            state: "suspicious",
            detail: `${stats.suspicious} engines find it suspicious`,
          }
        : { state: "clean", detail: "no engine flags it" };
  const hash = sha256(bytes);
  const known = await fetch(`${api}/files/${hash}`, { headers });
  if (known.ok)
    return verdict((await known.json()).data.attributes.last_analysis_stats);
  if (known.status !== 404)
    return {
      state: "pending",
      detail: `VirusTotal answered HTTP ${known.status}`,
    };
  const form = new FormData();
  form.append("file", new Blob([bytes]), name);
  const upload = await fetch(`${api}/files`, {
    method: "POST",
    headers,
    body: form,
  });
  if (!upload.ok)
    return {
      state: "pending",
      detail: `upload answered HTTP ${upload.status}`,
    };
  const analysis = (await upload.json()).data.id;
  for (let i = 0; i < 20; i++) {
    await new Promise((resolve) => setTimeout(resolve, 15_000));
    const result = await fetch(`${api}/analyses/${analysis}`, { headers });
    if (!result.ok) continue;
    const data = (await result.json()).data.attributes;
    if (data.status === "completed") return verdict(data.stats);
  }
  return { state: "pending", detail: "the scan did not finish in 5 minutes" };
}

// ---- Storage: a local folder or an S3 API bucket (Cloudflare R2) ----

const encodeKey = (key) =>
  key
    .split("/")
    .map((part) =>
      encodeURIComponent(part).replace(
        /[!'()*]/g,
        (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
      ),
    )
    .join("/");

const hmac = (key, text) => createHmac("sha256", key).update(text).digest();

/**
 * A bucket over the S3 API with path-style addresses and Signature V4.
 * `S3_ENDPOINT` (R2: https://<account>.r2.cloudflarestorage.com), `S3_REGION`
 * (R2: auto), `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`.
 */
export function s3Bucket(bucket) {
  const endpoint = (process.env.S3_ENDPOINT || "").replace(/\/$/, "");
  const region = process.env.S3_REGION || "auto";
  const id = process.env.AWS_ACCESS_KEY_ID;
  const secret = process.env.AWS_SECRET_ACCESS_KEY;
  if (!endpoint || !id || !secret)
    throw new Error(
      "S3_ENDPOINT, AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY are required",
    );

  async function request(method, key, body, extraHeaders = {}) {
    const url = new URL(
      `${endpoint}/${bucket}${key ? `/${encodeKey(key)}` : ""}`,
    );
    const amzDate = new Date().toISOString().replace(/[-:]|\.\d{3}/g, "");
    const day = amzDate.slice(0, 8);
    const payloadHash = sha256(body ?? Buffer.alloc(0));
    const headers = {
      host: url.host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      ...extraHeaders,
    };
    const names = Object.keys(headers)
      .map((h) => h.toLowerCase())
      .sort();
    const canonical = [
      method,
      url.pathname,
      "",
      ...names.map((h) => `${h}:${String(headers[h]).trim()}`),
      "",
      names.join(";"),
      payloadHash,
    ].join("\n");
    const scope = `${day}/${region}/s3/aws4_request`;
    const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonical)].join(
      "\n",
    );
    const signingKey = hmac(
      hmac(hmac(hmac(`AWS4${secret}`, day), region), "s3"),
      "aws4_request",
    );
    const signature = createHmac("sha256", signingKey)
      .update(toSign)
      .digest("hex");
    const { host: _host, ...sent } = headers;
    return fetch(url, {
      method,
      body,
      headers: {
        ...sent,
        authorization: `AWS4-HMAC-SHA256 Credential=${id}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}`,
      },
    });
  }

  return {
    describe: `s3://${bucket} at ${endpoint}`,
    async get(key) {
      const response = await request("GET", key);
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`GET ${key}: HTTP ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    },
    async put(key, bytes, contentType, cacheControl) {
      const response = await request("PUT", key, bytes, {
        "content-type": contentType,
        "cache-control": cacheControl,
      });
      if (!response.ok)
        throw new Error(
          `PUT ${key}: HTTP ${response.status} ${await response.text()}`,
        );
    },
    request,
  };
}

/** A local folder that stands in for the bucket, for a dry run. */
export function folderBucket(dir) {
  return {
    describe: path.resolve(dir),
    async get(key) {
      const file = path.join(dir, ...key.split("/"));
      return existsSync(file) ? readFileSync(file) : null;
    },
    async put(key, bytes) {
      const file = path.join(dir, ...key.split("/"));
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, bytes);
    },
  };
}

/** `s3://<bucket>` or a folder. */
export const openTarget = (target) =>
  target.startsWith("s3://")
    ? s3Bucket(target.slice(5).replace(/\/$/, ""))
    : folderBucket(target);
