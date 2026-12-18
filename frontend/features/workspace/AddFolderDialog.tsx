"use client";

import { Button } from "@/components/ui/Button";
import { Folder } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  BROWSER_FOLDER_UNSUPPORTED,
  pickBrowserFolder,
  supportsBrowserFolders,
  type FolderHandle,
} from "./browser-folder";
import { workspaceService } from "./service";
import { type CreateWorkspaceInput } from "./types";

interface AddFolderDialogProps {
  open: boolean;
  onClose: () => void;
  onCreate: (input: CreateWorkspaceInput) => Promise<void>;
}

/** `finder`: the backend opens Finder on its own Mac. `browser`: this tab opens the picker. */
type PickerKind = "finder" | "browser";

function folderNameFromPath(absPath: string): string {
  const trimmed = absPath.replace(/\/+$/, "");
  const parts = trimmed.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? "";
}

export function AddFolderDialog({
  open,
  onClose,
  onCreate,
}: AddFolderDialogProps) {
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const [handle, setHandle] = useState<FolderHandle | null>(null);
  const [kind, setKind] = useState<PickerKind | null>(null);
  const [saving, setSaving] = useState(false);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const openedForPick = useRef(false);
  const pickingRef = useRef(false);
  const savingRef = useRef(false);

  const reset = () => {
    setName("");
    setPath("");
    setHandle(null);
    setError(null);
    setSaving(false);
    setPicking(false);
    pickingRef.current = false;
    savingRef.current = false;
  };

  const pickInFinder = async () => {
    const result = await workspaceService.pickFolder();
    const picked = result.path;
    if (!picked) return;
    setPath(picked);
    setName((current) => current.trim() || folderNameFromPath(picked));
  };

  const pickInBrowser = async () => {
    if (!supportsBrowserFolders()) throw new Error(BROWSER_FOLDER_UNSUPPORTED);
    const picked = await pickBrowserFolder();
    if (!picked) return;
    setHandle(picked);
    setName((current) => current.trim() || picked.name);
  };

  const handlePick = async (as: PickerKind | null = kind) => {
    if (pickingRef.current || savingRef.current || !as) return;
    pickingRef.current = true;
    setPicking(true);
    setError(null);
    try {
      if (as === "finder") await pickInFinder();
      else await pickInBrowser();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not open the folder picker");
    } finally {
      pickingRef.current = false;
      setPicking(false);
    }
  };

  useEffect(() => {
    if (!open) {
      openedForPick.current = false;
      return;
    }
    if (openedForPick.current) return;
    openedForPick.current = true;
    let cancelled = false;
    workspaceService
      .pickerMode()
      .then(({ finder }) => {
        if (cancelled) return;
        // Prefer Finder when the backend is on this Mac so run_shell / real paths work.
        // Browser picker is for deployed backends (or Safari, which has no folder picker).
        if (finder) {
          setKind("finder");
          void handlePick("finder");
          return;
        }
        if (supportsBrowserFolders()) {
          setKind("browser");
          return;
        }
        setError(BROWSER_FOLDER_UNSUPPORTED);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not reach the backend");
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const handleClose = () => {
    if (pickingRef.current) return;
    reset();
    onClose();
  };

  const ready = Boolean(name.trim()) && (kind === "browser" ? Boolean(handle) : Boolean(path.trim()));

  const handleSubmit = async () => {
    if (!ready || savingRef.current || pickingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      await onCreate(
        kind === "browser" && handle
          ? { name: name.trim(), handle }
          : { name: name.trim(), path: path.trim() },
      );
      reset();
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not add folder");
      savingRef.current = false;
      setSaving(false);
    }
  };

  if (!open || typeof document === "undefined") return null;

  const browser = kind === "browser";

  return createPortal(
    <div
      className="aster-overlay flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      role="presentation"
      onClick={handleClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-folder-title"
        className="w-full max-w-md rounded-2xl border border-border bg-surface p-5 shadow-lg"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="add-folder-title" className="text-base font-semibold">
          Add project folder
        </h2>
        <p className="mt-1 text-xs text-muted">
          {browser
            ? "Choose a folder on this computer. The agent reads and edits it through this tab (no shell). Keep the tab open while it works."
            : "Choose a folder in Finder. The backend must be running on this Mac so shell, builds, and tests can run."}
        </p>
        <Button
          type="button"
          variant="outline"
          className="mt-4 w-full"
          disabled={picking || saving || !kind}
          onClick={() => void handlePick()}
        >
          <Folder className="h-4 w-4" />
          {picking
            ? browser
              ? "Waiting…"
              : "Waiting for Finder…"
            : browser
              ? "Choose folder"
              : "Choose in Finder"}
        </Button>
        <label className="mt-4 block text-xs font-medium">Name</label>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="admin-service"
          disabled={picking}
          className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-light"
        />
        {browser ? (
          handle ? (
            <p className="mt-3 truncate font-mono text-[11px] text-muted">{handle.name}</p>
          ) : null
        ) : (
          <>
            <label className="mt-3 block text-xs font-medium">Path</label>
            <input
              value={path}
              onChange={(e) => setPath(e.target.value)}
              placeholder="/Users/you/src/admin-service"
              disabled={picking}
              className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-light"
            />
          </>
        )}
        {error && (
          <p className="mt-3 text-xs text-rose-600" role="alert">
            {error}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={picking}
            onClick={handleClose}
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!ready || saving || picking}
            onClick={() => void handleSubmit()}
          >
            {saving ? "Adding…" : "Add folder"}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
