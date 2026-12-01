// The four archives `refern.stock-import` searches (extensions plan 6.5).
// Each adapter turns an archive's JSON into `StockResult`s. Everything an
// archive returns is untrusted: an image address is kept only when it is
// `https:` on that archive's own image host, so the plugin never asks the
// host to fetch or import anything else.
//
// No DOM here: the adapters take a `FetchJson`, so tests can drive them with
// recorded answers.

export type ProviderId = "met" | "nasa" | "unsplash" | "pexels";
export type SecretKey = "unsplashAccessKey" | "pexelsApiKey";

export interface StockResult {
  provider: ProviderId;
  /** The archive's own id, the `item` of the import origin. */
  id: string;
  title: string;
  creator: string | null;
  /** A small preview, fetched through `refern.net.fetch`. */
  thumbnailUrl: string;
  /** The original file. Null when `resolveOriginal` must find it. */
  originalUrl: string | null;
  /** The archive's page for this image. */
  sourceUrl: string;
  /** Plain text for the item's description. */
  description: string | null;
  width: number | null;
  height: number | null;
  /** Unsplash: the download counter its API terms require. */
  downloadLocation?: string | null;
}

export interface SearchPage {
  results: StockResult[];
  /** Matches the archive reports, when it says. */
  total: number | null;
  /** Pass back to `search` for more; null after the last page. */
  next: number | null;
}

export type FetchJson = (
  url: string,
  headers?: Record<string, string>,
) => Promise<unknown>;

export interface Provider {
  id: ProviderId;
  label: string;
  /** `sourceName` of imported items. */
  sourceName: string;
  /** The secret setting the archive needs, if any. */
  secret?: SecretKey;
  /** Where to get a free key. */
  keyUrl?: string;
  /** The first cursor for `search`. */
  start: number;
  search(
    fetchJson: FetchJson,
    query: string,
    cursor: number,
  ): Promise<SearchPage>;
  /**
   * The address to import, after any request the archive's terms require
   * before a download (Unsplash counts downloads).
   */
  resolveOriginal(fetchJson: FetchJson, result: StockResult): Promise<string>;
}

export const PAGE_SIZE = 24;
const MAX_DESCRIPTION = 2000;
export const PLUGIN_ID = "refern.stock-import";

/** The `source` of an import origin, as `imports.checkOrigins` matches it. */
export function originSource(provider: ProviderId): string {
  return `plugin:${PLUGIN_ID}:v1:${provider}`;
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** Trimmed text with tags and runs of white space removed, or null. */
export function plainText(
  value: unknown,
  max = MAX_DESCRIPTION,
): string | null {
  if (typeof value !== "string") return null;
  const text = value
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .replace(/ ([.,;:!?])/g, "$1")
    .trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 3).trimEnd()}...` : text;
}

function whole(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0
    ? value
    : null;
}

/**
 * The address as an `https:` URL on one of `hosts`, or null. `http:` is
 * upgraded (NASA lists its files as `http:`); spaces are encoded.
 */
export function safeUrl(
  value: unknown,
  hosts: readonly string[],
): string | null {
  if (typeof value !== "string" || value.length > 4096) return null;
  let url: URL;
  try {
    url = new URL(value.trim().replace(/^http:\/\//i, "https://"));
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port)
    return null;
  return hosts.includes(url.hostname) ? url.href : null;
}

function query(params: Record<string, string | number>): string {
  return new URLSearchParams(
    Object.entries(params).map(([k, v]) => [k, String(v)]),
  ).toString();
}

// ---- The Met: Open Access, no key ----

const MET_API = "https://collectionapi.metmuseum.org/public/collection";
const MET_IMAGES = ["images.metmuseum.org"];
const MET_PAGES = ["www.metmuseum.org", "metmuseum.org"];
/**
 * Object ids read per search request. Many hits are not open access, so a
 * page may read a few batches; at most MET_BATCH * MET_ROUNDS object
 * requests, well under the Met's 80 requests per second, which its bot
 * protection enforces.
 */
const MET_BATCH = 30;
const MET_ROUNDS = 3;

export function parseMetObject(value: unknown): StockResult | null {
  if (!isObject(value) || value.isPublicDomain !== true) return null;
  const id = value.objectID;
  if (typeof id !== "number" || !Number.isInteger(id)) return null;
  const original = safeUrl(value.primaryImage, MET_IMAGES);
  if (!original) return null;
  const title = plainText(value.title, 200) ?? plainText(value.objectName, 200);
  const details = [
    plainText(value.objectDate, 120),
    plainText(value.medium, 300),
    plainText(value.culture, 120),
    plainText(value.department, 120),
    plainText(value.creditLine, 300),
  ].filter(Boolean);
  return {
    provider: "met",
    id: String(id),
    title: title ?? "Untitled",
    creator: plainText(value.artistDisplayName, 200),
    thumbnailUrl: safeUrl(value.primaryImageSmall, MET_IMAGES) ?? original,
    originalUrl: original,
    sourceUrl:
      safeUrl(value.objectURL, MET_PAGES) ??
      `https://www.metmuseum.org/art/collection/search/${id}`,
    description: details.length > 0 ? `${details.join(". ")}.` : null,
    width: null,
    height: null,
  };
}

const met: Provider = {
  id: "met",
  label: "The Met",
  sourceName: "The Met Open Access",
  start: 0,
  async search(fetchJson, q, offset) {
    const results: StockResult[] = [];
    let at = offset;
    let total: number | null = null;
    // `/v1/search` was retired on 2026-10-01; `/v1.1/search` pages by
    // offset and limit. Search hits include objects without open-access
    // images, so a page reads a few batches to fill up.
    for (let round = 0; round < MET_ROUNDS; round++) {
      const page = await fetchJson(
        `${MET_API}/v1.1/search?${query({ q, hasImages: "true", offset: at, limit: MET_BATCH })}`,
      );
      if (!isObject(page)) throw new Error("The Met answered without results.");
      total = whole(page.total) ?? 0;
      const ids = list(page.objectIDs).filter(
        (id): id is number => typeof id === "number" && Number.isInteger(id),
      );
      if (ids.length === 0) return { results, total, next: null };
      const objects = await Promise.all(
        ids.map((id) =>
          fetchJson(`${MET_API}/v1/objects/${id}`).catch(() => null),
        ),
      );
      at += ids.length;
      for (const object of objects) {
        const result = parseMetObject(object);
        if (result) results.push(result);
      }
      if (at >= total) return { results, total, next: null };
      if (results.length >= PAGE_SIZE) break;
    }
    return { results, total, next: at };
  },
  async resolveOriginal(_fetchJson, result) {
    if (!result.originalUrl) throw new Error("No original file.");
    return result.originalUrl;
  },
};

// ---- NASA Image and Video Library: no key ----

const NASA_API = "https://images-api.nasa.gov";
const NASA_ASSETS = ["images-assets.nasa.gov"];

export function parseNasaItem(value: unknown): StockResult | null {
  if (!isObject(value)) return null;
  const data = list(value.data)[0];
  if (!isObject(data) || data.media_type !== "image") return null;
  const id = data.nasa_id;
  if (typeof id !== "string" || id.length === 0 || id.length > 256) return null;
  const links = list(value.links).filter(isObject);
  const preview =
    links.find((l) => l.rel === "preview") ??
    links.find((l) => l.render === "image");
  const thumbnail = safeUrl(preview?.href, NASA_ASSETS);
  if (!thumbnail) return null;
  const canonical = links.find((l) => l.rel === "canonical");
  const original = safeUrl(canonical?.href, NASA_ASSETS);
  const center = plainText(data.center, 40);
  return {
    provider: "nasa",
    id,
    title: plainText(data.title, 200) ?? id,
    creator:
      plainText(data.photographer, 200) ??
      plainText(data.secondary_creator, 200) ??
      (center ? `NASA ${center}` : "NASA"),
    thumbnailUrl: thumbnail,
    originalUrl: original,
    sourceUrl: `https://images.nasa.gov/details/${encodeURIComponent(id)}`,
    description: plainText(data.description),
    width: original ? whole(canonical?.width) : null,
    height: original ? whole(canonical?.height) : null,
  };
}

const nasa: Provider = {
  id: "nasa",
  label: "NASA",
  sourceName: "NASA Image and Video Library",
  start: 1,
  async search(fetchJson, q, page) {
    const answer = await fetchJson(
      `${NASA_API}/search?${query({ q, media_type: "image", page, page_size: PAGE_SIZE })}`,
    );
    const collection = isObject(answer) ? answer.collection : null;
    if (!isObject(collection))
      throw new Error("NASA answered without results.");
    const metadata = isObject(collection.metadata) ? collection.metadata : {};
    const hasNext = list(collection.links).some(
      (l) => isObject(l) && l.rel === "next",
    );
    return {
      results: list(collection.items)
        .map(parseNasaItem)
        .filter((r): r is StockResult => r !== null),
      total: whole(metadata.total_hits),
      next: hasNext ? page + 1 : null,
    };
  },
  async resolveOriginal(fetchJson, result) {
    if (result.originalUrl) return result.originalUrl;
    // Older records list their files only in the asset manifest.
    const files = list(
      await fetchJson(
        `https://images-assets.nasa.gov/image/${encodeURIComponent(result.id)}/collection.json`,
      ),
    );
    for (const file of files) {
      const url = safeUrl(file, NASA_ASSETS);
      if (url && /~orig\.[a-z0-9]+$/i.test(new URL(url).pathname)) return url;
    }
    throw new Error("NASA lists no original file for this image.");
  },
};

// ---- Unsplash: free access key ----

const UNSPLASH_API = "https://api.unsplash.com";
const UNSPLASH_IMAGES = ["images.unsplash.com"];
const UNSPLASH_HEADERS = {
  Authorization: "Client-ID {{secret:unsplashAccessKey}}",
  "Accept-Version": "v1",
};
/** Unsplash asks apps to tag links back to it with these. */
const UNSPLASH_REFERRAL = "utm_source=refern&utm_medium=referral";

export function parseUnsplashPhoto(value: unknown): StockResult | null {
  if (!isObject(value) || typeof value.id !== "string") return null;
  const id = value.id;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return null;
  const urls = isObject(value.urls) ? value.urls : {};
  const links = isObject(value.links) ? value.links : {};
  const user = isObject(value.user) ? value.user : {};
  const original = safeUrl(urls.raw, UNSPLASH_IMAGES);
  const thumbnail =
    safeUrl(urls.small, UNSPLASH_IMAGES) ??
    safeUrl(urls.thumb, UNSPLASH_IMAGES);
  if (!original || !thumbnail) return null;
  const page =
    safeUrl(links.html, ["unsplash.com"]) ??
    `https://unsplash.com/photos/${id}`;
  return {
    provider: "unsplash",
    id,
    title:
      plainText(value.description, 200) ??
      plainText(value.alt_description, 200) ??
      "Unsplash photo",
    creator: plainText(user.name, 200),
    thumbnailUrl: thumbnail,
    originalUrl: original,
    sourceUrl: `${page}${page.includes("?") ? "&" : "?"}${UNSPLASH_REFERRAL}`,
    description:
      plainText(value.description) ?? plainText(value.alt_description),
    width: whole(value.width),
    height: whole(value.height),
    downloadLocation: safeUrl(links.download_location, ["api.unsplash.com"]),
  };
}

const unsplash: Provider = {
  id: "unsplash",
  label: "Unsplash",
  sourceName: "Unsplash",
  secret: "unsplashAccessKey",
  keyUrl: "https://unsplash.com/oauth/applications",
  start: 1,
  async search(fetchJson, q, page) {
    const answer = await fetchJson(
      `${UNSPLASH_API}/search/photos?${query({ query: q, page, per_page: PAGE_SIZE })}`,
      UNSPLASH_HEADERS,
    );
    if (!isObject(answer))
      throw new Error("Unsplash answered without results.");
    const pages = whole(answer.total_pages) ?? 0;
    return {
      results: list(answer.results)
        .map(parseUnsplashPhoto)
        .filter((r): r is StockResult => r !== null),
      total: whole(answer.total),
      next: page < pages ? page + 1 : null,
    };
  },
  async resolveOriginal(fetchJson, result) {
    if (!result.originalUrl) throw new Error("No original file.");
    // Unsplash's API terms: count each download at its download_location.
    const trigger =
      result.downloadLocation ??
      `${UNSPLASH_API}/photos/${encodeURIComponent(result.id)}/download`;
    await fetchJson(trigger, UNSPLASH_HEADERS);
    return result.originalUrl;
  },
};

// ---- Pexels: free API key ----

const PEXELS_API = "https://api.pexels.com/v1";
const PEXELS_IMAGES = ["images.pexels.com"];
const PEXELS_HEADERS = { Authorization: "{{secret:pexelsApiKey}}" };

export function parsePexelsPhoto(value: unknown): StockResult | null {
  if (!isObject(value)) return null;
  const id = value.id;
  if (typeof id !== "number" || !Number.isInteger(id)) return null;
  const src = isObject(value.src) ? value.src : {};
  const original = safeUrl(src.original, PEXELS_IMAGES);
  const thumbnail =
    safeUrl(src.medium, PEXELS_IMAGES) ?? safeUrl(src.small, PEXELS_IMAGES);
  if (!original || !thumbnail) return null;
  const alt = plainText(value.alt, 200);
  return {
    provider: "pexels",
    id: String(id),
    title: alt ?? "Pexels photo",
    creator: plainText(value.photographer, 200),
    thumbnailUrl: thumbnail,
    originalUrl: original,
    sourceUrl:
      safeUrl(value.url, ["www.pexels.com", "pexels.com"]) ??
      `https://www.pexels.com/photo/${id}/`,
    description: alt,
    width: whole(value.width),
    height: whole(value.height),
  };
}

const pexels: Provider = {
  id: "pexels",
  label: "Pexels",
  sourceName: "Pexels",
  secret: "pexelsApiKey",
  keyUrl: "https://www.pexels.com/api/",
  start: 1,
  async search(fetchJson, q, page) {
    const answer = await fetchJson(
      `${PEXELS_API}/search?${query({ query: q, page, per_page: PAGE_SIZE })}`,
      PEXELS_HEADERS,
    );
    if (!isObject(answer)) throw new Error("Pexels answered without results.");
    return {
      results: list(answer.photos)
        .map(parsePexelsPhoto)
        .filter((r): r is StockResult => r !== null),
      total: whole(answer.total_results),
      next: typeof answer.next_page === "string" ? page + 1 : null,
    };
  },
  async resolveOriginal(_fetchJson, result) {
    if (!result.originalUrl) throw new Error("No original file.");
    return result.originalUrl;
  },
};

export const PROVIDERS: readonly Provider[] = [met, nasa, unsplash, pexels];

export function providerById(id: ProviderId): Provider {
  const provider = PROVIDERS.find((p) => p.id === id);
  if (!provider) throw new Error(`Unknown archive ${id}.`);
  return provider;
}

/** The key that tells results of different archives apart. */
export function resultKey(result: { provider: ProviderId; id: string }) {
  return `${result.provider}:${result.id}`;
}
