import { PluginRpcError, refern } from "@refern/plugin-sdk";

/** A library item as the SDK returns it. */
export type Item = Awaited<ReturnType<typeof refern.items.get>>["item"];

/** A message for an error from refern or from this code. */
export function errorText(error: unknown): string {
  if (error instanceof PluginRpcError) {
    if (error.code === "forbidden" || error.code === "scope_required")
      return `${error.message} (check the scopes in manifest.json)`;
    if (error.code === "no_host")
      return "Open this page from refern. It cannot run in a browser tab.";
    return error.message;
  }
  return error instanceof Error ? error.message : String(error);
}
