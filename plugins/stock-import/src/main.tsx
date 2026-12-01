// The "Stock & Museum Archives" import dialog. It runs in a sandboxed frame:
// every request goes through `refern.net.fetch` (the hosts in the manifest),
// and images come back as bytes shown from blob: URLs.
import { PluginRpcError, refern } from "@refern/plugin-sdk";
import {
  FButton,
  FToggleGroup,
  LabelBadge,
  PluginShell,
  ProgressBar,
  SearchField,
  icons,
  usePluginContext,
} from "@refern/plugin-sdk/ui";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createRoot } from "react-dom/client";
import { importResults } from "./importer.ts";
import {
  PROVIDERS,
  originSource,
  providerById,
  resultKey,
  type FetchJson,
  type ProviderId,
  type SecretKey,
  type StockResult,
} from "./providers.ts";

const SUGGESTIONS = [
  "anatomy",
  "armor",
  "sculpture",
  "drapery",
  "hands",
  "nebula",
];

const LICENSES: Record<ProviderId, string> = {
  met: "Open Access images are public domain (CC0).",
  nasa: "NASA images are generally free to use; check each record.",
  unsplash: "Unsplash License: free to use, credit appreciated.",
  pexels: "Pexels License: free to use, credit appreciated.",
};

const decoder = new TextDecoder();

const fetchJson: FetchJson = async (url, headers) => {
  const response = await refern.net.fetch(url, { headers });
  if (response.status < 200 || response.status >= 300) {
    const host = new URL(url).hostname;
    throw new Error(
      response.status === 401 || response.status === 403
        ? `${host} refused the key. Check it in Settings > Extensions.`
        : `${host} answered ${response.status}.`,
    );
  }
  const text = decoder.decode(response.body);
  try {
    return JSON.parse(text);
  } catch {
    // A bot check or rate-limit page (The Met's is HTML with status 200).
    throw new Error(
      `${new URL(url).hostname} is limiting requests. Try again in a minute.`,
    );
  }
};

function errorText(error: unknown): string {
  if (error instanceof PluginRpcError && error.code === "secret_missing")
    return "Add your key in Settings > Extensions first.";
  return error instanceof Error ? error.message : String(error);
}

/** The image at `url`, fetched through the host, as a blob: URL. */
function useThumbnail(url: string): string | null {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    let objectUrl: string | null = null;
    refern.net
      .fetch(url)
      .then((response) => {
        if (!live || response.status !== 200) return;
        const type = response.headers["content-type"] ?? "image/jpeg";
        if (!type.startsWith("image/")) return;
        objectUrl = URL.createObjectURL(new Blob([response.body], { type }));
        setSrc(objectUrl);
      })
      .catch(() => undefined);
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);
  return src;
}

function ResultCard({
  result,
  selected,
  inLibrary,
  onToggle,
}: {
  result: StockResult;
  selected: boolean;
  inLibrary: boolean;
  onToggle: () => void;
}) {
  const src = useThumbnail(result.thumbnailUrl);
  const size =
    result.width && result.height ? `${result.width} × ${result.height}` : null;
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={inLibrary}
      onClick={onToggle}
      title={result.title}
      className={`group flex flex-col gap-1 rounded-md p-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-on-background/50 disabled:cursor-default ${
        selected ? "bg-primary/15" : "hover:bg-on-background/5"
      }`}
    >
      <div
        className={`relative aspect-square w-full overflow-hidden rounded bg-on-background/5 ${
          selected ? "ring-2 ring-primary" : ""
        }`}
      >
        {src && (
          <img
            src={src}
            alt=""
            draggable={false}
            className={`h-full w-full object-cover ${inLibrary ? "opacity-40" : ""}`}
          />
        )}
        {inLibrary && (
          <div className="absolute left-1 top-1">
            <LabelBadge>In library</LabelBadge>
          </div>
        )}
        {selected && (
          <div className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-on-primary [&_svg]:h-3 [&_svg]:w-3">
            <icons.IconCheck />
          </div>
        )}
      </div>
      <span className="truncate text-on-background">{result.title}</span>
      {/* A fixed line, so cards without a credit keep the row's height. */}
      <span className="h-4 truncate text-[10px] leading-4 text-muted">
        {[result.creator, size].filter(Boolean).join(" · ")}
      </span>
    </button>
  );
}

interface FolderChoice {
  id: string | null;
  name: string;
}

const LIBRARY_ROOT: FolderChoice = { id: null, name: "Library root" };

/** Picks the destination folder, one level at a time. */
function FolderPicker({
  value,
  onChange,
}: {
  value: FolderChoice;
  onChange: (folder: FolderChoice) => void;
}) {
  const [open, setOpen] = useState(false);
  const [trail, setTrail] = useState<FolderChoice[]>([LIBRARY_ROOT]);
  const [folders, setFolders] = useState<FolderChoice[] | null>(null);
  const here = trail[trail.length - 1];

  useEffect(() => {
    if (!open) return;
    let live = true;
    setFolders(null);
    refern.folders
      .list({ ...(here.id && { parentId: here.id }), limit: 200 })
      .then((page) => {
        if (live)
          setFolders(
            page.folders
              .map((f) => ({ id: f.id, name: f.name }))
              .sort((a, b) => a.name.localeCompare(b.name)),
          );
      })
      .catch(() => live && setFolders([]));
    return () => {
      live = false;
    };
  }, [open, here.id]);

  return (
    <div className="relative">
      <FButton
        variant="outline"
        size="sm"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <icons.IconFolder />
        <span className="max-w-48 truncate">{value.name}</span>
      </FButton>
      {open && (
        <div className="absolute bottom-full left-0 z-10 mb-1 flex max-h-72 w-72 flex-col rounded-md border border-border bg-surface-elevated p-1 shadow-lg">
          <div className="flex items-center gap-1 px-1 py-1 text-[10px] text-muted">
            {trail.length > 1 && (
              <button
                type="button"
                className="rounded px-1 hover:bg-on-background/10"
                onClick={() => setTrail((t) => t.slice(0, -1))}
                aria-label="Up one folder"
              >
                <icons.IconChevronLeft />
              </button>
            )}
            <span className="truncate">
              {trail.map((f) => f.name).join(" / ")}
            </span>
          </div>
          <div className="flex-1 overflow-y-auto">
            {folders === null && <p className="p-2 text-muted">Loading...</p>}
            {folders?.length === 0 && (
              <p className="p-2 text-muted">No folders here.</p>
            )}
            {folders?.map((folder) => (
              <button
                key={folder.id}
                type="button"
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-on-background/10"
                onClick={() => setTrail((t) => [...t, folder])}
              >
                <icons.IconFolder />
                <span className="flex-1 truncate">{folder.name}</span>
                <icons.IconChevronRight />
              </button>
            ))}
          </div>
          <FButton
            variant="primary"
            size="sm"
            className="mt-1"
            onClick={() => {
              onChange(here);
              setOpen(false);
            }}
          >
            Import into {here.name}
          </FButton>
        </div>
      )}
    </div>
  );
}

interface Results {
  query: string;
  provider: ProviderId;
  items: StockResult[];
  total: number | null;
  next: number | null;
}

function App() {
  const { init } = usePluginContext();
  const [providerId, setProviderId] = useState<ProviderId>("met");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Results | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [present, setPresent] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Map<string, StockResult>>(new Map());
  const [keys, setKeys] = useState<Record<SecretKey, boolean> | null>(null);
  const [folder, setFolder] = useState<FolderChoice>(LIBRARY_ROOT);
  const [progress, setProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const generation = useRef(0);
  const provider = providerById(providerId);
  const needsKey =
    provider.secret !== undefined && keys?.[provider.secret] === false;

  // The archive used last, and the folder the host opened the dialog for.
  useEffect(() => {
    refern.storage
      .get({ key: "provider" })
      .then((saved) => {
        if (PROVIDERS.some((p) => p.id === saved))
          setProviderId(saved as ProviderId);
      })
      .catch(() => undefined);
    const context = init.context as { folderId?: unknown } | undefined;
    if (typeof context?.folderId === "string")
      refern.folders
        .get({ id: context.folderId })
        .then(({ folder: f }) => setFolder({ id: f.id, name: f.name }))
        .catch(() => undefined);
  }, [init.context]);

  const checkKeys = useCallback(async () => {
    const has = async (key: SecretKey) =>
      Boolean(await refern.settings.getSecret({ key }).catch(() => null));
    setKeys({
      unsplashAccessKey: await has("unsplashAccessKey"),
      pexelsApiKey: await has("pexelsApiKey"),
    });
  }, []);
  useEffect(() => {
    void checkKeys();
    return refern.on("settings.changed", () => void checkKeys());
  }, [checkKeys]);

  const checkPresent = useCallback(async (items: StockResult[]) => {
    if (items.length === 0) return;
    try {
      const { present: found } = await refern.imports.checkOrigins({
        origins: items.map((r) => ({
          source: originSource(r.provider),
          item: r.id,
        })),
      });
      setPresent((current) => {
        const next = new Set(current);
        for (const origin of found)
          next.add(`${origin.source.split(":").pop()}:${origin.item}`);
        return next;
      });
    } catch {
      // Badges are a convenience; importing still works without them.
    }
  }, []);

  const search = useCallback(
    async (text: string, id: ProviderId, cursor?: number) => {
      const q = text.trim();
      if (!q) return;
      const run = ++generation.current;
      const archive = providerById(id);
      setLoading(true);
      setError(null);
      if (cursor === undefined) {
        setResults(null);
        setSelected(new Map());
      }
      try {
        const page = await archive.search(
          fetchJson,
          q,
          cursor ?? archive.start,
        );
        if (run !== generation.current) return;
        setResults((current) => ({
          query: q,
          provider: id,
          items:
            cursor !== undefined && current
              ? [...current.items, ...page.results]
              : page.results,
          total: page.total,
          next: page.next,
        }));
        void checkPresent(page.results);
      } catch (e) {
        if (run === generation.current) setError(errorText(e));
      } finally {
        if (run === generation.current) setLoading(false);
      }
    },
    [checkPresent],
  );

  function chooseProvider(value: string) {
    const id = value as ProviderId;
    setProviderId(id);
    void refern.storage
      .set({ key: "provider", value: id })
      .catch(() => undefined);
    const archive = providerById(id);
    const keyMissing =
      archive.secret !== undefined && keys?.[archive.secret] === false;
    if (query.trim() && !keyMissing) void search(query, id);
    else {
      generation.current++;
      setResults(null);
      setSelected(new Map());
      setError(null);
      setLoading(false);
    }
  }

  // Enter searches. Not a <form>: the frame's sandbox has no allow-forms,
  // so the browser blocks a submit before React sees it.
  function searchOnEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!needsKey) void search(query, providerId);
  }

  function toggle(result: StockResult) {
    setSelected((current) => {
      const next = new Map(current);
      const key = resultKey(result);
      if (next.has(key)) next.delete(key);
      else next.set(key, result);
      return next;
    });
  }

  async function runImport() {
    const chosen = [...selected.values()];
    setProgress({ done: 0, total: chosen.length });
    const summary = await importResults(
      {
        enqueueUrls: ({ folderId, items }) =>
          refern.imports.enqueueUrls({
            ...(folderId && { folderId }),
            items: items.map((item) => ({ ...item })),
          }),
        describe: async (itemId, description) => {
          await refern.items.update({
            itemIds: [itemId],
            set: { description },
          });
        },
      },
      fetchJson,
      chosen,
      folder.id,
      (done) => setProgress({ done, total: chosen.length }),
    );
    setProgress(null);
    setSelected(new Map());
    void checkPresent(chosen);
    const arrived = summary.imported + summary.pending;
    const parts = [
      arrived > 0 &&
        `Imported ${arrived} ${arrived === 1 ? "image" : "images"} into ${folder.name}`,
      summary.failed.length > 0 &&
        `${summary.failed.length} failed (${summary.failed[0].error})`,
    ].filter(Boolean);
    void refern.ui
      .toast({
        message: `${parts.join(". ")}.`,
        kind: summary.failed.length > 0 ? "error" : "success",
      })
      .catch(() => undefined);
  }

  const shown = results?.provider === providerId ? results : null;

  return (
    <div className="flex h-screen flex-col bg-background font-sans text-xs text-on-background">
      <header className="flex items-center gap-2 border-b border-border p-3">
        <FToggleGroup
          ariaLabel="Archive"
          size="field"
          value={providerId}
          onValueChange={chooseProvider}
          options={PROVIDERS.map((p) => ({ value: p.id, label: p.label }))}
        />
        <div className="flex-1" role="search">
          <SearchField
            value={query}
            onValueChange={setQuery}
            onKeyDown={searchOnEnter}
            placeholder={`Search ${provider.label}`}
            ariaLabel={`Search ${provider.label}`}
            autoFocus
          />
        </div>
      </header>

      <main className="flex-1 overflow-y-auto p-3">
        {needsKey ? (
          <div className="mx-auto mt-12 flex max-w-sm flex-col items-center gap-3 text-center">
            <p className="text-sm text-on-background">
              {provider.label} needs a free API key.
            </p>
            <p className="text-muted">
              Get one from {provider.label}, then paste it in Settings &gt;
              Extensions &gt; Stock &amp; Museum Archives. The Met and NASA work
              without a key.
            </p>
            {provider.keyUrl && (
              <FButton
                variant="outline"
                size="sm"
                onClick={() =>
                  void refern.ui
                    .openExternal({ url: provider.keyUrl! })
                    .catch(() => undefined)
                }
              >
                <icons.IconExternal />
                Get a {provider.label} key
              </FButton>
            )}
          </div>
        ) : error ? (
          <p className="mx-auto mt-12 max-w-sm text-center text-danger">
            {error}
          </p>
        ) : shown &&
          shown.items.length === 0 &&
          shown.next === null &&
          !loading ? (
          <p className="mx-auto mt-12 text-center text-muted">
            No open images for “{shown.query}”.
          </p>
        ) : shown ? (
          <>
            <p className="mb-2 text-[10px] text-muted">
              {shown.total !== null
                ? `${shown.total.toLocaleString()} matches · ${LICENSES[providerId]}`
                : LICENSES[providerId]}
            </p>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-2">
              {shown.items.map((result) => {
                const key = resultKey(result);
                return (
                  <ResultCard
                    key={key}
                    result={result}
                    selected={selected.has(key)}
                    inLibrary={present.has(key)}
                    onToggle={() => toggle(result)}
                  />
                );
              })}
            </div>
            {shown.next !== null && (
              <div className="mt-3 flex justify-center">
                <FButton
                  variant="outline"
                  size="sm"
                  disabled={loading}
                  onClick={() =>
                    void search(shown.query, providerId, shown.next!)
                  }
                >
                  {loading ? "Loading..." : "Load more"}
                </FButton>
              </div>
            )}
          </>
        ) : loading ? (
          <p className="mt-12 text-center text-muted">
            Searching {provider.label}...
          </p>
        ) : (
          <div className="mx-auto mt-12 flex max-w-md flex-col items-center gap-3 text-center">
            <p className="text-sm">
              Find original-size references in open archives.
            </p>
            <p className="text-muted">{LICENSES[providerId]}</p>
            <div className="flex flex-wrap justify-center gap-1">
              {SUGGESTIONS.map((word) => (
                <FButton
                  key={word}
                  variant="outline"
                  size="xs"
                  onClick={() => {
                    setQuery(word);
                    void search(word, providerId);
                  }}
                >
                  {word}
                </FButton>
              ))}
            </div>
          </div>
        )}
      </main>

      <footer className="flex items-center gap-2 border-t border-border p-3">
        <FolderPicker value={folder} onChange={setFolder} />
        <div className="flex-1" />
        {progress && (
          <>
            <span className="text-muted">
              {progress.done} of {progress.total}
            </span>
            <ProgressBar
              className="w-32"
              tone="primary"
              value={
                progress.total > 0
                  ? (progress.done / progress.total) * 100
                  : null
              }
            />
          </>
        )}
        <FButton
          variant="primary"
          size="sm"
          disabled={selected.size === 0 || progress !== null}
          onClick={() => void runImport()}
        >
          <icons.IconDownload />
          {selected.size > 0
            ? `Import ${selected.size} original${selected.size === 1 ? "" : "s"}`
            : "Import originals"}
        </FButton>
      </footer>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <PluginShell>
    <App />
  </PluginShell>,
);
