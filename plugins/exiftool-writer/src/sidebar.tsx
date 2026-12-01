// The metadata sidebar panel (extensions plan 6.1.3, M4): one action that
// writes this item's metadata into its file, and a link to every raw tag.
// The built-in Camera & File Details section shows the common tags.
import { refern } from "@refern/plugin-sdk";
import { FButton, FCheckbox, PluginShell } from "@refern/plugin-sdk/ui";
import { useState } from "react";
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

function SyncPanel() {
  const entityId = frameContext().entityIds?.[0] ?? null;
  const [state, setState] = useState<State>({ kind: "idle" });
  const [dontAsk, setDontAsk] = useState(false);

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

  return (
    <div className="flex flex-col gap-2 font-sans text-xs text-on-background">
      <div className="flex flex-wrap items-center gap-2">
        <FButton
          variant="outline"
          size="xs"
          disabled={!entityId || state.kind === "writing"}
          onClick={() => void write(false)}
        >
          {state.kind === "writing" ? "Writing..." : "Sync metadata to file"}
        </FButton>
        <FButton variant="ghost" disabled={!entityId} onClick={inspect}>
          Inspect all raw ExifTool tags...
        </FButton>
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
