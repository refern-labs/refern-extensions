// The slice configurator (manifest `panels` id `configure`, a dialog): pick a
// slice of the top ring or a nested ring and set what it does.
import { refern, type CommandInfo } from "@refern/plugin-sdk";
import {
  FButton,
  FTextField,
  FToggleGroup,
  MenuButton,
  PluginShell,
  SearchField,
  TagChip,
} from "@refern/plugin-sdk/ui";
import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  defaultConfig,
  emptyMacro,
  emptySlices,
  loadConfig,
  saveConfig,
  SLICE_COUNT,
  type FlagChange,
  type PieConfig,
  type Slice,
  type SliceAction,
  type Slices,
  type TagMacro,
} from "./config.ts";

type Kind = "empty" | SliceAction["type"];

const KIND_OPTIONS: { value: Kind; label: string }[] = [
  { value: "empty", label: "Empty" },
  { value: "command", label: "Command" },
  { value: "macro", label: "Tag macro" },
  { value: "ring", label: "Ring" },
];

const FLAG_OPTIONS: { value: FlagChange; label: string }[] = [
  { value: "keep", label: "Keep" },
  { value: "on", label: "On" },
  { value: "off", label: "Off" },
];

const RATING_OPTIONS = [
  { value: "keep", label: "Keep" },
  { value: "0", label: "None" },
  ...[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: `${n}` })),
];

/** The ring at `path` (indices of ring slices from the top). */
function ringAt(root: Slices, path: number[]): Slices {
  let ring = root;
  for (const index of path) {
    const action = ring[index]?.action;
    if (action?.type !== "ring") return ring;
    ring = action.slices;
  }
  return ring;
}

/** A copy of `root` with the ring at `path` replaced by `update(ring)`. */
function updateRing(
  root: Slices,
  path: number[],
  update: (ring: Slices) => Slices,
): Slices {
  if (path.length === 0) return update(root);
  const [first, ...rest] = path;
  return root.map((slice, index) => {
    if (index !== first || slice?.action.type !== "ring") return slice;
    return {
      ...slice,
      action: {
        type: "ring",
        slices: updateRing(slice.action.slices, rest, update),
      },
    };
  });
}

const splitTags = (text: string) =>
  [
    ...new Set(
      text
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  ].slice(0, 20);

function newAction(kind: Kind): SliceAction | null {
  switch (kind) {
    case "command":
      return { type: "command", commandId: "" };
    case "macro":
      return emptyMacro();
    case "ring":
      return { type: "ring", slices: emptySlices() };
  }
  return null;
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1.5">
      <span
        aria-hidden="true"
        className="text-[10px] font-medium uppercase tracking-wide text-muted"
      >
        {label}
      </span>
      {children}
    </div>
  );
}

function TagsField({
  label,
  tags,
  onChange,
}: {
  label: string;
  tags: string[];
  onChange: (tags: string[]) => void;
}) {
  const [text, setText] = useState(tags.join(", "));
  return (
    <Field label={label}>
      <FTextField
        value={text}
        aria-label={label}
        placeholder="Tag names, separated by commas"
        onChange={(event) => {
          setText(event.target.value);
          onChange(splitTags(event.target.value));
        }}
      />
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {tags.map((tag) => (
            <TagChip key={tag} density="compact">
              {tag}
            </TagChip>
          ))}
        </div>
      )}
    </Field>
  );
}

function MacroEditor({
  macro,
  onChange,
}: {
  macro: TagMacro;
  onChange: (macro: TagMacro) => void;
}) {
  const flag = (key: "favourite" | "nsfw" | "pixelated", label: string) => (
    <Field label={label}>
      <FToggleGroup
        size="sm"
        value={macro[key]}
        ariaLabel={label}
        options={FLAG_OPTIONS}
        onValueChange={(value) =>
          onChange({ ...macro, [key]: value as FlagChange })
        }
      />
    </Field>
  );
  return (
    <div className="flex flex-col gap-4">
      <TagsField
        label="Add tags"
        tags={macro.addTags}
        onChange={(addTags) => onChange({ ...macro, addTags })}
      />
      <TagsField
        label="Remove tags"
        tags={macro.removeTags}
        onChange={(removeTags) => onChange({ ...macro, removeTags })}
      />
      <Field label="Rating">
        <FToggleGroup
          size="field"
          value={macro.rating === null ? "keep" : String(macro.rating)}
          ariaLabel="Rating"
          options={RATING_OPTIONS}
          onValueChange={(value) =>
            onChange({
              ...macro,
              rating: value === "keep" ? null : Number(value),
            })
          }
        />
      </Field>
      <div className="grid grid-cols-3 gap-4">
        {flag("favourite", "Favourite")}
        {flag("nsfw", "NSFW")}
        {flag("pixelated", "Pixelated")}
      </div>
      <p className="text-[10px] text-muted">
        Runs on the selected items as one change. Undo it with Ctrl+Z (Cmd+Z on
        a Mac), or in Settings, Local API, Extension changes.
      </p>
    </div>
  );
}

function CommandPicker({
  commands,
  value,
  onChange,
}: {
  commands: CommandInfo[] | null;
  value: string;
  onChange: (command: CommandInfo) => void;
}) {
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (commands ?? []).filter(
      (command) =>
        !needle ||
        command.title.toLowerCase().includes(needle) ||
        command.id.toLowerCase().includes(needle),
    );
  }, [commands, query]);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <SearchField
        value={query}
        onValueChange={setQuery}
        placeholder="Search commands"
        ariaLabel="Search commands"
      />
      <div
        className="min-h-0 flex-1 overflow-y-auto rounded-md border border-on-background/10 p-1"
        role="listbox"
        aria-label="Commands"
      >
        {commands === null && <p className="p-2 text-muted">Loading...</p>}
        {shown.map((command) => (
          <MenuButton
            key={command.id}
            role="option"
            selected={command.id === value}
            label={command.title}
            shortcut={command.shortcut ?? undefined}
            onClick={() => onChange(command)}
          />
        ))}
        {commands !== null && shown.length === 0 && (
          <p className="p-2 text-muted">No command matches.</p>
        )}
      </div>
    </div>
  );
}

const PREVIEW = 220;
function RingPreview({
  ring,
  selected,
  onSelect,
}: {
  ring: Slices;
  selected: number;
  onSelect: (index: number) => void;
}) {
  const c = PREVIEW / 2;
  const step = 360 / SLICE_COUNT;
  const point = (r: number, deg: number) => {
    const rad = (deg * Math.PI) / 180;
    return [c + r * Math.cos(rad), c + r * Math.sin(rad)];
  };
  return (
    <svg width={PREVIEW} height={PREVIEW} className="block select-none">
      {ring.map((slice, index) => {
        const mid = -90 + index * step;
        const [ax, ay] = point(100, mid - step / 2 + 1);
        const [bx, by] = point(100, mid + step / 2 - 1);
        const [cx, cy] = point(24, mid + step / 2 - 1);
        const [dx, dy] = point(24, mid - step / 2 + 1);
        const [lx, ly] = point(64, mid);
        const active = index === selected;
        return (
          <g
            key={index}
            role="button"
            aria-label={`Slice ${index + 1}: ${slice?.label ?? "empty"}`}
            aria-pressed={active}
            className="cursor-pointer"
            onClick={() => onSelect(index)}
          >
            <path
              d={`M${ax},${ay} A100,100 0 0 1 ${bx},${by} L${cx},${cy} A24,24 0 0 0 ${dx},${dy} Z`}
              className={
                active
                  ? "fill-primary"
                  : slice
                    ? "fill-on-background/10"
                    : "fill-on-background/[0.04]"
              }
            />
            <text
              x={lx}
              y={ly}
              textAnchor="middle"
              dominantBaseline="central"
              className={`pointer-events-none text-[10px] ${
                active ? "fill-on-primary" : "fill-on-background"
              }`}
            >
              {slice ? slice.label.slice(0, 10) : index + 1}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function Configurator() {
  const [config, setConfig] = useState<PieConfig | null>(null);
  const [saved, setSaved] = useState<string>("");
  const [commands, setCommands] = useState<CommandInfo[] | null>(null);
  /** Ring slices opened, from the top ring. */
  const [path, setPath] = useState<number[]>([]);
  const [selected, setSelected] = useState(0);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    void loadConfig().then((loaded) => {
      setConfig(loaded);
      setSaved(JSON.stringify(loaded));
    });
    void refern.commands
      .list()
      .then(setCommands)
      .catch(() => setCommands([]));
  }, []);

  if (!config) return <p className="p-4 text-muted">Loading the slices...</p>;

  const ring = ringAt(config.slices, path);
  const slice = ring[selected];
  const kind: Kind = slice ? slice.action.type : "empty";
  const dirty = JSON.stringify(config) !== saved;
  const titles = new Map((commands ?? []).map((c) => [c.id, c.title]));

  const setSlice = (next: Slice | null) =>
    setConfig({
      ...config,
      slices: updateRing(config.slices, path, (current) =>
        current.map((entry, index) => (index === selected ? next : entry)),
      ),
    });

  const changeKind = (value: string) => {
    const action = newAction(value as Kind);
    if (!action) return setSlice(null);
    // Nested rings hold no further rings.
    if (action.type === "ring" && path.length > 0) return;
    setSlice({ label: slice?.label ?? `Slice ${selected + 1}`, action });
  };

  const breadcrumbs = path.map((index, depth) => {
    const parent = ringAt(config.slices, path.slice(0, depth));
    return parent[index]?.label ?? "Ring";
  });

  async function save() {
    try {
      await saveConfig(config!);
      setSaved(JSON.stringify(config));
      setStatus("Saved. The next Pie Menu you open uses these slices.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex min-h-0 flex-1 gap-6 p-4">
        <div className="flex w-[240px] shrink-0 flex-col gap-4">
          <div className="flex min-h-6 items-center gap-1 text-[10px] text-muted">
            <button
              type="button"
              className="hover:text-on-background"
              onClick={() => {
                setPath([]);
                setSelected(0);
              }}
            >
              Top ring
            </button>
            {breadcrumbs.map((label, depth) => (
              <span key={depth} className="flex items-center gap-1">
                <span aria-hidden="true">/</span>
                <button
                  type="button"
                  className="hover:text-on-background"
                  onClick={() => {
                    setPath(path.slice(0, depth + 1));
                    setSelected(0);
                  }}
                >
                  {label}
                </button>
              </span>
            ))}
          </div>
          <RingPreview ring={ring} selected={selected} onSelect={setSelected} />
          <div className="flex flex-col gap-2 rounded-md bg-surface p-3 text-[10px] text-muted">
            <p>
              <span className="font-medium text-on-background">Alt+Q</span>{" "}
              opens the menu at the pointer. Hold it, flick toward a slice and
              let go; or tap it, then click a slice or press 1 to 8.
            </p>
            <p>
              To open it with a mouse side button or a pen button, record that
              button for Open Pie Menu in Settings, Shortcuts.
            </p>
          </div>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-4">
          <h2 className="text-xs font-semibold">
            Slice {selected + 1}
            {path.length > 0 && ` of ${breadcrumbs.at(-1)}`}
          </h2>
          <Field label="Does">
            <FToggleGroup
              size="field"
              value={kind}
              ariaLabel="What the slice does"
              options={KIND_OPTIONS.map((option) => ({
                ...option,
                disabled: option.value === "ring" && path.length > 0,
              }))}
              onValueChange={changeKind}
            />
          </Field>
          {slice && (
            <Field label="Label">
              <FTextField
                value={slice.label}
                aria-label="Label"
                maxLength={40}
                onChange={(event) =>
                  setSlice({ ...slice, label: event.target.value })
                }
              />
            </Field>
          )}
          {slice?.action.type === "command" && (
            <CommandPicker
              commands={commands}
              value={slice.action.commandId}
              onChange={(command) =>
                setSlice({
                  label:
                    !slice.label || slice.label.startsWith("Slice ")
                      ? command.title
                      : slice.label,
                  action: { type: "command", commandId: command.id },
                })
              }
            />
          )}
          {slice?.action.type === "command" &&
            slice.action.commandId &&
            !titles.has(slice.action.commandId) &&
            commands !== null && (
              <p className="text-[10px] text-danger">
                {slice.action.commandId} is not available to this extension now.
              </p>
            )}
          {slice?.action.type === "macro" && (
            <MacroEditor
              key={`${path.join(".")}:${selected}`}
              macro={slice.action}
              onChange={(macro) => setSlice({ ...slice, action: macro })}
            />
          )}
          {slice?.action.type === "ring" && (
            <div className="flex flex-col items-start gap-2">
              <p className="text-muted">
                A ring opens eight more slices in the same place.
              </p>
              <FButton
                variant="outline"
                size="sm"
                onClick={() => {
                  setPath([...path, selected]);
                  setSelected(0);
                }}
              >
                Edit the ring&apos;s slices
              </FButton>
            </div>
          )}
          {!slice && (
            <p className="text-muted">
              This slice is empty. Choose what it does above.
            </p>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2 border-t border-on-background/10 px-4 py-3">
        <FButton
          variant="ghost"
          onClick={() => {
            setConfig(defaultConfig());
            setPath([]);
            setSelected(0);
          }}
        >
          Reset to defaults
        </FButton>
        <span
          className="min-w-0 flex-1 truncate text-[10px] text-muted"
          role="status"
        >
          {status}
        </span>
        <FButton
          variant="outline"
          size="sm"
          onClick={() => void refern.ui.closeOverlay().catch(() => {})}
        >
          Close
        </FButton>
        <FButton
          variant="primary"
          size="sm"
          disabled={!dirty}
          onClick={() => void save()}
        >
          Save
        </FButton>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <PluginShell>
    <Configurator />
  </PluginShell>,
);
