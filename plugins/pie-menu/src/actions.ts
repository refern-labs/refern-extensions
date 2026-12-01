// What a slice does when it runs.
import { refern } from "@refern/plugin-sdk";
import type { ItemSet } from "@refern/sdk/types";
import type { CommandAction, FlagChange, TagMacro } from "./config.ts";

/** `items.update` takes at most this many ids, one journal entry each call. */
const UPDATE_LIMIT = 500;

const flagValue = (change: FlagChange): boolean | undefined =>
  change === "keep" ? undefined : change === "on";

function macroSet(macro: TagMacro): ItemSet {
  const set: ItemSet = {};
  if (macro.rating !== null)
    set.rating = macro.rating === 0 ? null : macro.rating;
  const favourite = flagValue(macro.favourite);
  const nsfw = flagValue(macro.nsfw);
  const pixelated = flagValue(macro.pixelated);
  if (favourite !== undefined) set.favourite = favourite;
  if (nsfw !== undefined) set.nsfw = nsfw;
  if (pixelated !== undefined) set.pixelated = pixelated;
  return set;
}

export type MacroOutcome =
  | { kind: "noSelection" }
  | { kind: "done"; count: number; changeIds: string[] };

/**
 * Applies a tag, rating and flag macro to the app's selection. Each
 * `items.update` call is one change in the Local API journal ("Plugin: Pie
 * Menu"), so up to 500 items are one undoable step in Settings -> Local
 * API; the selection is read in pages, never as one array.
 */
export async function runMacro(macro: TagMacro): Promise<MacroOutcome> {
  const selection = await refern.selection.current();
  if (!selection || selection.count === 0) return { kind: "noSelection" };
  const set = macroSet(macro);
  const tags = {
    ...(macro.addTags.length > 0 && { add: macro.addTags }),
    ...(macro.removeTags.length > 0 && { remove: macro.removeTags }),
  };
  const changeIds: string[] = [];
  let count = 0;
  let cursor: string | null = null;
  try {
    do {
      const page = await refern.selection.page({
        selection: selection.handle,
        cursor,
        limit: UPDATE_LIMIT,
      });
      cursor = page.cursor;
      const itemIds = page.items
        .filter((item) => item.kind !== "folder")
        .map((item) => item.id);
      if (itemIds.length === 0) continue;
      const result = await refern.items.update({
        itemIds,
        ...(Object.keys(set).length > 0 && { set }),
        ...(Object.keys(tags).length > 0 && { tags }),
        // Tags the macro names are created on first use, as Quick Tags does.
        createMissing: true,
      });
      count += itemIds.length;
      if (typeof result.changeId === "string") changeIds.push(result.changeId);
    } while (cursor !== null);
  } finally {
    void refern.selection
      .release({ selection: selection.handle })
      .catch(() => {});
  }
  return { kind: "done", count, changeIds };
}

/** Runs an app command; null when it ran, else why it did not. */
export async function runCommand(
  action: CommandAction,
): Promise<string | null> {
  try {
    await refern.commands.execute(action.commandId);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

export function describeMacro(macro: TagMacro): string {
  const parts: string[] = [];
  if (macro.addTags.length > 0) parts.push(`+${macro.addTags.join(", +")}`);
  if (macro.removeTags.length > 0)
    parts.push(`-${macro.removeTags.join(", -")}`);
  if (macro.rating !== null)
    parts.push(macro.rating === 0 ? "no rating" : `${macro.rating} stars`);
  for (const [name, change] of [
    ["favourite", macro.favourite],
    ["NSFW", macro.nsfw],
    ["pixelated", macro.pixelated],
  ] as const)
    if (change !== "keep") parts.push(`${name} ${change}`);
  return parts.join(" · ");
}
