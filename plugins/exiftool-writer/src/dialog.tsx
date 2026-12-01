// The write / export dialog (extensions plan 6.1.2): which files, which
// fields, in place or as copies; a question before an in-place write; then
// progress with Stop and a summary.
import { refern } from "@refern/plugin-sdk";
import {
  FButton,
  FCheckbox,
  FToggleGroup,
  PluginShell,
  ProgressBar,
} from "@refern/plugin-sdk/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  CONFIRM_LIMIT,
  DESCRIPTION_HINT,
  emptyOutcome,
  errorText,
  files,
  frameContext,
  keepOpenOnEscape,
  loadSettings,
  needsConfirm,
  requestFields,
  resolveFileIds,
  setSkipsConfirm,
  skipsConfirm,
  togglesFrom,
  writeInBatches,
  WriteRunError,
  type FieldKey,
  type FieldToggles,
  type WriteOutcome,
  type WriterSettings,
} from "./shared.ts";

type Mode = "inPlace" | "exportCopies";

type Step =
  | { kind: "loading" }
  | { kind: "form" }
  | { kind: "confirm" }
  | { kind: "running"; outcome: WriteOutcome }
  | { kind: "done"; outcome: WriteOutcome; error: string | null };

interface Loaded {
  ids: string[];
  settings: WriterSettings;
  toolReady: boolean;
  skipped: boolean;
}

const FIELD_LABELS: Record<FieldKey, string> = {
  keywords: "Tags",
  hierarchicalKeywords: "Tag hierarchies",
  creators: "Creators",
  description: "Description",
  rating: "Rating",
  source: "Source name",
  copyright: "Copyright notice",
};

function Dialog() {
  const [mode, setMode] = useState<Mode>(() =>
    frameContext().commandId === "exportCopies" ? "exportCopies" : "inPlace",
  );
  const [step, setStep] = useState<Step>({ kind: "loading" });
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toggles, setToggles] = useState<FieldToggles | null>(null);
  const [folder, setFolder] = useState<{ folder: string; name: string } | null>(
    null,
  );
  const [dontAsk, setDontAsk] = useState(false);
  const stop = useRef(false);

  useEffect(() => {
    let live = true;
    Promise.all([
      resolveFileIds(),
      loadSettings(),
      refern.tools.exiftool.status(),
      skipsConfirm(),
    ]).then(
      ([ids, settings, status, skipped]) => {
        if (!live) return;
        setLoaded({ ids, settings, toolReady: status.installed, skipped });
        setToggles(togglesFrom(settings));
        setStep({ kind: "form" });
      },
      (error: unknown) => {
        if (live) setLoadError(errorText(error));
      },
    );
    return () => {
      live = false;
    };
  }, []);

  if (loadError) return <Message text={loadError} />;
  if (!loaded || !toggles || step.kind === "loading")
    return <Message text="Counting files..." />;

  const { ids, settings } = loaded;
  const count = ids.length;
  const anyField = Object.values(toggles).some(Boolean);

  const run = async () => {
    stop.current = false;
    if (step.kind === "confirm" && dontAsk && count <= CONFIRM_LIMIT)
      await setSkipsConfirm(true);
    setStep({ kind: "running", outcome: emptyOutcome() });
    try {
      const outcome = await writeInBatches(
        ids,
        {
          ...requestFields(toggles, settings),
          mode,
          ...(mode === "exportCopies" && folder
            ? { exportFolder: folder.folder }
            : {}),
        },
        (progress) => setStep({ kind: "running", outcome: progress }),
        () => stop.current,
      );
      setStep({ kind: "done", outcome, error: null });
    } catch (error) {
      setStep({
        kind: "done",
        outcome:
          error instanceof WriteRunError ? error.outcome : emptyOutcome(),
        error: errorText(error),
      });
    }
  };

  const start = () => {
    if (mode === "inPlace" && needsConfirm(count, settings, loaded.skipped))
      setStep({ kind: "confirm" });
    else void run();
  };

  const pickFolder = async () => {
    try {
      const picked = await refern.ui.pickExportFolder();
      if (picked) setFolder(picked);
    } catch (error) {
      void refern.ui.toast({ message: errorText(error), kind: "error" });
    }
  };

  const close = () => void refern.ui.closeOverlay();

  if (step.kind === "confirm")
    return (
      <Layout
        footer={
          <>
            <FButton
              variant="outline"
              size="sm"
              onClick={() => setStep({ kind: "form" })}
            >
              Back
            </FButton>
            <FButton variant="primary" size="sm" onClick={() => void run()}>
              Write into {files(count)}
            </FButton>
          </>
        }
      >
        <p className="text-xs font-semibold">
          Write metadata into {files(count)} on disk?
        </p>
        <InPlaceNote />
        <p className="text-xs text-muted">
          refern keeps no copy of the old files. Undo in refern does not change
          the files back.
        </p>
        {count <= CONFIRM_LIMIT && (
          <label className="flex items-center gap-2 text-xs">
            <FCheckbox checked={dontAsk} onCheckedChange={setDontAsk} />
            Don't ask again for {CONFIRM_LIMIT} or fewer files
          </label>
        )}
      </Layout>
    );

  if (step.kind === "running" || step.kind === "done") {
    const { outcome } = step;
    const running = step.kind === "running";
    const verb = mode === "inPlace" ? "Writing" : "Exporting";
    return (
      <Layout
        closable={!running}
        footer={
          running ? (
            <FButton
              variant="outline"
              size="sm"
              disabled={stop.current}
              onClick={() => {
                stop.current = true;
                setStep({ ...step });
              }}
            >
              {stop.current ? "Stopping..." : "Stop"}
            </FButton>
          ) : (
            <FButton variant="filled" size="sm" onClick={close}>
              Close
            </FButton>
          )
        }
      >
        <p className="text-xs" data-testid="exiftool-progress-text">
          {running
            ? `${verb} ${outcome.done.toLocaleString()} of ${files(count)}...`
            : outcome.stopped
              ? `Stopped after ${outcome.done.toLocaleString()} of ${files(count)}.`
              : "Done."}
        </p>
        <ProgressBar
          value={count === 0 ? 100 : (outcome.done / count) * 100}
          size="md"
          tone="primary"
          aria-label="Progress"
        />
        {!running && <Summary outcome={outcome} mode={mode} />}
        {step.kind === "done" && step.error && (
          <p className="text-xs text-danger" role="alert">
            {step.error}
          </p>
        )}
      </Layout>
    );
  }

  const fieldKeys = (Object.keys(FIELD_LABELS) as FieldKey[]).filter(
    (key) => key !== "copyright" || settings.copyrightTemplate !== "",
  );
  const blocked =
    count === 0 ||
    !anyField ||
    !loaded.toolReady ||
    (mode === "exportCopies" && !folder);

  return (
    <Layout
      footer={
        <>
          <FButton variant="outline" size="sm" onClick={close}>
            Cancel
          </FButton>
          <FButton
            variant="primary"
            size="sm"
            disabled={blocked}
            onClick={start}
          >
            {mode === "inPlace"
              ? `Write into ${files(count)}`
              : `Export ${files(count)}`}
          </FButton>
        </>
      }
    >
      <p className="text-xs" data-testid="exiftool-file-count">
        {count === 0 ? "No files here to write." : `${files(count)} selected.`}
      </p>
      <FToggleGroup
        value={mode}
        onValueChange={(value) => setMode(value as Mode)}
        ariaLabel="Where to write"
        size="field"
        options={[
          { value: "inPlace", label: "Write into the files" },
          { value: "exportCopies", label: "Export copies" },
        ]}
      />
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-[10px] text-muted">Fields</legend>
        {fieldKeys.map((key) => (
          <label key={key} className="flex items-center gap-2 text-xs">
            <FCheckbox
              checked={toggles[key]}
              onCheckedChange={(checked) =>
                setToggles({ ...toggles, [key]: checked })
              }
            />
            {FIELD_LABELS[key]}
            {key === "description" && (
              <span className="text-[10px] text-muted">
                {DESCRIPTION_HINT[settings.writeDescription]}
              </span>
            )}
            {key === "copyright" && (
              <span className="truncate text-[10px] text-muted">
                {settings.copyrightTemplate}
              </span>
            )}
          </label>
        ))}
      </fieldset>
      {mode === "inPlace" ? (
        <InPlaceNote />
      ) : (
        <div className="flex items-center gap-2">
          <FButton
            variant="outline"
            size="sm"
            onClick={() => void pickFolder()}
          >
            Choose folder...
          </FButton>
          <span className="truncate text-xs text-muted">
            {folder ? folder.name : "No folder chosen"}
          </span>
        </div>
      )}
      {!loaded.toolReady && (
        <p className="text-xs text-danger" role="alert">
          ExifTool is not set up. Download it or choose it in Settings &gt;
          Extensions &gt; ExifTool Metadata Writer.
        </p>
      )}
      {mode === "inPlace" && loaded.skipped && (
        <FButton
          variant="ghost"
          onClick={() => {
            void setSkipsConfirm(false);
            setLoaded({ ...loaded, skipped: false });
          }}
        >
          Ask before writing into {CONFIRM_LIMIT} or fewer files again
        </FButton>
      )}
    </Layout>
  );
}

function InPlaceNote() {
  return (
    <p className="text-xs text-muted">
      Updates files on disk, skips read-only files, and re-uploads modified
      originals if this workspace is synced to refern Cloud.
    </p>
  );
}

function Summary({ outcome, mode }: { outcome: WriteOutcome; mode: Mode }) {
  const rows: [string, number, string][] = [
    [mode === "inPlace" ? "Updated" : "Exported", outcome.updated, "updated"],
    ["Skipped, read-only", outcome.skippedReadOnly, "skippedReadOnly"],
    [
      "Skipped, format ExifTool cannot write",
      outcome.skippedUnsupported,
      "skippedUnsupported",
    ],
    [
      "Skipped, not downloaded from cloud storage",
      outcome.skippedPlaceholder,
      "skippedPlaceholder",
    ],
    ["Failed", outcome.failed, "failed"],
  ];
  return (
    <dl className="flex flex-col gap-1 text-xs" data-testid="exiftool-summary">
      {rows
        .filter(([, n], i) => i === 0 || n > 0)
        .map(([label, n, key]) => (
          <div key={key} className="flex justify-between gap-4">
            <dt className={key === "failed" ? "text-danger" : "text-muted"}>
              {label}
            </dt>
            <dd data-count={key} className="tabular-nums">
              {n.toLocaleString()}
            </dd>
          </div>
        ))}
    </dl>
  );
}

function Layout({
  children,
  footer,
  closable = true,
}: {
  children: ReactNode;
  footer: ReactNode;
  /** False while a write runs: closing would lose its summary. */
  closable?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  // A step change removes the button that had focus, which leaves it on
  // <body>, where `onKeyDown` does not see Escape. Only while the frame has
  // focus.
  useEffect(() => {
    if (document.hasFocus() && document.activeElement === document.body)
      root.current?.focus({ preventScroll: true });
  });
  return (
    <div
      ref={root}
      // Focusable, so a click on text or empty space keeps the focus here
      // and Escape reaches `onKeyDown`; a text field's Escape returns here.
      // The SDK closes the dialog on Escape unless a write runs.
      tabIndex={-1}
      data-escape-scope
      className="flex h-full flex-col font-sans text-on-background outline-none"
      onKeyDown={closable ? undefined : keepOpenOnEscape}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto px-4 pb-4">
        {children}
      </div>
      <div className="flex justify-end gap-2 px-4 pb-4">{footer}</div>
    </div>
  );
}

function Message({ text }: { text: string }) {
  return <p className="px-4 text-xs text-muted">{text}</p>;
}

createRoot(document.getElementById("root")!).render(
  <PluginShell>
    <Dialog />
  </PluginShell>,
);
