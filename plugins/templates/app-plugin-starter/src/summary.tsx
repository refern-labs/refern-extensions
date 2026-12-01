// The Selection Summary dialog (manifest.json: command and dialog panel
// "summary"; a command whose id names a dialog panel opens that dialog).
// It reads the selection as a handle, one page at a time, never as one
// array: a selection can hold millions of items.
import { refern } from "@refern/plugin-sdk";
import {
  FButton,
  PluginShell,
  ProgressBar,
  TagChip,
} from "@refern/plugin-sdk/ui";
import "@refern/plugin-sdk/ui.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { errorText, type Item } from "./shared";
import "./styles.css";

interface Summary {
  count: number;
  items: Item[];
  topTags: { name: string; count: number }[];
}

type State =
  | { kind: "loading" }
  | { kind: "empty" }
  | { kind: "error"; message: string }
  | ({ kind: "ready" } & Summary);

/** The current selection's size, its first items and their common tags. */
async function readSummary(): Promise<Summary | null> {
  const settings = await refern.settings.getAll();
  const limit =
    typeof settings.listLimit === "number" ? settings.listLimit : 20;
  const selection = await refern.selection.current();
  if (!selection) return null;
  try {
    const page = await refern.selection.page({
      selection: selection.handle,
      limit,
    });
    const tags = new Map<string, number>();
    for (const item of page.items)
      for (const tag of item.tags ?? [])
        tags.set(tag.name, (tags.get(tag.name) ?? 0) + 1);
    const topTags = [...tags]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name, count]) => ({ name, count }));
    return { count: selection.count, items: page.items, topTags };
  } finally {
    // Free the handle now; refern also ends it after 5 idle minutes.
    void refern.selection
      .release({ selection: selection.handle })
      .catch(() => {});
  }
}

function SelectionSummary() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const generation = useRef(0);

  const load = useCallback(() => {
    const current = ++generation.current;
    setState({ kind: "loading" });
    readSummary().then(
      (summary) => {
        if (current !== generation.current) return;
        setState(summary ? { kind: "ready", ...summary } : { kind: "empty" });
      },
      (error: unknown) => {
        if (current !== generation.current) return;
        setState({ kind: "error", message: errorText(error) });
      },
    );
  }, []);

  useEffect(() => {
    load();
    // Follow the app: another selection, or new settings for this plugin.
    const stops = [
      refern.on("selection.changed", load),
      refern.on("settings.changed", load),
    ];
    return () => stops.forEach((stop) => stop());
  }, [load]);

  return (
    <div className="page">
      {state.kind === "loading" && (
        <ProgressBar aria-label="Reading the selection" />
      )}
      {state.kind === "empty" && (
        <p className="muted">
          Select items in refern, then run Show Selection Summary again.
        </p>
      )}
      {state.kind === "error" && <p className="error">{state.message}</p>}
      {state.kind === "ready" && (
        <>
          <p className="heading">
            {state.count} {state.count === 1 ? "item" : "items"} selected
          </p>
          {state.count > state.items.length && (
            <p className="muted">
              The list shows the first {state.items.length}. Change the number
              in Settings &gt; Extensions.
            </p>
          )}
          {state.topTags.length > 0 && (
            <div className="row">
              {state.topTags.map((tag) => (
                <TagChip key={tag.name}>
                  {tag.name} ({tag.count})
                </TagChip>
              ))}
            </div>
          )}
          <ul className="list">
            {state.items.map((item) => (
              <li key={item.id}>
                <span className="name">{item.name}</span>
                <span className="muted">
                  {item.width && item.height
                    ? `${item.width} x ${item.height}`
                    : item.kind}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="row">
        <FButton variant="outline" size="sm" onClick={load}>
          Refresh
        </FButton>
        <span className="spacer" />
        <FButton
          variant="outline"
          size="sm"
          onClick={() =>
            void refern.ui
              .toast({ message: "Hello from your plugin.", kind: "success" })
              .catch(() => {})
          }
        >
          Say Hello
        </FButton>
        <FButton
          variant="primary"
          size="sm"
          onClick={() => void refern.ui.closeOverlay().catch(() => {})}
        >
          Done
        </FButton>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <PluginShell>
    <SelectionSummary />
  </PluginShell>,
);
