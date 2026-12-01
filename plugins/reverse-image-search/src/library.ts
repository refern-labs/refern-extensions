// The library side: which item to search with, its query image, and Import &
// Link. Every write goes through the host as this plugin (journaled as
// "Plugin: Reverse Image Search" in Settings -> Local API).
import { refern } from "@refern/plugin-sdk";
import type { Item } from "@refern/sdk/types";
import { engineName, type Match } from "./engines.ts";

/** The prefix the host requires of this plugin's import origins. */
export const ORIGIN_SOURCE = "plugin:refern.reverse-image-search:match";

/** What a command passes as `args` from a context menu. */
interface MenuArgs {
  entityId?: string | null;
}

/** The item the dialog opened for: the menu's item, else the first selected. */
export async function targetItem(context: unknown): Promise<Item | null> {
  const args = (context as { args?: MenuArgs } | null)?.args;
  if (args?.entityId) {
    const { item } = await refern.items.get({ id: args.entityId });
    return item;
  }
  const selection = await refern.selection.current();
  if (!selection) return null;
  try {
    const page = await refern.selection.page({
      selection: selection.handle,
      limit: 1,
    });
    return page.items[0] ?? null;
  } finally {
    void refern.selection
      .release({ selection: selection.handle })
      .catch(() => {});
  }
}

/** The item's thumbnail (at most 1000 px) as JPEG, which every engine reads. */
export async function queryImage(
  item: Item,
): Promise<{ jpeg: ArrayBuffer; previewUrl: string }> {
  const thumb = await refern.items.getThumbnail({ id: item.id, maxEdge: 1000 });
  const blob = new Blob([thumb.bytes], { type: thumb.mimeType });
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This frame cannot draw the image.");
  // JPEG has no transparency: put it on white, as the engines expect.
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const jpeg = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (out) =>
        out ? resolve(out) : reject(new Error("JPEG encoding failed.")),
      "image/jpeg",
      0.92,
    ),
  );
  return {
    jpeg: await jpeg.arrayBuffer(),
    previewUrl: URL.createObjectURL(blob),
  };
}

/** The import origin of a match: one per file, so a second import is found. */
export const originOf = (match: Match) => ({
  source: ORIGIN_SOURCE,
  item: match.imageUrl!.slice(0, 256),
});

/** Which of `matches` were imported before (V51 import origins). */
export async function importedBefore(
  matches: Match[],
): Promise<Map<string, string>> {
  const origins = matches.filter((m) => m.imageUrl).map(originOf);
  if (origins.length === 0) return new Map();
  const { present } = await refern.imports.checkOrigins({ origins });
  return new Map(present.map((entry) => [entry.item, entry.itemId]));
}

export interface ImportOptions {
  copyTags: boolean;
  copyNotes: boolean;
}

export interface Imported {
  /** The item searched with. */
  sourceId: string;
  itemId: string;
  /** True when this import made the cross-reference (it was not there). */
  linkCreated: boolean;
  /** The copied notes' change, for its undo. */
  notesChangeId: string | null;
  existing: boolean;
}

/**
 * Downloads the match's full file next to `item` (same folder), with the
 * match's creator and source page, then cross-references the two items.
 * `undoImport` takes the link and the copied notes back.
 */
export async function importAndLink(
  item: Item,
  match: Match,
  options: ImportOptions,
): Promise<Imported> {
  if (!match.imageUrl) throw new Error("This match has no file to import.");
  const tags = options.copyTags ? item.tags.map((tag) => tag.name) : [];
  const result = await refern.imports.enqueueUrls({
    ...(item.folderId
      ? { folderId: item.folderId }
      : item.rootId
        ? { rootId: item.rootId }
        : {}),
    items: [
      {
        url: match.imageUrl,
        tags,
        ...(match.creator && { creator: match.creator }),
        sourceUrl: match.sourceUrl ?? match.imageUrl,
        sourceName: match.site ?? engineName(match.engine),
        importOrigin: originOf(match),
      },
    ],
    createMissing: true,
  });
  const entry = result.results[0];
  const itemId = entry?.itemId;
  if (
    !entry ||
    !itemId ||
    (entry.status !== "created" && entry.status !== "existing")
  )
    throw new Error(
      entry?.error
        ? `The download failed: ${entry.error}`
        : "The download failed.",
    );
  let notesChangeId: string | null = null;
  if (options.copyNotes && item.notes) {
    const notes = await refern.items.update({
      itemIds: [itemId],
      set: { notes: item.notes },
    });
    notesChangeId = typeof notes.changeId === "string" ? notes.changeId : null;
  }
  const link = await refern.links.add({ itemIds: [item.id, itemId] });
  return {
    sourceId: item.id,
    itemId,
    linkCreated: Number(link.created) > 0,
    notesChangeId,
    existing: entry.status === "existing",
  };
}

/**
 * Undoes what `importAndLink` changed in place: the cross-reference (when
 * it made it) and the copied notes. A link change keeps no undo data in the
 * journal, so the link is removed by name; between two items there is at
 * most one cross-reference.
 */
export async function undoImport(imported: Imported): Promise<void> {
  if (imported.linkCreated)
    await refern.links.remove({
      itemIds: [imported.sourceId, imported.itemId],
    });
  if (imported.notesChangeId)
    await refern.changes.undo({ changeId: imported.notesChangeId });
}
