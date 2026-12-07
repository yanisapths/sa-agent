import ignore from "ignore";
import { z } from "zod";
import { config } from "../../config";
import {
  currentFolderBridge,
  FolderBridgeError,
  type BridgeEntry,
  type BridgeRequest,
  type FolderBridge,
} from "./bridge";
import { IGNORE_DIR_NAMES, WorkspacePathError } from "./paths";
import { isSaIgnoreFile, saIgnoreError } from "./sa-ignore";

/**
 * The browser-folder counterparts of `fs.ts`. The tab only walks, reads,
 * writes and greps; path rules, `.sa-ignore` and size caps are enforced here
 * so a misbehaving client cannot widen what the agent sees or touches.
 */

const IGNORE_DIRS = [...IGNORE_DIR_NAMES];
const SA_IGNORE_FILE = ".sa-ignore";
const SA_IGNORE_KEY = "sa-ignore";
const MAX_WALK_DEPTH = 24;
const MAX_WALK_ENTRIES = 5000;

const entrySchema = z.object({
  path: z.string(),
  kind: z.enum(["file", "dir"]),
  size: z.number().nonnegative().default(0),
  modifiedAt: z.string().optional(),
});

const resultSchemas = {
  list: z.object({ entries: z.array(entrySchema), truncated: z.boolean().default(false) }),
  read: z.object({
    content: z.string(),
    encoding: z.enum(["utf-8", "base64"]).default("utf-8"),
    size: z.number().nonnegative(),
    modifiedAt: z.string().optional(),
  }),
  write: z.object({ bytes: z.number().nonnegative() }),
  grep: z.object({
    matches: z.array(z.object({ path: z.string(), line: z.number().int().nonnegative(), text: z.string() })),
    truncated: z.boolean().default(false),
  }),
};

type Results = { [K in keyof typeof resultSchemas]: z.infer<(typeof resultSchemas)[K]> };

export type BrowserRead = Results["read"];

async function call<K extends BridgeRequest["op"]>(
  bridge: FolderBridge,
  request: Extract<BridgeRequest, { op: K }>,
): Promise<Results[K]> {
  const raw = await bridge.call(request);
  const parsed = resultSchemas[request.op].safeParse(raw);
  if (!parsed.success) {
    throw new FolderBridgeError(`The browser sent an invalid ${request.op} result.`);
  }
  return parsed.data as Results[K];
}

/** `/src/a.ts`, `src/a.ts`, `./src/a.ts` → `src/a.ts`; the root is `.`. */
export function toBrowserRelative(input: string): string {
  const posix = input.trim().replaceAll("\\", "/");
  const parts: string[] = [];
  for (const part of posix.split("/")) {
    if (!part || part === ".") continue;
    if (part === ".." || part.startsWith("~")) {
      throw new WorkspacePathError("Path escapes the project folder");
    }
    parts.push(part);
  }
  return parts.length > 0 ? parts.join("/") : ".";
}

function isGitRelative(rel: string): boolean {
  return rel === ".git" || rel.startsWith(".git/");
}

function hasIgnoredDir(rel: string): boolean {
  return rel.split("/").some((part) => IGNORE_DIR_NAMES.has(part));
}

async function saIgnore(bridge: FolderBridge): Promise<(rel: string) => boolean> {
  const cached = bridge.memo.get(SA_IGNORE_KEY) as Promise<(rel: string) => boolean> | undefined;
  if (cached) return cached;
  const loading = call(bridge, {
    op: "read",
    path: SA_IGNORE_FILE,
    maxBytes: 64 * 1024,
  })
    .then((file) => {
      const matcher = ignore().add(file.encoding === "utf-8" ? file.content : "");
      return (rel: string) => rel !== "." && ignore.isPathValid(rel) && matcher.ignores(rel);
    })
    .catch(() => () => false);
  bridge.memo.set(SA_IGNORE_KEY, loading);
  return loading;
}

function isUnder(base: string, rel: string): boolean {
  return base === "." || rel === base || rel.startsWith(`${base}/`);
}

export async function browserList(
  relative = ".",
  depth = 1,
  maxEntries: number = config.workspace.maxListEntries,
): Promise<{ entries: BridgeEntry[]; truncated: boolean }> {
  const bridge = currentFolderBridge();
  const rel = toBrowserRelative(relative);
  const excluded = await saIgnore(bridge);
  if (excluded(rel)) throw new WorkspacePathError(saIgnoreError(rel));
  const result = await call(bridge, {
    op: "list",
    path: rel,
    depth: Math.min(MAX_WALK_DEPTH, Math.max(1, Math.trunc(depth))),
    maxEntries: Math.min(MAX_WALK_ENTRIES, Math.max(1, Math.trunc(maxEntries))),
    ignoreDirs: IGNORE_DIRS,
  });
  const entries = result.entries.flatMap((entry) => {
    let path: string;
    try {
      path = toBrowserRelative(entry.path);
    } catch {
      return [];
    }
    if (path === "." || !isUnder(rel, path) || hasIgnoredDir(path) || excluded(path)) return [];
    return [{ ...entry, path }];
  });
  return { entries, truncated: result.truncated };
}

/** Same output shape as `formatTree` for disk folders. */
export async function browserTree(relative = ".", depth = 2): Promise<string> {
  const bounded = Math.min(4, Math.max(1, Math.trunc(depth)));
  const { entries } = await browserList(relative, bounded, Math.min(500, config.workspace.maxListEntries));
  if (entries.length === 0) return "(empty)";
  return entries.map((entry) => (entry.kind === "dir" ? `${entry.path}/` : entry.path)).join("\n");
}

/** Every file under `relative`, for glob matching. */
export async function browserWalk(relative = "."): Promise<{ entries: BridgeEntry[]; truncated: boolean }> {
  return browserList(relative, MAX_WALK_DEPTH, MAX_WALK_ENTRIES);
}

export async function browserRead(
  relative: string,
  maxBytes: number = config.workspace.maxReadBytes,
): Promise<BrowserRead> {
  const bridge = currentFolderBridge();
  const rel = toBrowserRelative(relative);
  if (rel === ".") throw new WorkspacePathError("Not a file");
  const excluded = await saIgnore(bridge);
  if (excluded(rel)) throw new WorkspacePathError(saIgnoreError(rel));
  const file = await call(bridge, { op: "read", path: rel, maxBytes });
  if (file.size > maxBytes) {
    throw new WorkspacePathError(`File exceeds the ${Math.round(maxBytes / 1024)} KB read limit`);
  }
  return file;
}

export async function browserWrite(
  relative: string,
  content: string,
): Promise<{ path: string; bytes: number }> {
  const bridge = currentFolderBridge();
  const rel = toBrowserRelative(relative);
  if (rel === ".") throw new WorkspacePathError("Not a file");
  const bytes = Buffer.byteLength(content, "utf-8");
  if (bytes > config.workspace.maxWriteBytes) {
    throw new WorkspacePathError(
      `Content exceeds the ${Math.round(config.workspace.maxWriteBytes / 1024)} KB write limit`,
    );
  }
  if (isGitRelative(rel)) throw new WorkspacePathError("Writes under .git are not allowed");
  const excluded = await saIgnore(bridge);
  if (isSaIgnoreFile(rel) || excluded(rel)) throw new WorkspacePathError(saIgnoreError(rel));
  await call(bridge, { op: "write", path: rel, content });
  return { path: rel, bytes };
}

export async function browserGrep(
  pattern: string,
  relative = ".",
  opts: { glob?: string | null; maxHits?: number; loose?: boolean } = {},
): Promise<{ matches: { path: string; line: number; text: string }[]; truncated: boolean }> {
  const maxHits = opts.maxHits ?? config.workspace.maxGrepHits;
  const needle = pattern.trim();
  if (!needle) throw new WorkspacePathError("Search pattern is required");
  const bridge = currentFolderBridge();
  const rel = toBrowserRelative(relative);
  const excluded = await saIgnore(bridge);
  if (excluded(rel)) throw new WorkspacePathError(saIgnoreError(rel));
  const result = await call(bridge, {
    op: "grep",
    pattern: opts.loose ? needle : pattern,
    path: rel,
    glob: opts.glob ?? null,
    maxHits: Math.min(1000, Math.max(1, Math.trunc(maxHits))),
    maxFileBytes: Math.min(config.workspace.maxReadBytes, 512 * 1024),
    ignoreDirs: IGNORE_DIRS,
    ignoreCase: Boolean(opts.loose),
    matchPaths: Boolean(opts.loose),
  });
  const matches = result.matches.flatMap((match) => {
    let path: string;
    try {
      path = toBrowserRelative(match.path);
    } catch {
      return [];
    }
    if (!isUnder(rel, path) || hasIgnoredDir(path) || excluded(path)) return [];
    return [{ path, line: match.line, text: match.text.slice(0, 240) }];
  });
  return { matches, truncated: result.truncated };
}
