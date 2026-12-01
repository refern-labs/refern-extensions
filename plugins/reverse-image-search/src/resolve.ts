// Engines name a booru post page, not its file. Importing needs the file,
// so a post on one of these sites is looked up in the site's JSON API (each
// host is in the manifest's `permissions.network`) for its original file,
// size and artist. Other pages stay "Open source" only.
import { refern } from "@refern/plugin-sdk";
import type { Match } from "./engines.ts";

type Post = Pick<Match, "imageUrl" | "width" | "height" | "creator">;

const decoder = new TextDecoder();

async function json(url: string): Promise<unknown> {
  const response = await refern.net.fetch(url, {
    headers: { Accept: "application/json" },
  });
  if (response.status !== 200) return null;
  try {
    return JSON.parse(decoder.decode(response.body));
  } catch {
    return null;
  }
}

const httpsOrNull = (value: unknown) =>
  typeof value === "string" && value.startsWith("https://") ? value : null;

const num = (value: unknown) =>
  typeof value === "number" && value > 0 ? value : null;

/** Moebooru (yande.re, konachan.com): `post.json?tags=id:<id>`. */
async function moebooru(origin: string, id: string): Promise<Post | null> {
  const posts = await json(`${origin}/post.json?tags=id:${id}`);
  const post = Array.isArray(posts)
    ? (posts[0] as Record<string, unknown>)
    : null;
  if (!post) return null;
  return {
    imageUrl: httpsOrNull(post.file_url),
    width: num(post.width),
    height: num(post.height),
    creator: null,
  };
}

const RESOLVERS: [RegExp, (id: string) => Promise<Post | null>][] = [
  [
    /^https:\/\/danbooru\.donmai\.us\/(?:posts|post\/show)\/(\d+)/,
    async (id) => {
      const post = (await json(
        `https://danbooru.donmai.us/posts/${id}.json`,
      )) as Record<string, unknown> | null;
      if (!post) return null;
      const artist =
        typeof post.tag_string_artist === "string"
          ? post.tag_string_artist.split(" ").filter(Boolean).join(", ")
          : "";
      return {
        imageUrl: httpsOrNull(post.file_url),
        width: num(post.image_width),
        height: num(post.image_height),
        creator: artist.replace(/_/g, " ") || null,
      };
    },
  ],
  [
    /^https:\/\/yande\.re\/post\/show\/(\d+)/,
    (id) => moebooru("https://yande.re", id),
  ],
  [
    /^https:\/\/konachan\.com\/post\/show\/(\d+)/,
    (id) => moebooru("https://konachan.com", id),
  ],
];

/** True when `resolvePost` can look the page up. */
export const canResolve = (url: string | null) =>
  !!url && RESOLVERS.some(([pattern]) => pattern.test(url));

/** The match with its file, size and artist filled in where the site says. */
export async function resolvePost(match: Match): Promise<Match> {
  if (!match.sourceUrl) return match;
  for (const [pattern, resolve] of RESOLVERS) {
    const id = pattern.exec(match.sourceUrl)?.[1];
    if (!id) continue;
    const post = await resolve(id).catch(() => null);
    if (!post) return match;
    return {
      ...match,
      imageUrl: match.imageUrl ?? post.imageUrl,
      width: match.width ?? post.width,
      height: match.height ?? post.height,
      creator: match.creator ?? post.creator,
    };
  }
  return match;
}
