// The slices the user set up, kept in the plugin's storage (`config`). The
// radial reads them each time it opens; the configurator writes them.
import { refern } from "@refern/plugin-sdk";

export const SLICE_COUNT = 8;
const STORAGE_KEY = "config";
const MAX_TAGS = 20;
const MAX_LABEL = 40;
/** A nested ring holds no further rings: two levels are enough to reach. */
const MAX_DEPTH = 2;

/** `keep` leaves the field as it is. */
export type FlagChange = "keep" | "on" | "off";

export interface TagMacro {
  type: "macro";
  addTags: string[];
  removeTags: string[];
  /** 0 clears the rating; null keeps it. */
  rating: number | null;
  favourite: FlagChange;
  nsfw: FlagChange;
  pixelated: FlagChange;
}

export interface CommandAction {
  type: "command";
  /** An id from `refern.commands.list()`. */
  commandId: string;
}

export interface RingAction {
  type: "ring";
  slices: Slices;
}

export type SliceAction = CommandAction | TagMacro | RingAction;

export interface Slice {
  label: string;
  action: SliceAction;
}

/** Always eight entries, clockwise from the top; null is an empty slice. */
export type Slices = (Slice | null)[];

export interface PieConfig {
  version: 1;
  slices: Slices;
}

export const emptySlices = (): Slices =>
  Array.from({ length: SLICE_COUNT }, () => null);

export const emptyMacro = (): TagMacro => ({
  type: "macro",
  addTags: [],
  removeTags: [],
  rating: null,
  favourite: "keep",
  nsfw: "keep",
  pixelated: "keep",
});

const command = (label: string, commandId: string): Slice => ({
  label,
  action: { type: "command", commandId },
});

/** What a new install shows: app commands only, nothing that creates tags. */
export function defaultConfig(): PieConfig {
  const ratings = emptySlices();
  for (let stars = 1; stars <= 5; stars++)
    ratings[stars - 1] = command(
      `${stars} star${stars > 1 ? "s" : ""}`,
      `metadata.setRating${stars}`,
    );
  ratings[7] = command("Clear rating", "metadata.clearRating");
  const slices = emptySlices();
  slices[0] = command("Quick Tags", "grid.quickTag");
  slices[1] = command("Favourite", "metadata.toggleFavourite");
  slices[2] = { label: "Rating", action: { type: "ring", slices: ratings } };
  slices[3] = command("Group", "grid.groupSelection");
  slices[4] = command("Add to last canvas", "grid.addHoveredToLastCanvas");
  slices[6] = command("Pixelated", "metadata.togglePixelated");
  return { version: 1, slices };
}

const text = (value: unknown, max: number): string =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

const tagList = (value: unknown): string[] =>
  Array.isArray(value)
    ? [
        ...new Set(
          value.map((tag) => text(tag, 64)).filter((tag) => tag.length > 0),
        ),
      ].slice(0, MAX_TAGS)
    : [];

const flag = (value: unknown): FlagChange =>
  value === "on" || value === "off" ? value : "keep";

function readAction(value: unknown, depth: number): SliceAction | null {
  if (!value || typeof value !== "object") return null;
  const action = value as Record<string, unknown>;
  switch (action.type) {
    case "command": {
      const commandId = text(action.commandId, 256);
      return commandId ? { type: "command", commandId } : null;
    }
    case "macro": {
      const rating =
        typeof action.rating === "number" &&
        Number.isInteger(action.rating) &&
        action.rating >= 0 &&
        action.rating <= 5
          ? action.rating
          : null;
      return {
        type: "macro",
        addTags: tagList(action.addTags),
        removeTags: tagList(action.removeTags),
        rating,
        favourite: flag(action.favourite),
        nsfw: flag(action.nsfw),
        pixelated: flag(action.pixelated),
      };
    }
    case "ring":
      return depth < MAX_DEPTH
        ? { type: "ring", slices: readSlices(action.slices, depth + 1) }
        : null;
  }
  return null;
}

function readSlices(value: unknown, depth: number): Slices {
  const slices = emptySlices();
  if (!Array.isArray(value)) return slices;
  for (let i = 0; i < SLICE_COUNT; i++) {
    const entry = value[i] as Record<string, unknown> | null | undefined;
    const action = entry ? readAction(entry.action, depth) : null;
    if (entry && action)
      slices[i] = { label: text(entry.label, MAX_LABEL) || "Slice", action };
  }
  return slices;
}

/** Stored data is checked as it is read: storage outlives versions. */
export function parseConfig(value: unknown): PieConfig {
  if (!value || typeof value !== "object") return defaultConfig();
  return {
    version: 1,
    slices: readSlices((value as { slices?: unknown }).slices, 1),
  };
}

export async function loadConfig(): Promise<PieConfig> {
  const stored = await refern.storage.get({ key: STORAGE_KEY });
  return stored == null ? defaultConfig() : parseConfig(stored);
}

export async function saveConfig(config: PieConfig): Promise<void> {
  await refern.storage.set({ key: STORAGE_KEY, value: config });
}

/** True when the macro changes nothing. */
export function macroIsEmpty(macro: TagMacro): boolean {
  return (
    macro.addTags.length === 0 &&
    macro.removeTags.length === 0 &&
    macro.rating === null &&
    macro.favourite === "keep" &&
    macro.nsfw === "keep" &&
    macro.pixelated === "keep"
  );
}
