import { type FolderHandle } from "./browser-folder";

export interface Workspace {
  id: string;
  name: string;
  path: string;
  /** `browser` folders live on this computer; `path` is then only a marker. */
  source: "disk" | "browser";
  mentionToken: string;
  /** Null for folders that belong to the Default product. */
  productId?: string | null;
  createdAt: string;
}

export interface WorkspaceMention {
  token: string;
  label: string;
  kind: "folder" | "file";
  workspaceId: string;
  relativePath: string | null;
}

export type CreateWorkspaceInput =
  | { name: string; path: string; productId?: string }
  | { name: string; handle: FolderHandle; productId?: string };

export interface PickFolderResult {
  path: string | null;
}

export interface PickerMode {
  /** True when the backend runs on macOS and can open Finder itself. */
  finder: boolean;
}

type WorkspaceOk<T> = { ok: true; data: T };
type WorkspaceErr = { ok: false; error: string };
export type WorkspaceApiResponse<T> = WorkspaceOk<T> | WorkspaceErr;

/** What to show where a disk folder shows its path. */
export function workspaceLocation(ws: Pick<Workspace, "path" | "source">): string {
  return ws.source === "browser" ? "Folder on this computer" : ws.path;
}
