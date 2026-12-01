// The Find Higher-Res / Source dialog (manifest `panels` id `search`): search
// the engines with the item's thumbnail, compare each match with the item,
// and Import & Link the better file.
import { refern } from "@refern/plugin-sdk";
import {
  FButton,
  FCheckbox,
  LabelBadge,
  PluginShell,
  ProgressBar,
  usePluginContext,
} from "@refern/plugin-sdk/ui";
import type { Item } from "@refern/sdk/types";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ENGINES,
  engineName,
  searchEngine,
  type EngineId,
  type Match,
} from "./engines.ts";
import {
  importAndLink,
  importedBefore,
  originOf,
  queryImage,
  targetItem,
  undoImport,
  type Imported,
} from "./library.ts";
import { BROWSER_ENGINES } from "./browserEngines.ts";
import { canResolve, resolvePost } from "./resolve.ts";

const DEFAULT_ENGINES: EngineId[] = ["saucenao", "iqdb"];
const RESOLVE_LIMIT = 8;

type CardState =
  | { kind: "idle" }
  | { kind: "working" }
  | { kind: "imported"; imported: Imported }
  | { kind: "undone" }
  | { kind: "failed"; message: string };

const size = (w: number | null | undefined, h: number | null | undefined) =>
  w && h ? `${w}x${h}` : "size unknown";

/** A preview from a host this plugin may fetch, shown from a blob. */
function useRemoteImage(url: string | null) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!url) return;
    let objectUrl: string | null = null;
    let live = true;
    refern.net
      .fetch(url)
      .then((response) => {
        if (!live || response.status !== 200) return;
        const type = response.headers["content-type"] ?? "image/jpeg";
        if (!type.startsWith("image/")) return;
        objectUrl = URL.createObjectURL(new Blob([response.body], { type }));
        setSrc(objectUrl);
      })
      .catch(() => {});
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);
  return src;
}

function MatchCard({
  item,
  match,
  state,
  importedId,
  onImport,
  onUndo,
}: {
  item: Item;
  match: Match;
  state: CardState;
  importedId: string | null;
  onImport: () => void;
  onUndo: (imported: Imported) => void;
}) {
  const thumb = useRemoteImage(match.thumbnailUrl);
  const larger =
    match.width && match.height && item.width && item.height
      ? match.width * match.height > item.width * item.height
      : null;
  return (
    <li
      className="flex gap-3 rounded-md border border-on-background/10 bg-surface p-3"
      data-match={match.key}
    >
      <div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-md bg-on-background/5">
        {thumb ? (
          <img src={thumb} alt="" className="h-full w-full object-contain" />
        ) : (
          <span className="text-[10px] text-muted">No preview</span>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <LabelBadge>{engineName(match.engine)}</LabelBadge>
          {match.similarity > 0 && (
            <span className="font-semibold" data-similarity>
              {match.similarity.toFixed(1)}% similar
            </span>
          )}
          {larger && <LabelBadge>Higher res</LabelBadge>}
        </div>
        <p className="text-muted" data-sizes>
          Current: {size(item.width, item.height)} vs Match:{" "}
          <span className={larger ? "text-on-background" : undefined}>
            {size(match.width, match.height)}
          </span>
        </p>
        {match.title && <p className="truncate">{match.title}</p>}
        {match.creator && (
          <p className="truncate text-muted">By {match.creator}</p>
        )}
        {match.sourceUrl && (
          <button
            type="button"
            className="truncate text-left text-muted underline decoration-on-background/20 hover:text-on-background"
            onClick={() =>
              void refern.ui
                .openExternal({ url: match.sourceUrl! })
                .catch(() => {})
            }
          >
            {match.sourceUrl}
          </button>
        )}
        <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
          {state.kind === "imported" ? (
            <>
              <span className="text-[10px] text-muted" role="status">
                {state.imported.existing
                  ? "Already in the library; linked."
                  : "Imported and linked."}
              </span>
              <FButton
                variant="outline"
                size="xs"
                onClick={() => onUndo(state.imported)}
              >
                Undo link
              </FButton>
            </>
          ) : importedId && state.kind !== "undone" ? (
            <span className="text-[10px] text-muted">Imported before.</span>
          ) : (
            <FButton
              variant="primary"
              size="xs"
              disabled={!match.imageUrl || state.kind === "working"}
              onClick={onImport}
            >
              {state.kind === "working" ? "Importing..." : "Import & Link"}
            </FButton>
          )}
          {!match.imageUrl && (
            <span className="text-[10px] text-muted">
              No file to import; open the source.
            </span>
          )}
          {state.kind === "undone" && (
            <span className="text-[10px] text-muted" role="status">
              Link undone. The imported item stays in the library.
            </span>
          )}
          {state.kind === "failed" && (
            <span className="text-[10px] text-danger" role="alert">
              {state.message}
            </span>
          )}
        </div>
      </div>
    </li>
  );
}

function Search() {
  const { init } = usePluginContext();
  const [item, setItem] = useState<Item | null | undefined>(undefined);
  const [preview, setPreview] = useState<string | null>(null);
  const jpeg = useRef<ArrayBuffer | null>(null);
  const [engines, setEngines] = useState<EngineId[]>(DEFAULT_ENGINES);
  const [minSimilarity, setMinSimilarity] = useState(60);
  const [searching, setSearching] = useState(false);
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [cards, setCards] = useState<Record<string, CardState>>({});
  const [before, setBefore] = useState<Map<string, string>>(new Map());
  const [copyTags, setCopyTags] = useState(true);
  const [copyNotes, setCopyNotes] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const settings = await refern.settings.getAll();
        if (typeof settings.minSimilarity === "number")
          setMinSimilarity(settings.minSimilarity);
        const found = await targetItem(init.context);
        setItem(found);
        if (!found) return;
        const image = await queryImage(found);
        jpeg.current = image.jpeg;
        setPreview(image.previewUrl);
        await search(found, DEFAULT_ENGINES);
      } catch (error) {
        setLoadError(error instanceof Error ? error.message : String(error));
      }
    })();
    // `init.context` is fixed for the frame: the host remounts the dialog
    // for another item.
  }, [init.context]);

  async function search(target: Item, chosen: EngineId[]) {
    if (!jpeg.current) return;
    setSearching(true);
    setErrors([]);
    setMatches(null);
    setCards({});
    const key = await refern.settings
      .getSecret({ key: "saucenaoApiKey" })
      .catch(() => null);
    const query = {
      bytes: jpeg.current,
      sourceUrl: target.sourceUrl?.startsWith("https://")
        ? target.sourceUrl
        : null,
    };
    const found: Match[] = [];
    const failed: string[] = [];
    await Promise.all(
      chosen.map(async (engine) => {
        try {
          // Each engine gets its own copy: the body moves to the host.
          found.push(
            ...(await searchEngine(
              engine,
              { ...query, bytes: query.bytes.slice(0) },
              key,
            )),
          );
        } catch (error) {
          failed.push(
            `${engineName(engine)}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }),
    );
    found.sort((a, b) => b.similarity - a.similarity);
    setErrors(failed);
    setMatches(found);
    setSearching(false);
    // Look up the files of the best booru matches, then mark old imports.
    const resolvable = found
      .filter((m) => canResolve(m.sourceUrl))
      .slice(0, RESOLVE_LIMIT);
    const resolved = await Promise.all(resolvable.map(resolvePost));
    const byKey = new Map(resolved.map((m) => [m.key, m]));
    const next = found.map((m) => byKey.get(m.key) ?? m);
    setMatches(next);
    setBefore(await importedBefore(next).catch(() => new Map()));
  }

  async function onImport(match: Match) {
    if (!item) return;
    setCards((all) => ({ ...all, [match.key]: { kind: "working" } }));
    try {
      const imported = await importAndLink(item, match, {
        copyTags,
        copyNotes,
      });
      setCards((all) => ({
        ...all,
        [match.key]: { kind: "imported", imported },
      }));
      setBefore((map) =>
        new Map(map).set(originOf(match).item, imported.itemId),
      );
    } catch (error) {
      setCards((all) => ({
        ...all,
        [match.key]: {
          kind: "failed",
          message: error instanceof Error ? error.message : String(error),
        },
      }));
    }
  }

  async function onUndo(match: Match, imported: Imported) {
    try {
      await undoImport(imported);
      setCards((all) => ({ ...all, [match.key]: { kind: "undone" } }));
    } catch (error) {
      setCards((all) => ({
        ...all,
        [match.key]: {
          kind: "failed",
          message: error instanceof Error ? error.message : String(error),
        },
      }));
    }
  }

  if (loadError)
    return (
      <p className="p-4 text-danger" role="alert">
        {loadError}
      </p>
    );
  if (item === undefined) return <p className="p-4 text-muted">Loading...</p>;
  if (item === null)
    return (
      <p className="p-4 text-muted">
        Select an image, then open Find Higher-Res / Source again.
      </p>
    );

  const shown = (matches ?? []).filter(
    (m) => m.similarity === 0 || m.similarity >= minSimilarity,
  );
  const hidden = (matches?.length ?? 0) - shown.length;
  const sourceUrl = item.sourceUrl?.startsWith("https://")
    ? item.sourceUrl
    : null;

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex gap-4 border-b border-on-background/10 p-4">
        <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-md bg-on-background/5">
          {preview && (
            <img
              src={preview}
              alt=""
              className="h-full w-full object-contain"
            />
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <p className="truncate font-semibold">{item.name}</p>
          <p className="text-muted" data-current-size>
            Current: {size(item.width, item.height)}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            {ENGINES.map((engine) => (
              <label key={engine.id} className="flex items-center gap-1.5">
                <FCheckbox
                  checked={engines.includes(engine.id)}
                  onCheckedChange={(on) =>
                    setEngines((all) =>
                      on
                        ? [...all, engine.id]
                        : all.filter((e) => e !== engine.id),
                    )
                  }
                />
                <span>{engine.name}</span>
              </label>
            ))}
            <FButton
              variant="primary"
              size="xs"
              disabled={searching || engines.length === 0}
              onClick={() => void search(item, engines)}
            >
              Search again
            </FButton>
          </div>
        </div>
        <div className="flex flex-col items-end gap-2">
          <span className="text-[10px] text-muted">
            {sourceUrl
              ? "Search the web address in"
              : "No web address to search"}
          </span>
          <div className="flex gap-1">
            {BROWSER_ENGINES.map((engine) => (
              <FButton
                key={engine.name}
                variant="outline"
                size="xs"
                disabled={!sourceUrl}
                onClick={() =>
                  void refern.ui
                    .openExternal({ url: engine.url(sourceUrl!) })
                    .catch(() => {})
                }
              >
                {engine.name}
              </FButton>
            ))}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-4 px-4 py-2 text-[10px] text-muted">
        <label className="flex items-center gap-1.5">
          <FCheckbox checked={copyTags} onCheckedChange={setCopyTags} />
          Copy this item&apos;s tags to the import
        </label>
        <label className="flex items-center gap-1.5">
          <FCheckbox checked={copyNotes} onCheckedChange={setCopyNotes} />
          Copy its notes
        </label>
        {hidden > 0 && (
          <span className="ml-auto">
            {hidden} match{hidden === 1 ? "" : "es"} under {minSimilarity}%
            hidden
          </span>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {searching && (
          <div className="flex flex-col gap-2 py-6" role="status">
            <span className="text-muted">Searching...</span>
            <ProgressBar value={null} size="sm" />
          </div>
        )}
        {errors.map((error) => (
          <p key={error} className="py-1 text-[10px] text-danger" role="alert">
            {error}
          </p>
        ))}
        {matches && shown.length === 0 && !searching && (
          <p className="py-6 text-muted">No match found.</p>
        )}
        <ul className="grid grid-cols-2 gap-3" aria-label="Matches">
          {shown.map((match) => (
            <MatchCard
              key={match.key}
              item={item}
              match={match}
              state={cards[match.key] ?? { kind: "idle" }}
              importedId={
                match.imageUrl
                  ? (before.get(originOf(match).item) ?? null)
                  : null
              }
              onImport={() => void onImport(match)}
              onUndo={(imported) => void onUndo(match, imported)}
            />
          ))}
        </ul>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <PluginShell>
    <Search />
  </PluginShell>,
);
