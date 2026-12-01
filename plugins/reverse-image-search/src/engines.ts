// The search engines this plugin asks over `refern.net.fetch` (the host
// checks each host against the manifest's `permissions.network`). Each one
// turns the upload into a list of matches; nothing here touches the library.
import { refern } from "@refern/plugin-sdk";

export type EngineId = "saucenao" | "iqdb" | "ascii2d" | "tracemoe";

export interface Match {
  /** Unique in one search. */
  key: string;
  engine: EngineId;
  /** 0 to 100. */
  similarity: number;
  title: string | null;
  creator: string | null;
  /** The page the image came from (https). */
  sourceUrl: string | null;
  /** The full image, when known (https); only then can it be imported. */
  imageUrl: string | null;
  width: number | null;
  height: number | null;
  /** A small preview on a host this plugin may fetch. */
  thumbnailUrl: string | null;
  /** The site's name, for `sourceName`. */
  site: string | null;
}

export const ENGINES: { id: EngineId; name: string }[] = [
  { id: "saucenao", name: "SauceNAO" },
  { id: "iqdb", name: "IQDB" },
  { id: "ascii2d", name: "ascii2d" },
  { id: "tracemoe", name: "trace.moe" },
];

export const engineName = (id: EngineId) =>
  ENGINES.find((engine) => engine.id === id)?.name ?? id;

/** The image to search with: JPEG bytes and the size they show. */
export interface Query {
  bytes: ArrayBuffer;
  /** The item's https web address, for engines that search by address. */
  sourceUrl: string | null;
}

export class EngineError extends Error {}

const https = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const text = value.startsWith("//") ? `https:${value}` : value;
  try {
    const url = new URL(text);
    if (url.protocol === "http:") url.protocol = "https:";
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
};

const IMAGE_PATH = /\.(jpe?g|png|webp|gif|avif|bmp)(?:$|[?#])/i;
/** True for an address that names an image file, not a page. */
export const isImageUrl = (url: string | null) =>
  !!url && IMAGE_PATH.test(new URL(url).pathname);

const asText = (value: unknown): string | null => {
  if (Array.isArray(value)) value = value.filter(Boolean).join(", ");
  return typeof value === "string" && value.trim() ? value.trim() : null;
};

const decoder = new TextDecoder();

/**
 * An engine's result page, only to read. Its `on...` attributes are removed
 * first: the frame's CSP refuses them anyway, and each refusal is a console
 * error.
 */
const parseHtml = (html: string) =>
  new DOMParser().parseFromString(
    html.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, ""),
    "text/html",
  );

/** A multipart/form-data body: the file and any plain fields. */
function multipart(
  fields: Record<string, string>,
  file: { name: string; field: string; type: string; bytes: ArrayBuffer },
): { body: ArrayBuffer; contentType: string } {
  const boundary = `----refern${Math.random().toString(16).slice(2)}`;
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  for (const [name, value] of Object.entries(fields))
    parts.push(
      encoder.encode(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
      ),
    );
  parts.push(
    encoder.encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`,
    ),
    new Uint8Array(file.bytes),
    encoder.encode(`\r\n--${boundary}--\r\n`),
  );
  const body = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    body.set(part, offset);
    offset += part.length;
  }
  return {
    body: body.buffer,
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

async function post(
  url: string,
  body: ArrayBuffer,
  contentType: string,
): Promise<{ status: number; text: string }> {
  const response = await refern.net.fetch(url, {
    method: "POST",
    headers: { "Content-Type": contentType, Accept: "*/*" },
    body,
  });
  return { status: response.status, text: decoder.decode(response.body) };
}

// ---------------------------------------------------------------------------
// SauceNAO (JSON API; an API key raises the daily limit)
// ---------------------------------------------------------------------------

/** Booru post ids SauceNAO names, which `resolve.ts` turns into files. */
const SAUCENAO_POSTS: [string, (id: string) => string][] = [
  ["danbooru_id", (id) => `https://danbooru.donmai.us/posts/${id}`],
  ["yandere_id", (id) => `https://yande.re/post/show/${id}`],
  ["konachan_id", (id) => `https://konachan.com/post/show/${id}`],
];

async function saucenao(query: Query, apiKey: string | null): Promise<Match[]> {
  const params = new URLSearchParams({
    output_type: "2",
    numres: "8",
    db: "999",
  });
  if (apiKey) params.set("api_key", apiKey);
  const { body, contentType } = multipart(
    {},
    {
      name: "image.jpg",
      field: "file",
      type: "image/jpeg",
      bytes: query.bytes,
    },
  );
  const response = await post(
    `https://saucenao.com/search.php?${params}`,
    body,
    contentType,
  );
  if (response.status === 429)
    throw new EngineError(
      "SauceNAO's search limit is reached. Try later, or add an API key in Settings, Extensions.",
    );
  if (response.status === 403)
    throw new EngineError(
      apiKey
        ? "SauceNAO refused the API key. Check it in Settings."
        : "SauceNAO refused the search without an API key. Add a free key in Settings, Extensions.",
    );
  let json: {
    header?: { status?: number; message?: string };
    results?: {
      header?: Record<string, unknown>;
      data?: Record<string, unknown>;
    }[];
  };
  try {
    json = JSON.parse(response.text);
  } catch {
    throw new EngineError(`SauceNAO answered ${response.status}.`);
  }
  if ((json.header?.status ?? 0) < 0)
    throw new EngineError(
      `SauceNAO: ${asText(json.header?.message)?.replace(/<[^>]+>/g, "") ?? "the search failed"}`,
    );
  return (json.results ?? []).map((result, index) => {
    const header = result.header ?? {};
    const data = result.data ?? {};
    const urls = Array.isArray(data.ext_urls)
      ? data.ext_urls.map(https).filter((u): u is string => !!u)
      : [];
    let sourceUrl = urls[0] ?? https(data.source);
    for (const [field, page] of SAUCENAO_POSTS) {
      const id = data[field];
      if (typeof id === "number" || typeof id === "string") {
        sourceUrl = page(String(id));
        break;
      }
    }
    const direct = [...urls, https(data.source)].find((u) => isImageUrl(u));
    return {
      key: `saucenao:${index}`,
      engine: "saucenao" as const,
      similarity: Number(header.similarity) || 0,
      title: asText(data.title) ?? asText(data.material),
      creator:
        asText(data.member_name) ??
        asText(data.creator) ??
        asText(data.author_name) ??
        asText(data.artist),
      sourceUrl,
      imageUrl: direct ?? null,
      width: null,
      height: null,
      thumbnailUrl: null,
      site:
        asText(header.index_name)
          ?.replace(/^Index #\d+:\s*/, "")
          .replace(/\s*-.*$/, "") ?? null,
    };
  });
}

// ---------------------------------------------------------------------------
// IQDB (HTML; gives each match's size)
// ---------------------------------------------------------------------------

async function iqdb(query: Query): Promise<Match[]> {
  const { body, contentType } = multipart(
    { MAX_FILE_SIZE: "8388608" },
    {
      name: "image.jpg",
      field: "file",
      type: "image/jpeg",
      bytes: query.bytes,
    },
  );
  const response = await post("https://iqdb.org/", body, contentType);
  if (response.status !== 200)
    throw new EngineError(`IQDB answered ${response.status}.`);
  const doc = parseHtml(response.text);
  const matches: Match[] = [];
  doc.querySelectorAll("#pages > div table").forEach((table, index) => {
    const heading = table.querySelector("th")?.textContent?.trim() ?? "";
    if (/your image|no relevant/i.test(heading)) return;
    const link = table.querySelector("td.image a, td a");
    const sourceUrl = https(link?.getAttribute("href"));
    const text = table.textContent ?? "";
    const size = /(\d+)\s*[×x]\s*(\d+)/.exec(text);
    const similarity = /(\d+(?:\.\d+)?)%\s*similarity/i.exec(text);
    const thumb = table.querySelector("img")?.getAttribute("src");
    const rows = table.querySelectorAll("tr");
    if (!sourceUrl) return;
    matches.push({
      key: `iqdb:${index}`,
      engine: "iqdb",
      similarity: similarity ? Number(similarity[1]) : 0,
      title: null,
      creator: null,
      sourceUrl,
      imageUrl: null,
      width: size ? Number(size[1]) : null,
      height: size ? Number(size[2]) : null,
      thumbnailUrl: thumb
        ? https(new URL(thumb, "https://iqdb.org/").href)
        : null,
      site: rows[2]?.textContent?.trim() || new URL(sourceUrl).hostname,
    });
  });
  return matches;
}

// ---------------------------------------------------------------------------
// ascii2d (HTML; searches by the image's web address)
// ---------------------------------------------------------------------------

async function ascii2d(query: Query): Promise<Match[]> {
  if (!query.sourceUrl || !isImageUrl(query.sourceUrl))
    throw new EngineError(
      "ascii2d searches by the image's web address; this item has none.",
    );
  const response = await refern.net.fetch(
    `https://ascii2d.net/search/url/${encodeURIComponent(query.sourceUrl)}`,
  );
  if (response.status !== 200)
    throw new EngineError(`ascii2d answered ${response.status}.`);
  const doc = parseHtml(decoder.decode(response.body));
  const matches: Match[] = [];
  doc.querySelectorAll(".item-box").forEach((box, index) => {
    const links = [...box.querySelectorAll(".detail-box a")];
    const sourceUrl = https(links[0]?.getAttribute("href"));
    if (!sourceUrl) return;
    const size = /(\d+)x(\d+)/.exec(
      box.querySelector(".info-box small")?.textContent ?? "",
    );
    const thumb = box.querySelector("img")?.getAttribute("src");
    matches.push({
      key: `ascii2d:${index}`,
      engine: "ascii2d",
      // ascii2d ranks by color; it gives no similarity.
      similarity: 0,
      title: links[0]?.textContent?.trim() || null,
      creator: links[1]?.textContent?.trim() || null,
      sourceUrl,
      imageUrl: null,
      width: size ? Number(size[1]) : null,
      height: size ? Number(size[2]) : null,
      thumbnailUrl: thumb
        ? https(new URL(thumb, "https://ascii2d.net/").href)
        : null,
      site: new URL(sourceUrl).hostname,
    });
  });
  return matches.slice(1, 9);
}

// ---------------------------------------------------------------------------
// trace.moe (JSON; anime episodes, nothing to import)
// ---------------------------------------------------------------------------

async function tracemoe(query: Query): Promise<Match[]> {
  const response = await post(
    "https://api.trace.moe/search?anilistInfo",
    query.bytes,
    "image/jpeg",
  );
  let json: {
    error?: string;
    result?: {
      anilist?: { id?: number; title?: Record<string, string | null> };
      episode?: number | string | null;
      from?: number;
      similarity?: number;
      image?: string;
    }[];
  };
  try {
    json = JSON.parse(response.text);
  } catch {
    throw new EngineError(`trace.moe answered ${response.status}.`);
  }
  if (json.error) throw new EngineError(`trace.moe: ${json.error}`);
  return (json.result ?? []).slice(0, 8).map((result, index) => {
    const title = result.anilist?.title;
    const name = title?.english ?? title?.romaji ?? title?.native ?? null;
    const at = Math.floor(result.from ?? 0);
    const time = `${Math.floor(at / 60)}:${String(at % 60).padStart(2, "0")}`;
    return {
      key: `tracemoe:${index}`,
      engine: "tracemoe" as const,
      similarity: Math.round((result.similarity ?? 0) * 1000) / 10,
      title: name
        ? `${name}${result.episode != null ? `, episode ${result.episode}` : ""} at ${time}`
        : null,
      creator: null,
      sourceUrl: result.anilist?.id
        ? `https://anilist.co/anime/${result.anilist.id}`
        : null,
      imageUrl: null,
      width: null,
      height: null,
      thumbnailUrl: https(result.image),
      site: "AniList",
    };
  });
}

/** Runs one engine. */
export function searchEngine(
  engine: EngineId,
  query: Query,
  saucenaoKey: string | null,
): Promise<Match[]> {
  switch (engine) {
    case "saucenao":
      return saucenao(query, saucenaoKey);
    case "iqdb":
      return iqdb(query);
    case "ascii2d":
      return ascii2d(query);
    case "tracemoe":
      return tracemoe(query);
  }
}
