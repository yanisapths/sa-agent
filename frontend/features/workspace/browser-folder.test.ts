import { beforeAll, describe, expect, mock, test } from "bun:test";

import type { FolderHandle, FolderRequest } from "./browser-folder";

mock.module("./service", () => ({ workspaceService: {} }));

let runFolderRequest: (root: FolderHandle, request: FolderRequest) => Promise<unknown>;
let readFolderText: (root: FolderHandle, rel: string) => Promise<string | undefined>;

beforeAll(async () => {
  ({ runFolderRequest, readFolderText } = await import("./browser-folder"));
});

const notFound = () => new DOMException("missing", "NotFoundError");

class FakeFile {
  readonly kind = "file";
  constructor(
    readonly name: string,
    public content: string | Uint8Array,
  ) {}
  async getFile() {
    return new File([this.content], this.name, { lastModified: 0 });
  }
  async createWritable() {
    return {
      write: async (data: string) => {
        this.content = data;
      },
      close: async () => undefined,
    };
  }
}

class FakeDir {
  readonly kind = "directory";
  readonly children = new Map<string, FakeDir | FakeFile>();
  constructor(readonly name: string) {}
  async *entries() {
    for (const entry of this.children) yield entry;
  }
  async getDirectoryHandle(name: string, opts?: { create?: boolean }) {
    const found = this.children.get(name);
    if (found instanceof FakeDir) return found;
    if (found) throw new DOMException("file", "TypeMismatchError");
    if (!opts?.create) throw notFound();
    const dir = new FakeDir(name);
    this.children.set(name, dir);
    return dir;
  }
  async getFileHandle(name: string, opts?: { create?: boolean }) {
    const found = this.children.get(name);
    if (found instanceof FakeFile) return found;
    if (found) throw new DOMException("dir", "TypeMismatchError");
    if (!opts?.create) throw notFound();
    const file = new FakeFile(name, "");
    this.children.set(name, file);
    return file;
  }
}

function folder(files: Record<string, string | Uint8Array>): { root: FolderHandle; dir: FakeDir } {
  const dir = new FakeDir("repo");
  for (const [path, content] of Object.entries(files)) {
    const parts = path.split("/");
    const name = parts.pop() as string;
    let at = dir;
    for (const part of parts) {
      let next = at.children.get(part);
      if (!next) {
        next = new FakeDir(part);
        at.children.set(part, next);
      }
      at = next as FakeDir;
    }
    at.children.set(name, new FakeFile(name, content));
  }
  return { root: dir as unknown as FolderHandle, dir };
}

const base = { bridgeId: "b", id: "1" };
const ignoreDirs = ["node_modules", ".git"];

function sample() {
  return folder({
    "README.md": "# Demo\nHello World\n",
    "src/app.ts": "export const hello = 1;\n",
    "src/view.tsx": "export const View = () => null;\n",
    "src/deep/util.go": "package util // hello\n",
    "node_modules/pkg/index.js": "hello from deps",
    ".git/HEAD": "ref: main",
    "logo.png": new Uint8Array([137, 80, 78, 71, 0, 1, 2]),
  });
}

describe("runFolderRequest", () => {
  test("list walks breadth-first, root-relative, skipping ignored dirs", async () => {
    const { root } = sample();
    const result = (await runFolderRequest(root, { ...base, op: "list", path: ".", depth: 2, maxEntries: 50, ignoreDirs })) as {
      entries: { path: string; kind: string }[];
    };
    const paths = result.entries.map((entry) => entry.path);
    expect(paths).toContain("README.md");
    expect(paths).toContain("src/app.ts");
    expect(paths).not.toContain("src/deep/util.go");
    expect(paths.some((path) => path.startsWith("node_modules") || path.startsWith(".git"))).toBe(false);

    const sub = (await runFolderRequest(root, { ...base, op: "list", path: "src/deep", depth: 1, maxEntries: 50, ignoreDirs })) as {
      entries: { path: string }[];
    };
    expect(sub.entries.map((entry) => entry.path)).toEqual(["src/deep/util.go"]);
  });

  test("list reports truncation at the entry cap", async () => {
    const { root } = sample();
    const result = (await runFolderRequest(root, { ...base, op: "list", path: ".", depth: 4, maxEntries: 2, ignoreDirs })) as {
      entries: unknown[];
      truncated: boolean;
    };
    expect(result.entries).toHaveLength(2);
    expect(result.truncated).toBe(true);
  });

  test("read returns text as utf-8 and binary as base64", async () => {
    const { root } = sample();
    const text = (await runFolderRequest(root, { ...base, op: "read", path: "README.md", maxBytes: 1024 })) as {
      content: string;
      encoding: string;
    };
    expect(text).toMatchObject({ content: "# Demo\nHello World\n", encoding: "utf-8" });

    const binary = (await runFolderRequest(root, { ...base, op: "read", path: "logo.png", maxBytes: 1024 })) as {
      content: string;
      encoding: string;
    };
    expect(binary.encoding).toBe("base64");
    expect(Array.from(Buffer.from(binary.content, "base64"))).toEqual([137, 80, 78, 71, 0, 1, 2]);
  });

  test("read reports the size without content when over the limit", async () => {
    const { root } = sample();
    const big = (await runFolderRequest(root, { ...base, op: "read", path: "README.md", maxBytes: 4 })) as {
      content: string;
      size: number;
    };
    expect(big.content).toBe("");
    expect(big.size).toBeGreaterThan(4);
  });

  test("write creates missing folders and overwrites", async () => {
    const { root } = sample();
    await runFolderRequest(root, { ...base, op: "write", path: "docs/new/notes.md", content: "hi" });
    expect(await readFolderText(root, "docs/new/notes.md")).toBe("hi");
    await runFolderRequest(root, { ...base, op: "write", path: "README.md", content: "replaced" });
    expect(await readFolderText(root, "README.md")).toBe("replaced");
  });

  test("grep: case-sensitive literal, glob on the file name, skips binary and ignored dirs", async () => {
    const { root } = sample();
    const grep = (extra: Partial<Extract<FolderRequest, { op: "grep" }>>) =>
      runFolderRequest(root, {
        ...base,
        op: "grep",
        pattern: "hello",
        path: ".",
        glob: null,
        maxHits: 50,
        maxFileBytes: 1024,
        ignoreDirs,
        ignoreCase: false,
        matchPaths: false,
        ...extra,
      }) as Promise<{ matches: { path: string; line: number }[] }>;

    const strict = await grep({});
    expect(strict.matches.map((hit) => hit.path).sort()).toEqual(["src/app.ts", "src/deep/util.go"]);

    const loose = await grep({ ignoreCase: true });
    expect(loose.matches.map((hit) => hit.path)).toContain("README.md");

    expect((await grep({ glob: "*.go" })).matches.map((hit) => hit.path)).toEqual(["src/deep/util.go"]);
    expect((await grep({ glob: "*.{ts,tsx}", pattern: "export" })).matches).toHaveLength(2);
    expect((await grep({ glob: "src/**/*.go" })).matches.map((hit) => hit.path)).toEqual(["src/deep/util.go"]);

    const byPath = await grep({ pattern: "view", ignoreCase: true, matchPaths: true });
    expect(byPath.matches).toContainEqual(expect.objectContaining({ path: "src/view.tsx", line: 0 }));
  });

  test("grep on a single file searches only that file", async () => {
    const { root } = sample();
    const result = (await runFolderRequest(root, {
      ...base,
      op: "grep",
      pattern: "hello",
      path: "src/app.ts",
      glob: null,
      maxHits: 50,
      maxFileBytes: 1024,
      ignoreDirs,
      ignoreCase: false,
      matchPaths: false,
    })) as { matches: { path: string }[] };
    expect(result.matches.map((hit) => hit.path)).toEqual(["src/app.ts"]);
  });

  test("refuses paths that climb out of the folder", async () => {
    const { root } = sample();
    await expect(
      runFolderRequest(root, { ...base, op: "read", path: "../secret", maxBytes: 10 }),
    ).rejects.toThrow("escapes");
  });

  test("readFolderText is undefined for a missing file", async () => {
    const { root } = sample();
    expect(await readFolderText(root, ".sa/product.json")).toBeUndefined();
  });
});
