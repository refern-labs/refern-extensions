// Imports chosen results through `refern.imports.enqueueUrls`: the host
// downloads each original (SSRF-guarded, sniffed), files it in the chosen
// folder, and keeps the origin in `customMetadata.importOrigins` so
// `imports.checkOrigins` finds it next time.
import {
  originSource,
  providerById,
  type FetchJson,
  type StockResult,
} from "./providers.ts";

/** One `enqueueUrls` item, as the Local API `import` operation takes it. */
export interface ImportRequestItem {
  url: string;
  creator?: string;
  sourceUrl: string;
  sourceName: string;
  importOrigin: { source: string; item: string };
}

export interface ImportAnswer {
  results: {
    status: string;
    itemId?: string | null;
    error?: string;
  }[];
}

export interface ImportApi {
  enqueueUrls(request: {
    folderId?: string;
    items: ImportRequestItem[];
  }): Promise<ImportAnswer>;
  /** Sets the new item's description (the archive's caption). */
  describe(itemId: string, description: string): Promise<void>;
}

export interface ImportSummary {
  imported: number;
  /** Still downloading when the host answered; they arrive later. */
  pending: number;
  failed: { result: StockResult; error: string }[];
}

/**
 * Originals per request. Museum originals can be tens of MB and the host
 * gives one request 60 s, so requests stay small.
 */
export const IMPORT_BATCH = 4;

export function requestItem(
  result: StockResult,
  url: string,
): ImportRequestItem {
  const provider = providerById(result.provider);
  return {
    url,
    ...(result.creator && { creator: result.creator }),
    sourceUrl: result.sourceUrl,
    sourceName: provider.sourceName,
    importOrigin: { source: originSource(result.provider), item: result.id },
  };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function importResults(
  api: ImportApi,
  fetchJson: FetchJson,
  results: readonly StockResult[],
  folderId: string | null,
  onProgress: (done: number) => void = () => {},
): Promise<ImportSummary> {
  const summary: ImportSummary = { imported: 0, pending: 0, failed: [] };
  let done = 0;
  for (let i = 0; i < results.length; i += IMPORT_BATCH) {
    const batch: { result: StockResult; item: ImportRequestItem }[] = [];
    for (const result of results.slice(i, i + IMPORT_BATCH)) {
      try {
        const url = await providerById(result.provider).resolveOriginal(
          fetchJson,
          result,
        );
        batch.push({ result, item: requestItem(result, url) });
      } catch (error) {
        summary.failed.push({ result, error: message(error) });
      }
    }
    if (batch.length > 0) {
      let answer: ImportAnswer;
      try {
        answer = await api.enqueueUrls({
          ...(folderId && { folderId }),
          items: batch.map((b) => b.item),
        });
      } catch (error) {
        for (const { result } of batch)
          summary.failed.push({ result, error: message(error) });
        done += IMPORT_BATCH;
        onProgress(Math.min(done, results.length));
        continue;
      }
      // The host answers one result per item, in order.
      for (const [index, { result }] of batch.entries()) {
        const outcome = answer.results[index];
        if (!outcome || outcome.status === "failed") {
          summary.failed.push({
            result,
            error: outcome?.error ?? "The import did not answer.",
          });
        } else if (outcome.itemId) {
          summary.imported++;
          if (result.description)
            await api
              .describe(outcome.itemId, result.description)
              .catch(() => undefined);
        } else {
          summary.pending++;
        }
      }
    }
    done += IMPORT_BATCH;
    onProgress(Math.min(done, results.length));
  }
  return summary;
}
