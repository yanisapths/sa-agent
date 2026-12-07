/**
 * A browser folder lives on the human's machine and is reached through the
 * open chat tab, so its stored "path" is this marker rather than a disk path.
 */
export const BROWSER_ROOT_PREFIX = "browser://";

export type WorkspaceSource = "disk" | "browser";

export function browserRoot(workspaceId: string): string {
  return `${BROWSER_ROOT_PREFIX}${workspaceId}`;
}

export function isBrowserRoot(root: string | undefined | null): boolean {
  return typeof root === "string" && root.startsWith(BROWSER_ROOT_PREFIX);
}

export function sourceOf(root: string): WorkspaceSource {
  return isBrowserRoot(root) ? "browser" : "disk";
}
