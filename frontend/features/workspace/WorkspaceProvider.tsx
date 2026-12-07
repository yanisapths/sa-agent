"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { useProduct } from "@/features/product/ProductProvider";

import { forgetFolderHandle, saveFolderHandle, type FolderHandle } from "./browser-folder";
import { workspaceService } from "./service";
import { type CreateWorkspaceInput, type Workspace } from "./types";

/** The row only marks the folder; the handle that reaches it stays in this browser. */
export async function createBrowserWorkspace(
  name: string,
  handle: FolderHandle,
  productId?: string,
): Promise<Workspace> {
  const created = await workspaceService.create({ name, source: "browser", productId });
  try {
    await saveFolderHandle(created.id, handle);
  } catch (err) {
    await workspaceService.delete(created.id).catch(() => undefined);
    throw err;
  }
  return created;
}

interface WorkspaceContextValue {
  workspaces: Workspace[];
  status: "loading" | "ready" | "error";
  error: string | null;
  attached: Workspace | null;
  attach: (id: string) => void;
  detach: () => void;
  refresh: () => Promise<void>;
  create: (input: CreateWorkspaceInput) => Promise<Workspace>;
  remove: (id: string) => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { activeId, refresh: refreshProducts } = useProduct();
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [error, setError] = useState<string | null>(null);
  const [attachedId, setAttachedId] = useState<string | null>(null);
  const [scopedTo, setScopedTo] = useState(activeId);

  // A folder from another product must never stay attached across a switch.
  if (scopedTo !== activeId) {
    setScopedTo(activeId);
    setAttachedId(null);
    setWorkspaces([]);
    setStatus("loading");
  }

  const applyList = useCallback((data: Workspace[]) => {
    setWorkspaces(data);
    setAttachedId((current) =>
      current && data.some((item) => item.id === current) ? current : null,
    );
    setStatus("ready");
    setError(null);
  }, []);

  const applyError = useCallback((err: unknown) => {
    setError(err instanceof Error ? err.message : "Failed to load projects");
    setStatus("error");
  }, []);

  const refresh = useCallback(async () => {
    try {
      applyList(await workspaceService.list(activeId));
    } catch (err: unknown) {
      applyError(err);
    }
  }, [activeId, applyList, applyError]);

  useEffect(() => {
    let cancelled = false;
    workspaceService
      .list(activeId)
      .then((data) => {
        if (!cancelled) applyList(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) applyError(err);
      });
    return () => {
      cancelled = true;
    };
  }, [activeId, applyList, applyError]);

  const attach = useCallback((id: string) => {
    setAttachedId(id);
  }, []);

  const detach = useCallback(() => {
    setAttachedId(null);
  }, []);

  const create = useCallback(
    async (input: CreateWorkspaceInput) => {
      const productId = input.productId ?? activeId;
      const created =
        "handle" in input
          ? await createBrowserWorkspace(input.name, input.handle, productId)
          : await workspaceService.create({ name: input.name, path: input.path, productId });
      setWorkspaces((prev) => [...prev, created]);
      setAttachedId(created.id);
      setStatus("ready");
      setError(null);
      void refreshProducts();
      return created;
    },
    [activeId, refreshProducts],
  );

  const remove = useCallback(
    async (id: string) => {
      await workspaceService.delete(id);
      void forgetFolderHandle(id).catch(() => undefined);
      setWorkspaces((prev) => prev.filter((item) => item.id !== id));
      setAttachedId((current) => (current === id ? null : current));
      void refreshProducts();
    },
    [refreshProducts],
  );

  const attached = useMemo(
    () => workspaces.find((item) => item.id === attachedId) ?? null,
    [workspaces, attachedId],
  );

  const value = useMemo(
    () => ({
      workspaces,
      status,
      error,
      attached,
      attach,
      detach,
      refresh,
      create,
      remove,
    }),
    [
      workspaces,
      status,
      error,
      attached,
      attach,
      detach,
      refresh,
      create,
      remove,
    ],
  );

  return (
    <WorkspaceContext.Provider value={value}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error("useWorkspace must be used within WorkspaceProvider");
  }
  return ctx;
}
