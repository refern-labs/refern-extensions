// Guards for `refern.stock-import` (AGENTS.md, Testing):
//   node --import tsx --test plugins/stock-import/test/security-and-lockstep.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PROVIDERS,
  parseMetObject,
  parseNasaItem,
  parsePexelsPhoto,
  parseUnsplashPhoto,
  providerById,
  safeUrl,
  type FetchJson,
} from "../src/providers.ts";

// Guard (security boundary, credential isolation): only https images on each archive's own host are fetched or imported, ids cannot traverse paths, and keys leave the frame only as {{secret:...}} templates.
test("archive data cannot redirect fetches, and keys never enter the frame", async () => {
  const hosts = ["images.metmuseum.org"];
  for (const hostile of [
    "http://evil.example/a.jpg",
    "https://evil.example/a.jpg",
    "https://images.metmuseum.org.evil.example/a.jpg",
    "https://user:pw@images.metmuseum.org/a.jpg",
    "https://images.metmuseum.org:8443/a.jpg",
    "https://127.0.0.1/a.jpg",
    "file:///C:/Windows/win.ini",
    "javascript:alert(1)",
    "//images.metmuseum.org/a.jpg",
    42,
    null,
    { href: "https://images.metmuseum.org/a.jpg" },
  ])
    assert.equal(safeUrl(hostile, hosts), null, String(hostile));
  // `..` resolves inside the host; it never reaches another one.
  assert.equal(
    safeUrl("https://images.metmuseum.org/a/../../../b.jpg", hosts),
    "https://images.metmuseum.org/b.jpg",
  );

  const off = "https://evil.example/x.jpg";
  assert.equal(
    parseMetObject({ objectID: 1, isPublicDomain: true, primaryImage: off }),
    null,
  );
  assert.equal(
    parseNasaItem({
      data: [{ media_type: "image", nasa_id: "A1" }],
      links: [{ rel: "preview", href: off }],
    }),
    null,
  );
  const unsplash = {
    id: "ok_1",
    urls: {
      raw: "https://images.unsplash.com/p",
      small: "https://images.unsplash.com/s",
    },
    links: { download_location: off },
  };
  assert.ok(parseUnsplashPhoto(unsplash));
  assert.equal(parseUnsplashPhoto(unsplash)!.downloadLocation, null);
  for (const id of ["../x", "a/b", "a?b", "", 7])
    assert.equal(parseUnsplashPhoto({ ...unsplash, id }), null, String(id));
  for (const id of ["1/../2", "../1", 1.5])
    assert.equal(
      parsePexelsPhoto({
        id,
        src: {
          original: "https://images.pexels.com/o",
          medium: "https://images.pexels.com/m",
        },
      }),
      null,
      String(id),
    );
  assert.equal(
    parseMetObject({ objectID: "../1", isPublicDomain: true }),
    null,
  );

  // A NASA id is path-encoded, so its asset request stays in its folder.
  const nasa = parseNasaItem({
    data: [{ media_type: "image", nasa_id: "../../evil" }],
    links: [
      { rel: "preview", href: "https://images-assets.nasa.gov/image/x/t.jpg" },
    ],
  })!;
  const asked: string[] = [];
  await providerById("nasa")
    .resolveOriginal(async (url) => {
      asked.push(url);
      return [];
    }, nasa)
    .catch(() => undefined);
  assert.equal(
    new URL(asked[0]).pathname,
    "/image/..%2F..%2Fevil/collection.json",
  );

  // Every request: an allowed https host, and an Authorization header only
  // as the secret template of that archive's own key.
  const templates: Record<string, string> = {
    unsplash: "Client-ID {{secret:unsplashAccessKey}}",
    pexels: "{{secret:pexelsApiKey}}",
  };
  for (const provider of PROVIDERS) {
    const calls: { url: string; headers?: Record<string, string> }[] = [];
    const record: FetchJson = async (url, headers) => {
      calls.push({ url, headers });
      return {};
    };
    await provider
      .search(record, "hands", provider.start)
      .catch(() => undefined);
    assert.ok(calls.length > 0, provider.id);
    for (const { url, headers } of calls) {
      assert.equal(new URL(url).protocol, "https:", url);
      const auth = headers?.Authorization;
      if (provider.secret)
        assert.equal(auth, templates[provider.id], provider.id);
      else assert.equal(auth, undefined, provider.id);
      for (const value of Object.values(headers ?? {}))
        assert.ok(
          !/\{\{secret:/.test(value) ||
            value.includes(`{{secret:${provider.secret}}}`),
          `${provider.id} names another archive's key`,
        );
    }
  }
});

