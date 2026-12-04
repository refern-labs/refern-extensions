// The metadata sidebar panel: one action that
// writes this item's metadata into its file, and a link to every raw tag.
// The built-in Camera & File Details section shows the common tags. Each
// shows only when the host says it can work on this file now
// (`tools.exiftool.status` with the item).
import { refern } from "@refern/plugin-sdk";
import { FButton, FCheckbox, PluginShell } from "@refern/plugin-sdk/ui";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  errorText,
  frameContext,
  loadSettings,
  needsConfirm,
  requestFields,
  setSkipsConfirm,
  skipsConfirm,
  togglesFrom,
  writeInBatches,
} from "./shared.ts";

type State =
  | { kind: "idle" }
  | { kind: "confirm" }
  | { kind: "writing" }
  | { kind: "result"; text: string; error: boolean };

/** What ExifTool can do with this item's file now; null while asked. */
interface Access {
  installed: boolean;
  canWrite: boolean;
  canInspect: boolean;
}

function SyncPanel() {
  const entityId = frameContext().entityIds?.[0] ?? null;
  const [state, setState] = useState<State>({ kind: "idle" });
  const [dontAsk, setDontAsk] = useState(false);
  const [access, setAccess] = useState<Access | null>(null);

  // The frame remounts for another item. A change of the ExifTool setup or
  // of this plugin's settings asks again.
  useEffect(() => {
    if (!entityId) return;
    let live = true;
    const check = () =>
      refern.tools.exiftool.status({ entityId }).then(
        (status) => {
          if (live)
            setAccess({
              installed: status.installed,
              canWrite: status.canWrite === true,
              canInspect: status.canInspect === true,
            });
        },
        () => {
          if (live)
            setAccess({ installed: false, canWrite: false, canInspect: false });
        },
      );
    void check();
    const stop = refern.on("settings.changed", () => void check());
    return () => {
      live = false;
      stop();
    };
  }, [entityId]);

  const write = async (confirmed: boolean) => {
    if (!entityId) return;
    try {
      const settings = await loadSettings();
      if (!confirmed && needsConfirm(1, settings, await skipsConfirm())) {
        setState({ kind: "confirm" });
        return;
      }
      if (confirmed && dontAsk) await setSkipsConfirm(true);
      setState({ kind: "writing" });
      const outcome = await writeInBatches(
        [entityId],
        { ...requestFields(togglesFrom(settings), settings), mode: "inPlace" },
        () => {},
        () => false,
      );
      const text =
        outcome.updated > 0
          ? "Written into the file."
          : outcome.skippedReadOnly > 0
            ? "Not written: the file is read-only."
            : outcome.skippedUnsupported > 0
              ? "Not written: ExifTool cannot write this format."
              : outcome.skippedPlaceholder > 0
                ? "Not written: the file is not downloaded from cloud storage."
                : "Not written: ExifTool could not write the file.";
      setState({ kind: "result", text, error: outcome.updated === 0 });
    } catch (error) {
      setState({ kind: "result", text: errorText(error), error: true });
    }
  };

  const inspect = () => {
    if (!entityId) return;
    refern.ui
      .openDialog({ panelId: "inspectRawTags", context: { entityId } })
      .catch((error: unknown) =>
        setState({ kind: "result", text: errorText(error), error: true }),
      );
  };

  if (state.kind === "confirm")
    return (
      <div className="flex flex-col gap-2 font-sans text-xs text-on-background">
        <p>Write this item's metadata into the file on disk?</p>
        <label className="flex items-center gap-2 text-[10px] text-muted">
          <FCheckbox checked={dontAsk} onCheckedChange={setDontAsk} />
          Don't ask again for 20 or fewer files
        </label>
        <div className="flex gap-2">
          <FButton variant="primary" size="xs" onClick={() => void write(true)}>
            Write
          </FButton>
          <FButton
            variant="outline"
            size="xs"
            onClick={() => setState({ kind: "idle" })}
          >
            Cancel
          </FButton>
        </div>
      </div>
    );

  if (!access) return null;
  if (!access.canWrite && !access.canInspect)
    return (
      <p
        className="font-sans text-[10px] text-muted"
        data-testid="exiftool-sync-unavailable"
      >
        {!access.installed
          ? "Set up ExifTool on the Extensions page to write metadata into files."
          : "ExifTool cannot read or write this file."}
      </p>
    );

  return (
    <div className="flex flex-col gap-2 font-sans text-xs text-on-background">
      <div className="flex flex-wrap items-center gap-2">
        {access.canWrite && (
          <FButton
            variant="filled"
            size="xs"
            disabled={state.kind === "writing"}
            onClick={() => void write(false)}
          >
            {state.kind === "writing" ? "Writing..." : "Sync metadata to file"}
          </FButton>
        )}
        {access.canInspect && (
          <FButton variant="ghost" onClick={inspect}>
            Inspect all raw ExifTool tags...
          </FButton>
        )}
      </div>
      {state.kind === "result" && (
        <p
          className={`text-[10px] ${state.error ? "text-danger" : "text-muted"}`}
          role="status"
          data-testid="exiftool-sync-result"
        >
          {state.text}
        </p>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <PluginShell>
    <SyncPanel />
  </PluginShell>,
);
