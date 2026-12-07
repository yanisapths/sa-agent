import { AGENT_API, authorizedFetch } from "@/lib/api";
import {
  type PickerMode,
  type PickFolderResult,
  type Workspace,
  type WorkspaceApiResponse,
  type WorkspaceMention,
} from "./types";

async function workspaceRequest<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const headers = new Headers(init?.headers);
  if (!(init?.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await authorizedFetch(`${AGENT_API}/v1/workspaces${path}`, {
    ...init,
    headers,
  });

  let json: WorkspaceApiResponse<T>;
  try {
    json = (await res.json()) as WorkspaceApiResponse<T>;
  } catch {
    throw new Error(`Workspace request failed (${res.status})`);
  }
  if (!json.ok) {
    throw new Error(json.error || `Workspace request failed (${res.status})`);
  }
  return json.data;
}

let pickerMode: Promise<PickerMode> | null = null;

export const workspaceService = {
  list: async (productId: string): Promise<Workspace[]> => {
    const params = new URLSearchParams({ productId });
    return workspaceRequest<Workspace[]>(`/?${params.toString()}`);
  },

  create: async (
    input: { name: string; productId?: string } & ({ path: string } | { source: "browser" }),
  ): Promise<Workspace> => {
    return workspaceRequest<Workspace>("/", {
      method: "POST",
      body: JSON.stringify({
        name: input.name.trim(),
        ...("path" in input ? { path: input.path.trim() } : { source: "browser" }),
        ...(input.productId ? { productId: input.productId } : {}),
      }),
    });
  },

  delete: async (workspaceId: string): Promise<{ id: string }> => {
    return workspaceRequest<{ id: string }>(`/${workspaceId}`, {
      method: "DELETE",
    });
  },

  listMentions: async (query = "", productId?: string): Promise<WorkspaceMention[]> => {
    const params = new URLSearchParams({ limit: "20" });
    if (productId) params.set("productId", productId);
    if (query.trim()) params.set("q", query.trim());
    return workspaceRequest<WorkspaceMention[]>(`/mentions?${params.toString()}`);
  },

  /** Opens Finder on the backend machine. `path` is null if the human cancelled. */
  pickFolder: async (): Promise<PickFolderResult> => {
    return workspaceRequest<PickFolderResult>("/pick", { method: "POST" });
  },

  /** Cached: the answer only changes when the backend moves. */
  pickerMode: (): Promise<PickerMode> => {
    pickerMode ??= workspaceRequest<PickerMode>("/picker").catch((err: unknown) => {
      pickerMode = null;
      throw err;
    });
    return pickerMode;
  },

  /** The tab's answer to one folder request from its chat stream. */
  replyToFolderRequest: async (
    bridgeId: string,
    reply: { id: string; ok: true; result: unknown } | { id: string; ok: false; error: string },
  ): Promise<void> => {
    await workspaceRequest<null>(`/bridge/${encodeURIComponent(bridgeId)}`, {
      method: "POST",
      body: JSON.stringify(reply),
    });
  },
};
