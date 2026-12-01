// The Search Web Address in Browser dialog (manifest `panels` id `browser`):
// opens the item's https web address in a browser engine.
import { refern } from "@refern/plugin-sdk";
import { FButton, PluginShell, usePluginContext } from "@refern/plugin-sdk/ui";
import type { Item } from "@refern/sdk/types";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BROWSER_ENGINES } from "./browserEngines.ts";
import { targetItem } from "./library.ts";

function Browser() {
  const { init } = usePluginContext();
  const [item, setItem] = useState<Item | null | undefined>(undefined);
  useEffect(() => {
    targetItem(init.context).then(setItem, () => setItem(null));
  }, [init.context]);

  if (item === undefined) return <p className="p-4 text-muted">Loading...</p>;
  const address = item?.sourceUrl?.startsWith("https://")
    ? item.sourceUrl
    : null;
  return (
    <div className="flex h-full flex-col gap-4 bg-background p-4">
      {address ? (
        <>
          <p className="text-muted">Search this web address in your browser:</p>
          <p className="break-all">{address}</p>
          <div className="flex flex-col gap-2">
            {BROWSER_ENGINES.map((engine) => (
              <FButton
                key={engine.name}
                variant="outline"
                size="sm"
                onClick={() =>
                  void refern.ui
                    .openExternal({ url: engine.url(address) })
                    .catch(() => {})
                }
              >
                {engine.name}
              </FButton>
            ))}
          </div>
        </>
      ) : (
        <p className="text-muted">
          {item
            ? "This item has no https web address. Use Find Higher-Res / Source to search with the image itself."
            : "Select an item first."}
        </p>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <PluginShell>
    <Browser />
  </PluginShell>,
);
