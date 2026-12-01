// Every tag ExifTool reads from one file (`exiftool -j -G1 -s`, read-only,
// at most 256 KB), grouped and searchable: MakerNotes, video atoms and
// PDF/PSD tags that the built-in Camera & File Details section (M4) does not
// read.
import { refern } from "@refern/plugin-sdk";
import { PluginShell, SearchField } from "@refern/plugin-sdk/ui";
import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { errorText, resolveFileIds } from "./shared.ts";

interface Loaded {
  name: string;
  groups: [string, [string, string][]][];
  count: number;
}

/** A tag value as one line of text. */
function show(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  return JSON.stringify(value);
}

/** `Group:Tag` keys into sorted groups of `[tag, value]` rows. */
function group(tags: Record<string, unknown>): Loaded["groups"] {
  const groups = new Map<string, [string, string][]>();
  for (const [key, value] of Object.entries(tags)) {
    const at = key.indexOf(":");
    const name = at > 0 ? key.slice(0, at) : "Other";
    const tag = at > 0 ? key.slice(at + 1) : key;
    let rows = groups.get(name);
    if (!rows) groups.set(name, (rows = []));
    rows.push([tag, show(value)]);
  }
  return [...groups.entries()];
}

function Inspector() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let live = true;
    (async () => {
      const [entityId] = await resolveFileIds();
      if (!entityId) throw new Error("Select one file to inspect.");
      const [tags, item] = await Promise.all([
        refern.tools.exiftool.inspect({ entityId }),
        refern.items.get({ id: entityId }),
      ]);
      if (live)
        setLoaded({
          name: item.item.name,
          groups: group(tags),
          count: Object.keys(tags).length,
        });
    })().catch((e: unknown) => {
      if (live) setError(errorText(e));
    });
    return () => {
      live = false;
    };
  }, []);

  const shown = useMemo(() => {
    if (!loaded) return [];
    const q = query.trim().toLowerCase();
    if (!q) return loaded.groups;
    return loaded.groups
      .map(
        ([name, rows]) =>
          [
            name,
            name.toLowerCase().includes(q)
              ? rows
              : rows.filter(
                  ([tag, value]) =>
                    tag.toLowerCase().includes(q) ||
                    value.toLowerCase().includes(q),
                ),
          ] as [string, [string, string][]],
      )
      .filter(([, rows]) => rows.length > 0);
  }, [loaded, query]);

  if (error)
    return (
      <p className="px-4 font-sans text-xs text-danger" role="alert">
        {error}
      </p>
    );
  if (!loaded)
    return <p className="px-4 font-sans text-xs text-muted">Reading tags...</p>;

  return (
    <div
      // Focusable, so a click on text keeps the focus here; the search
      // field's Escape returns focus here, and the next one closes (SDK).
      tabIndex={-1}
      data-escape-scope
      className="flex h-full flex-col gap-3 font-sans text-on-background outline-none"
    >
      <div className="flex items-center gap-3 px-4">
        <SearchField
          value={query}
          onValueChange={setQuery}
          ariaLabel="Search tags"
          placeholder="Search tags and values"
          className="flex-1"
        />
        <span className="shrink-0 truncate text-[10px] text-muted">
          {loaded.name} - {loaded.count.toLocaleString()} tags
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-4 pb-4">
        {shown.length === 0 ? (
          <p className="text-xs text-muted">No tag matches.</p>
        ) : (
          <table className="w-full table-fixed border-collapse text-xs">
            <colgroup>
              <col className="w-2/5" />
              <col />
            </colgroup>
            {shown.map(([name, rows]) => (
              <tbody key={name} data-group={name}>
                <tr>
                  <th
                    colSpan={2}
                    className="sticky top-0 bg-surface pb-1 pt-3 text-left text-[10px] font-semibold text-muted"
                  >
                    {name}
                  </th>
                </tr>
                {rows.map(([tag, value]) => (
                  <tr key={tag} className="align-top">
                    <td className="truncate py-0.5 pr-3 text-muted" title={tag}>
                      {tag}
                    </td>
                    <td className="break-words py-0.5 select-text">{value}</td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        )}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <PluginShell>
    <Inspector />
  </PluginShell>,
);
