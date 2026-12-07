/**
 * Folders picked with the browser's own picker. The backend cannot see them;
 * during a chat turn it asks this tab to list, read, write and grep, and the
 * handle never leaves the browser. Chrome and Edge only.
 */

import { workspaceService } from "./service";

type PermissionMode = { mode: "read" | "readwrite" };

export type FolderHandle = FileSystemDirectoryHandle & {
  entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
  queryPermission(opts: PermissionMode): Promise<PermissionState>;
  requestPermission(opts: PermissionMode): Promise<PermissionState>;
};

type PickerWindow = Window & {
  showDirectoryPicker?: (opts?: { id?: string; mode?: "read" | "readwrite" }) => Promise<FolderHandle>;
};

export type FolderRequest = { bridgeId: string; id: string } & (
  | { op: "list"; path: string; depth: number; maxEntries: number; ignoreDirs: string[] }
  | { op: "read"; path: string; maxBytes: number }
  | { op: "write"; path: string; content: string }
  | {
      op: "grep";
      pattern: string;
      path: string;
      glob: string | null;
      maxHits: number;
      maxFileBytes: number;
      ignoreDirs: string[];
      ignoreCase: boolean;
      matchPaths: boolean;
    }
);

type Entry = { path: string; kind: "file" | "dir"; size: number; modifiedAt?: string };

const ACCESS: PermissionMode = { mode: "readwrite" };
const BINARY_SNIFF_BYTES = 8192;
const GREP_FILE_CAP = 20_000;

export const BROWSER_FOLDER_UNSUPPORTED =
  "This browser cannot open folders on your computer. Use Chrome or Edge.";

export function supportsBrowserFolders(): boolean {
  return typeof window !== "undefined" && typeof (window as PickerWindow).showDirectoryPicker === "function";
}

/** Null when the human closes the picker. Must run inside a click handler. */
export async function pickBrowserFolder(): Promise<FolderHandle | null> {
  const picker = (window as PickerWindow).showDirectoryPicker;
  if (!picker) throw new Error(BROWSER_FOLDER_UNSUPPORTED);
  try {
    return await picker({ id: "sa-project", mode: "readwrite" });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return null;
    throw err;
  }
}

/** Asks again only when needed; the prompt needs a recent click (send or approve). */
export async function ensureFolderAccess(handle: FolderHandle): Promise<boolean> {
  if ((await handle.queryPermission(ACCESS)) === "granted") return true;
  return (await handle.requestPermission(ACCESS)) === "granted";
}

// --- handle storage ----------------------------------------------------------

const DB_NAME = "sa-browser-folders";
const STORE = "handles";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = run(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export async function saveFolderHandle(workspaceId: string, handle: FolderHandle): Promise<void> {
  await withStore("readwrite", (store) => store.put(handle, workspaceId));
}

/** Undefined when the folder was added in another browser or profile. */
export async function loadFolderHandle(workspaceId: string): Promise<FolderHandle | undefined> {
  return (await withStore<FolderHandle | undefined>("readonly", (store) => store.get(workspaceId))) ?? undefined;
}

export async function forgetFolderHandle(workspaceId: string): Promise<void> {
  await withStore("readwrite", (store) => store.delete(workspaceId));
}

// --- file operations ---------------------------------------------------------

function segments(rel: string): string[] {
  const parts = rel.split("/").filter((part) => part && part !== ".");
  if (parts.some((part) => part === "..")) throw new Error("Path escapes the project folder");
  return parts;
}

async function dirAt(root: FolderHandle, rel: string, create = false): Promise<FolderHandle> {
  let dir: FileSystemDirectoryHandle = root;
  for (const part of segments(rel)) dir = await dir.getDirectoryHandle(part, { create });
  return dir as FolderHandle;
}

async function fileAt(root: FolderHandle, rel: string, create = false): Promise<FileSystemFileHandle> {
  const parts = segments(rel);
  const name = parts.pop();
  if (!name) throw new Error("Not a file");
  const dir = await dirAt(root, parts.join("/"), create);
  return dir.getFileHandle(name, { create });
}

function join(base: string, name: string): string {
  return base === "." || base === "" ? name : `${base}/${name}`;
}

/** Breadth-first so a capped walk keeps the shallow entries. */
async function walk(
  root: FolderHandle,
  start: string,
  opts: { depth: number; maxEntries: number; ignoreDirs: Set<string>; metadata: boolean },
): Promise<{ entries: Entry[]; files: { path: string; handle: FileSystemFileHandle }[]; truncated: boolean }> {
  const entries: Entry[] = [];
  const files: { path: string; handle: FileSystemFileHandle }[] = [];
  let queue: { path: string; handle: FolderHandle }[] = [{ path: start, handle: await dirAt(root, start) }];
  for (let level = 1; level <= opts.depth && queue.length > 0; level++) {
    const next: typeof queue = [];
    for (const dir of queue) {
      for await (const [name, child] of dir.handle.entries()) {
        if (entries.length >= opts.maxEntries) return { entries, files, truncated: true };
        const path = join(dir.path, name);
        if (child.kind === "directory") {
          if (opts.ignoreDirs.has(name)) continue;
          entries.push({ path, kind: "dir", size: 0 });
          next.push({ path, handle: child as FolderHandle });
          continue;
        }
        const handle = child as FileSystemFileHandle;
        files.push({ path, handle });
        if (opts.metadata) {
          const file = await handle.getFile();
          entries.push({ path, kind: "file", size: file.size, modifiedAt: new Date(file.lastModified).toISOString() });
        } else {
          entries.push({ path, kind: "file", size: 0 });
        }
      }
    }
    queue = next;
  }
  return { entries, files, truncated: false };
}

function looksBinary(bytes: Uint8Array): boolean {
  return bytes.subarray(0, Math.min(bytes.length, BINARY_SNIFF_BYTES)).includes(0);
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** `*.ts`, `src/**\/*.go`, `*.{ts,tsx}`. A pattern without `/` matches the file name. */
function globMatcher(glob: string | null): ((path: string) => boolean) | null {
  if (!glob) return null;
  let source = "";
  let braces = 0;
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === "*" && glob[i + 1] === "*") {
      source += "(?:.*/)?";
      i++;
      if (glob[i + 1] === "/") i++;
      else source += "[^/]*";
    } else if (ch === "*") source += "[^/]*";
    else if (ch === "?") source += "[^/]";
    else if (ch === "{") {
      braces++;
      source += "(?:";
    } else if (ch === "}" && braces > 0) {
      braces--;
      source += ")";
    } else if (ch === "," && braces > 0) source += "|";
    else source += ch.replace(/[.+^$()|[\]\\{}]/g, "\\$&");
  }
  const regex = new RegExp(`^${source}$`);
  const byName = !glob.includes("/");
  return (path) => regex.test(byName ? path.slice(path.lastIndexOf("/") + 1) : path);
}

async function grep(root: FolderHandle, request: Extract<FolderRequest, { op: "grep" }>) {
  const fold = (text: string) => (request.ignoreCase ? text.toLowerCase() : text);
  const needle = fold(request.pattern);
  const matchesGlob = globMatcher(request.glob);
  const matches: { path: string; line: number; text: string }[] = [];

  let targets: { path: string; handle: FileSystemFileHandle }[];
  try {
    targets = [{ path: request.path, handle: await fileAt(root, request.path) }];
  } catch {
    targets = (
      await walk(root, request.path, {
        depth: 64,
        maxEntries: GREP_FILE_CAP,
        ignoreDirs: new Set(request.ignoreDirs),
        metadata: false,
      })
    ).files;
  }

  for (const target of targets) {
    if (matches.length >= request.maxHits) return { matches, truncated: true };
    if (matchesGlob && !matchesGlob(target.path)) continue;
    if (request.matchPaths && fold(target.path).includes(needle)) {
      matches.push({ path: target.path, line: 0, text: "(path match)" });
    }
    const file = await target.handle.getFile();
    if (file.size > request.maxFileBytes) continue;
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (looksBinary(bytes)) continue;
    const lines = new TextDecoder().decode(bytes).split(/\r?\n/);
    for (let i = 0; i < lines.length && matches.length < request.maxHits; i++) {
      if (fold(lines[i]).includes(needle)) {
        matches.push({ path: target.path, line: i + 1, text: lines[i].slice(0, 240) });
      }
    }
  }
  return { matches, truncated: matches.length >= request.maxHits };
}

export async function runFolderRequest(root: FolderHandle, request: FolderRequest): Promise<unknown> {
  switch (request.op) {
    case "list": {
      const { entries, truncated } = await walk(root, request.path, {
        depth: request.depth,
        maxEntries: request.maxEntries,
        ignoreDirs: new Set(request.ignoreDirs),
        metadata: request.depth <= 2,
      });
      return { entries, truncated };
    }
    case "read": {
      const file = await (await fileAt(root, request.path)).getFile();
      const modifiedAt = new Date(file.lastModified).toISOString();
      if (file.size > request.maxBytes) return { content: "", encoding: "utf-8", size: file.size, modifiedAt };
      const bytes = new Uint8Array(await file.arrayBuffer());
      return looksBinary(bytes)
        ? { content: toBase64(bytes), encoding: "base64", size: file.size, modifiedAt }
        : { content: new TextDecoder().decode(bytes), encoding: "utf-8", size: file.size, modifiedAt };
    }
    case "write": {
      const writable = await (await fileAt(root, request.path, true)).createWritable();
      await writable.write(request.content);
      await writable.close();
      return { bytes: new TextEncoder().encode(request.content).length };
    }
    case "grep":
      return grep(root, request);
  }
}

/** Undefined when the file does not exist. */
export async function readFolderText(root: FolderHandle, rel: string): Promise<string | undefined> {
  try {
    return await (await (await fileAt(root, rel)).getFile()).text();
  } catch (err) {
    if (err instanceof DOMException && (err.name === "NotFoundError" || err.name === "TypeMismatchError")) {
      return undefined;
    }
    throw err;
  }
}

/** Runs one request from the chat stream and posts the result back. Never throws. */
export async function answerFolderRequest(
  handle: FolderHandle | null,
  request: FolderRequest,
): Promise<void> {
  let reply: { id: string; ok: true; result: unknown } | { id: string; ok: false; error: string };
  try {
    if (!handle) throw new Error("The folder is not open in this tab. Ask the human to pick it again.");
    reply = { id: request.id, ok: true, result: await runFolderRequest(handle, request) };
  } catch (err) {
    reply = { id: request.id, ok: false, error: describeFolderError(err, request.path) };
  }
  await workspaceService.replyToFolderRequest(request.bridgeId, reply).catch((err: unknown) => {
    console.warn("Could not answer a folder request", err);
  });
}

/** Plain-language errors; the agent reads them as tool output. */
export function describeFolderError(err: unknown, path: string): string {
  if (err instanceof DOMException) {
    if (err.name === "NotFoundError") return `File not found: ${path}`;
    if (err.name === "TypeMismatchError") return `Wrong kind of entry (file vs folder): ${path}`;
    if (err.name === "NotAllowedError" || err.name === "SecurityError") {
      return "The human has not allowed this tab to use the folder. Ask them to send the message again and allow access.";
    }
    if (err.name === "NoModificationAllowedError" || err.name === "InvalidModificationError") {
      return `The browser refused to modify ${path}.`;
    }
  }
  return err instanceof Error ? err.message : String(err);
}
