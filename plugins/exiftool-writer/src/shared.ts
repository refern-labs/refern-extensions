// What the dialog, the sidebar panel and the inspector share: the settings,
// which files a surface works on, and writes in small batches so the user
// sees progress and can stop between them.
import {
  PluginRpcError,
  refern,
  type ExifToolFieldSelection,
  type ExifToolWriteRequest,
  type ExifToolWriteSummary,
} from "@refern/plugin-sdk";

type DescriptionSetting = "user" | "source" | "userFallbackSource";

export interface WriterSettings {
  writeKeywords: boolean;
  writeHierarchies: boolean;
  writeCreators: boolean;
  writeDescription: DescriptionSetting;
  writeRating: boolean;
  writeSource: boolean;
  copyrightTemplate: string;
  confirmInPlaceUnder20: boolean;
}

/** The plugin's settings; the host fills in the manifest defaults. */
export async function loadSettings(): Promise<WriterSettings> {
  const all = await refern.settings.getAll();
  const on = (key: string) => all[key] !== false;
  const description = all.writeDescription;
  return {
    writeKeywords: on("writeKeywords"),
    writeHierarchies: on("writeHierarchies"),
    writeCreators: on("writeCreators"),
    writeDescription:
      description === "user" || description === "source"
        ? description
        : "userFallbackSource",
    writeRating: on("writeRating"),
    writeSource: on("writeSource"),
    copyrightTemplate:
      typeof all.copyrightTemplate === "string"
        ? all.copyrightTemplate.trim()
        : "",
    confirmInPlaceUnder20: on("confirmInPlaceUnder20"),
  };
}

export type FieldKey =
  | "keywords"
  | "hierarchicalKeywords"
  | "creators"
  | "description"
  | "rating"
  | "source"
  | "copyright";

export type FieldToggles = Record<FieldKey, boolean>;

export function togglesFrom(settings: WriterSettings): FieldToggles {
  return {
    keywords: settings.writeKeywords,
    hierarchicalKeywords: settings.writeHierarchies,
    creators: settings.writeCreators,
    description: true,
    rating: settings.writeRating,
    source: settings.writeSource,
    copyright: settings.copyrightTemplate !== "",
  };
}

export const DESCRIPTION_HINT: Record<DescriptionSetting, string> = {
  userFallbackSource: "Description, or the source caption when it is empty",
  user: "Description",
  source: "Source caption",
};

/** The write request's fields and description choice. */
export function requestFields(
  toggles: FieldToggles,
  settings: WriterSettings,
): Pick<ExifToolWriteRequest, "fields" | "descriptionSource"> {
  const fields: ExifToolFieldSelection = {
    keywords: toggles.keywords,
    hierarchicalKeywords: toggles.hierarchicalKeywords,
    creators: toggles.creators,
    description: toggles.description,
    rating: toggles.rating,
    source: toggles.source,
    copyright:
      toggles.copyright && settings.copyrightTemplate
        ? settings.copyrightTemplate
        : null,
  };
  const descriptionSource = (
    {
      user: "description",
      source: "sourceDescription",
      userFallbackSource: "descriptionOrSource",
    } as const
  )[settings.writeDescription];
  return { fields, descriptionSource };
}

// ---------------------------------------------------------------------------
// Asking before an in-place write (founder default 2: no hidden copies of
// the originals, so the user confirms instead)
// ---------------------------------------------------------------------------

/** Batches up to this size may skip the question. */
export const CONFIRM_LIMIT = 20;
const SKIP_CONFIRM_KEY = "skipConfirmUpTo20";

export async function skipsConfirm(): Promise<boolean> {
  return (await refern.storage.get({ key: SKIP_CONFIRM_KEY })) === true;
}

export async function setSkipsConfirm(skip: boolean) {
  await refern.storage.set({ key: SKIP_CONFIRM_KEY, value: skip || null });
}

/** Whether writing into `count` files asks first. */
export function needsConfirm(
  count: number,
  settings: WriterSettings,
  skipped: boolean,
): boolean {
  if (count > CONFIRM_LIMIT) return true;
  return settings.confirmInPlaceUnder20 && !skipped;
}

// ---------------------------------------------------------------------------
// Which files a surface works on
// ---------------------------------------------------------------------------

/** Item kinds that are files ExifTool may write (canvases are not). */
const FILE_KINDS = new Set(["image", "video", "file"]);
/** Items read per page. */
const PAGE = 200;

interface ListedItem {
  id: string;
  kind: string;
}

/** What the host opened a frame with, as the menus and panels send it. */
interface FrameContext {
  commandId?: string;
  args?: { menu?: string; entityId?: string | null } | null;
  entityId?: string;
  entityIds?: string[];
}

export function frameContext(): FrameContext {
  const context = refern.client.init?.context;
  return context && typeof context === "object"
    ? (context as FrameContext)
    : {};
}

/** The ids of the files in a folder and all its subfolders. */
async function folderFileIds(
  folderId: string,
  ids: string[],
  seen: Set<string>,
) {
  const folders = [folderId];
  while (folders.length > 0) {
    const folder = folders.shift()!;
    if (seen.has(folder)) continue;
    seen.add(folder);
    let cursor: string | undefined;
    do {
      const page = await refern.items.list({
        folderId: folder,
        limit: PAGE,
        ...(cursor && { cursor }),
      });
      for (const item of page.items as ListedItem[]) {
        if (item.kind === "folder") folders.push(item.id);
        else if (FILE_KINDS.has(item.kind)) ids.push(item.id);
      }
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
  }
}

/** The ids of the files in the current selection; folders count with their contents. */
async function selectionFileIds(): Promise<string[]> {
  const selection = await refern.selection.current();
  if (!selection) return [];
  const ids: string[] = [];
  const seen = new Set<string>();
  try {
    let cursor: string | null = null;
    do {
      const page = await refern.selection.page({
        selection: selection.handle,
        cursor,
        limit: PAGE,
      });
      for (const item of page.items as ListedItem[]) {
        if (item.kind === "folder") await folderFileIds(item.id, ids, seen);
        else if (FILE_KINDS.has(item.kind)) ids.push(item.id);
      }
      cursor = page.cursor;
    } while (cursor);
  } finally {
    void refern.selection.release({ selection: selection.handle });
  }
  return ids;
}

/**
 * The files this frame works on: the item or folder a menu opened on, the
 * items a panel names, or else the current selection. Each id once.
 */
export async function resolveFileIds(): Promise<string[]> {
  const context = frameContext();
  let ids: string[];
  if (context.entityIds?.length) ids = context.entityIds;
  else if (context.entityId) ids = [context.entityId];
  else if (context.args?.entityId && context.args.menu === "folderContext") {
    ids = [];
    await folderFileIds(context.args.entityId, ids, new Set());
  } else if (context.args?.entityId) ids = [context.args.entityId];
  else ids = await selectionFileIds();
  return [...new Set(ids)];
}

// ---------------------------------------------------------------------------
// Writing in batches
// ---------------------------------------------------------------------------

/** Files per write call: small, so progress moves and Stop answers quickly. */
const BATCH = 10;

export interface WriteOutcome extends ExifToolWriteSummary {
  /** Files handed to ExifTool before the run ended. */
  done: number;
  stopped: boolean;
}

export const emptyOutcome = (): WriteOutcome => ({
  updated: 0,
  skippedReadOnly: 0,
  skippedUnsupported: 0,
  skippedPlaceholder: 0,
  failed: 0,
  done: 0,
  stopped: false,
});

/**
 * Writes `ids` in batches. `onProgress` gets the running totals after each
 * batch; `stopRequested` is checked between batches. A host error ends the
 * run and is thrown with the totals so far in `outcome`.
 */
export async function writeInBatches(
  ids: string[],
  request: Omit<ExifToolWriteRequest, "entityIds" | "selection">,
  onProgress: (outcome: WriteOutcome) => void,
  stopRequested: () => boolean,
): Promise<WriteOutcome> {
  const outcome = emptyOutcome();
  for (let i = 0; i < ids.length; i += BATCH) {
    if (stopRequested()) {
      outcome.stopped = true;
      break;
    }
    const batch = ids.slice(i, i + BATCH);
    try {
      const summary = await refern.tools.exiftool.write({
        ...request,
        entityIds: batch,
      });
      outcome.updated += summary.updated;
      outcome.skippedReadOnly += summary.skippedReadOnly;
      outcome.skippedUnsupported += summary.skippedUnsupported;
      outcome.skippedPlaceholder += summary.skippedPlaceholder;
      outcome.failed += summary.failed;
    } catch (error) {
      throw new WriteRunError(error, outcome);
    }
    outcome.done += batch.length;
    onProgress({ ...outcome });
  }
  return outcome;
}

/** A run that a host error ended, with what it wrote before. */
export class WriteRunError extends Error {
  constructor(
    error: unknown,
    readonly outcome: WriteOutcome,
  ) {
    super(errorText(error));
  }
}

/** A sentence for an error the host answered. */
export function errorText(error: unknown): string {
  if (error instanceof PluginRpcError) {
    if (error.code === "not_configured")
      return "ExifTool is not set up. Download it or choose it on the Extensions page, under ExifTool Metadata Writer.";
    if (error.code === "forbidden")
      return "This extension may not write files. Allow it to change your library on the Extensions page.";
    if (error.code === "workspace_changed")
      return "Another library opened. Nothing more was written.";
    return error.message;
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * A dialog root's `onKeyDown` while it must stay open: the SDK closes a
 * dialog on Escape unless the key's default was prevented.
 */
export function keepOpenOnEscape(event: {
  key: string;
  preventDefault: () => void;
}) {
  if (event.key === "Escape") event.preventDefault();
}

/** "1 file", "3 files". */
export const files = (n: number) =>
  `${n.toLocaleString()} ${n === 1 ? "file" : "files"}`;
