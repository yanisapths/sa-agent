import {
  applyGrepMaxCount,
  normalizeReadPagination,
  type EditResult,
  type FileInfo,
  type GlobResult,
  type GrepResult,
  type LsResult,
  type ReadRawResult,
  type ReadResult,
  type WriteResult,
} from "deepagents";
import {
  browserGrep,
  browserList,
  browserRead,
  browserWalk,
  browserWrite,
  toBrowserRelative,
} from "../../internal/workspace/browser-fs";
import { mimeTypeOf } from "../../internal/workspace/fs";

const EMPTY_CONTENT_WARNING = "System reminder: File exists but has empty contents";
const GREP_HIT_CAP = 500;

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function toVirtual(rel: string, isDir = false): string {
  const base = rel === "." ? "/" : `/${rel}`;
  return isDir && base !== "/" ? `${base}/` : base;
}

function toInfo(entry: { path: string; kind: "file" | "dir"; size: number; modifiedAt?: string }): FileInfo {
  return {
    path: toVirtual(entry.path, entry.kind === "dir"),
    is_dir: entry.kind === "dir",
    size: entry.kind === "dir" ? 0 : entry.size,
    ...(entry.modifiedAt ? { modified_at: entry.modifiedAt } : {}),
  };
}

function replaceIn(
  content: string,
  oldString: string,
  newString: string,
  replaceAll: boolean,
): [string, number] | string {
  if (content === "" && oldString === "") return [newString, 0];
  if (oldString === "") return "Error: oldString cannot be empty when file has content";
  const occurrences = content.split(oldString).length - 1;
  if (occurrences === 0) return `Error: String not found in file: '${oldString}'`;
  if (occurrences > 1 && !replaceAll) {
    return `Error: String '${oldString}' has multiple occurrences (appears ${occurrences} times) in file. Use replace_all=True to replace all instances, or provide a more specific string with surrounding context.`;
  }
  return [content.split(oldString).join(newString), occurrences];
}

/**
 * Deep Agents filesystem over a folder the human picked in their browser.
 * Every call is a round trip to the open chat tab through the turn's folder
 * bridge, so results mirror `FilesystemBackend` in virtual mode.
 */
export class BrowserFolderBackend {
  async ls(path: string): Promise<LsResult> {
    try {
      const { entries } = await browserList(path || "/", 1);
      const files = entries.map(toInfo).sort((a, b) => a.path.localeCompare(b.path));
      return { files };
    } catch (err) {
      return { error: message(err) };
    }
  }

  async read(filePath: string, offset = 0, limit = 500): Promise<ReadResult> {
    try {
      const file = await browserRead(filePath);
      const mimeType = mimeTypeOf(filePath);
      if (file.encoding === "base64") {
        return { content: new Uint8Array(Buffer.from(file.content, "base64")), mimeType };
      }
      const content = file.content;
      if (!content || content.trim() === "") return { content: EMPTY_CONTENT_WARNING, mimeType };

      const pagination = normalizeReadPagination(offset, limit);
      const lines = content.split("\n");
      const totalLines = lines[lines.length - 1] === "" ? lines.length - 1 : lines.length;
      if (pagination.offset >= totalLines) {
        return { error: `Line offset ${pagination.offset} exceeds file length (${totalLines} lines)` };
      }
      const sliceEnd = Math.min(pagination.offset + pagination.limit, lines.length);
      const endLine = Math.min(pagination.offset + pagination.limit, totalLines);
      const selected = lines.slice(pagination.offset, sliceEnd);
      if (selected.length === 0 || pagination.limit === 0) {
        return { content: selected.join("\n"), mimeType };
      }
      return {
        content: selected.join("\n"),
        mimeType,
        totalLines,
        startLine: pagination.offset + 1,
        endLine,
        nextOffset: endLine < totalLines ? endLine : undefined,
      };
    } catch (err) {
      return { error: `Error reading file '${filePath}': ${message(err)}` };
    }
  }

  async readRaw(filePath: string): Promise<ReadRawResult> {
    try {
      const file = await browserRead(filePath);
      const modified = file.modifiedAt ?? new Date().toISOString();
      const content =
        file.encoding === "base64"
          ? new Uint8Array(Buffer.from(file.content, "base64"))
          : file.content;
      return {
        data: {
          content,
          mimeType: mimeTypeOf(filePath),
          created_at: modified,
          modified_at: modified,
        },
      };
    } catch (err) {
      return { error: message(err) };
    }
  }

  async write(filePath: string, content: string): Promise<WriteResult> {
    try {
      await browserWrite(filePath, content);
      return { path: filePath, filesUpdate: null };
    } catch (err) {
      return { error: `Error writing file '${filePath}': ${message(err)}` };
    }
  }

  async edit(
    filePath: string,
    oldString: string,
    newString: string,
    replaceAll = false,
  ): Promise<EditResult> {
    try {
      const file = await browserRead(filePath);
      if (file.encoding !== "utf-8") return { error: `Error: ${filePath} is not a text file` };
      const replaced = replaceIn(file.content, oldString, newString, replaceAll);
      if (typeof replaced === "string") return { error: replaced };
      const [next, occurrences] = replaced;
      await browserWrite(filePath, next);
      return { path: filePath, filesUpdate: null, occurrences };
    } catch (err) {
      return { error: `Error editing file '${filePath}': ${message(err)}` };
    }
  }

  async grep(
    pattern: string,
    path: string | null = "/",
    glob: string | null = null,
    maxCount: number | null = null,
  ): Promise<GrepResult> {
    try {
      const cap = maxCount && maxCount > 0 ? Math.min(maxCount, GREP_HIT_CAP) : GREP_HIT_CAP;
      const result = await browserGrep(pattern, path || "/", { glob, maxHits: cap });
      const matches = result.matches.map((match) => ({ ...match, path: toVirtual(match.path) }));
      const capped = applyGrepMaxCount({ result: { matches }, maxCount });
      return result.truncated ? { ...capped, truncated: true } : capped;
    } catch (err) {
      return { error: message(err) };
    }
  }

  async glob(pattern: string, searchPath = "/"): Promise<GlobResult> {
    try {
      const base = toBrowserRelative(searchPath || "/");
      const matcher = new Bun.Glob(pattern.replace(/^\/+/, ""));
      const { entries, truncated } = await browserWalk(base);
      const files = entries
        .filter((entry) => entry.kind === "file")
        .filter((entry) => {
          const relToBase = base === "." ? entry.path : entry.path.slice(base.length + 1);
          return matcher.match(relToBase);
        })
        .map(toInfo)
        .sort((a, b) => a.path.localeCompare(b.path));
      return truncated ? { files, truncated: true } : { files };
    } catch (err) {
      return { error: message(err) };
    }
  }

  async uploadFiles(files: Array<[string, Uint8Array]>) {
    const results: Array<{ path: string; error: "invalid_path" | "permission_denied" | null }> = [];
    for (const [filePath, content] of files) {
      try {
        await browserWrite(filePath, new TextDecoder().decode(content));
        results.push({ path: filePath, error: null });
      } catch {
        results.push({ path: filePath, error: "permission_denied" });
      }
    }
    return results;
  }

  async downloadFiles(paths: string[]) {
    const results: Array<{
      path: string;
      content: Uint8Array | null;
      error: "file_not_found" | null;
    }> = [];
    for (const filePath of paths) {
      try {
        const file = await browserRead(filePath);
        const bytes =
          file.encoding === "base64"
            ? Buffer.from(file.content, "base64")
            : Buffer.from(file.content, "utf-8");
        results.push({ path: filePath, content: new Uint8Array(bytes), error: null });
      } catch {
        results.push({ path: filePath, content: null, error: "file_not_found" });
      }
    }
    return results;
  }
}

export const browserFolderBackend = new BrowserFolderBackend();
