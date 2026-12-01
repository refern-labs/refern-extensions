// The metadata sidebar panel (manifest.json: panel "details", shown when
// one item is selected). refern opens the frame with the context
// `{ workspaceId, entityIds: [id] }` and opens it again for each new item.
import { refern } from "@refern/plugin-sdk";
import { PluginShell, usePluginContext } from "@refern/plugin-sdk/ui";
import "@refern/plugin-sdk/ui.css";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { errorText, type Item } from "./shared";
import "./styles.css";

function ItemDetails() {
  const { init } = usePluginContext();
  const context = init.context as { entityIds?: string[] } | undefined;
  const id = context?.entityIds?.[0];
  const [item, setItem] = useState<Item | null>(null);
  const [thumbnail, setThumbnail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    let live = true;
    let url: string | null = null;
    const load = () =>
      refern.items.get({ id }).then(
        (result) => live && setItem(result.item),
        (reason: unknown) => live && setError(errorText(reason)),
      );
    void load();
    // Preview bytes, never a file path. A blob: URL is allowed by the
    // frame's content security policy; a web address is not.
    refern.items.getThumbnail({ id, maxEdge: 144 }).then(
      ({ bytes, mimeType }) => {
        if (!live) return;
        url = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
        setThumbnail(url);
      },
      // No thumbnail yet (a new file, a folder): show the text only.
      () => {},
    );
    // Changes that the Local API and extensions write arrive as
    // items.changed (edits in refern's own panels do not send it).
    const stop = refern.on("items.changed", () => void load());
    return () => {
      live = false;
      stop();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id]);

  if (!id) return <p className="muted">Select one item.</p>;
  if (error) return <p className="error">{error}</p>;
  return (
    <div className="sidebar">
      {thumbnail && <img className="thumb" src={thumbnail} alt="" />}
      <div>
        <p className="heading">{item?.name ?? "Loading..."}</p>
        {item && (
          <>
            <p className="muted">
              {item.width && item.height
                ? `${item.width} x ${item.height} ${item.extension ?? ""}`
                : item.kind}
            </p>
            <p className="muted">
              {item.tags.length} {item.tags.length === 1 ? "tag" : "tags"}
              {item.rating ? `, rated ${item.rating}` : ""}
            </p>
          </>
        )}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <PluginShell>
    <ItemDetails />
  </PluginShell>,
);
