import { describe, expect, test } from "bun:test";
import type { StateBackend } from "deepagents";
import {
  closeFolderBridge,
  openFolderBridge,
  settleFolderCall,
  withFolderBridge,
  type FolderBridge,
  type FolderBridgeEvent,
} from "../../internal/workspace/bridge";
import { withWorkspaceRoot } from "../../internal/workspace/runtime";
import { browserRoot } from "../../internal/workspace/source";
import {
  grepInWorkspace,
  listWorkspace,
  readWorkspace,
  writeWorkspace,
} from "../tools/core/workspace";
import { AttachedProjectBackend } from "./attached-project";

const USER = "user_browser";
const ROOT = browserRoot("wks_test");

/** Answers bridge requests the way the chat tab does, from an in-memory folder. */
function fakeTab(files: Record<string, string>) {
  const requests: FolderBridgeEvent[] = [];
  let bridge: FolderBridge;

  const answer = (event: FolderBridgeEvent): unknown => {
    const inside = (path: string) =>
      event.path === "." || path === event.path || path.startsWith(`${event.path}/`);
    switch (event.op) {
      case "list": {
        const dirs = new Set<string>();
        const entries: { path: string; kind: "file" | "dir"; size: number }[] = [];
        for (const [path, content] of Object.entries(files)) {
          if (!inside(path)) continue;
          const parts = path.split("/");
          for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/"));
          entries.push({ path, kind: "file", size: content.length });
        }
        for (const dir of dirs) if (inside(dir) && dir !== event.path) entries.push({ path: dir, kind: "dir", size: 0 });
        const base = event.path === "." ? 0 : event.path.split("/").length;
        return {
          entries: entries.filter((entry) => entry.path.split("/").length - base <= event.depth),
          truncated: false,
        };
      }
      case "read": {
        const content = files[event.path];
        if (content === undefined) throw new Error(`File not found: ${event.path}`);
        return { content, encoding: "utf-8", size: content.length };
      }
      case "write":
        files[event.path] = event.content;
        return { bytes: event.content.length };
      case "grep": {
        const matches = Object.entries(files).flatMap(([path, content]) =>
          inside(path)
            ? content.split("\n").flatMap((text, i) => (text.includes(event.pattern) ? [{ path, line: i + 1, text }] : []))
            : [],
        );
        return { matches, truncated: false };
      }
    }
  };

  const send = (event: FolderBridgeEvent) => {
    requests.push(event);
    queueMicrotask(() => {
      try {
        settleFolderCall(USER, event.bridgeId, { id: event.id, ok: true, result: answer(event) });
      } catch (err) {
        settleFolderCall(USER, event.bridgeId, {
          id: event.id,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });
  };

  bridge = openFolderBridge({ userId: USER, send });
  const run = <T>(fn: () => Promise<T>) =>
    withWorkspaceRoot(ROOT, () => withFolderBridge(bridge, fn));
  return { bridge, files, requests, run };
}

const state = {
  ls: async () => ({ files: [] }),
  grep: async () => ({ matches: [] }),
  glob: async () => ({ files: [] }),
} as unknown as StateBackend;

function sample(): Record<string, string> {
  return {
    ".sa-ignore": "*.secret\n",
    "README.md": "# Demo\nhello world\n",
    "src/app.ts": "export const greeting = 'hello';\n",
    "src/deep/util.ts": "export function add(a: number, b: number) { return a + b; }\n",
    "a.secret": "super-secret-token",
    ".git/config": "[core]",
  };
}

describe("AttachedProjectBackend over a browser folder", () => {
  test("lists, reads, globs and greps through the tab", async () => {
    const tab = fakeTab(sample());
    const backend = new AttachedProjectBackend(state);
    await tab.run(async () => {
      const listed = await backend.ls("/");
      const names = (listed.files ?? []).map((file) => file.path);
      expect(names).toContain("/README.md");
      expect(names).toContain("/src/");
      expect(names).toContain("/artifacts/");
      expect(names).not.toContain("/a.secret");
      expect(names.some((name) => name.startsWith("/.git"))).toBe(false);

      const read = await backend.read("/README.md");
      expect(read.content).toBe("# Demo\nhello world\n");
      expect(read.totalLines).toBe(2);

      const globbed = await backend.glob("**/*.ts");
      expect((globbed.files ?? []).map((file) => file.path)).toEqual(["/src/app.ts", "/src/deep/util.ts"]);

      const hits = await backend.grep("hello");
      expect((hits.matches ?? []).map((hit) => hit.path).sort()).toEqual(["/README.md", "/src/app.ts"]);
    });
    closeFolderBridge(tab.bridge);
  });

  test("writes and edits land in the browser folder", async () => {
    const tab = fakeTab(sample());
    const backend = new AttachedProjectBackend(state);
    await tab.run(async () => {
      const written = await backend.write("/src/new.ts", "export {};\n");
      expect(written.error).toBeUndefined();
      expect(tab.files["src/new.ts"]).toBe("export {};\n");

      const edited = await backend.edit("/src/app.ts", "'hello'", "'hi'");
      expect(edited.occurrences).toBe(1);
      expect(tab.files["src/app.ts"]).toContain("'hi'");
    });
    closeFolderBridge(tab.bridge);
  });

  test("enforces .sa-ignore, .git and path escapes on the server side", async () => {
    const tab = fakeTab(sample());
    const backend = new AttachedProjectBackend(state);
    await tab.run(async () => {
      expect((await backend.read("/a.secret")).error).toContain("excluded by .sa-ignore");
      expect((await backend.grep("super-secret-token")).matches).toEqual([]);
      expect((await backend.write("/a.secret", "x")).error).toContain("excluded by .sa-ignore");
      expect((await backend.write("/.sa-ignore", "")).error).toContain("excluded by .sa-ignore");
      expect((await backend.write("/.git/config", "x")).error).toContain(".git");
      expect((await backend.read("/../outside")).error).toContain("escapes");
    });
    expect(tab.files["a.secret"]).toBe("super-secret-token");
    expect(tab.files[".git/config"]).toBe("[core]");
    expect(tab.requests.some((event) => event.op === "write")).toBe(false);
    closeFolderBridge(tab.bridge);
  });

  test("keeps /artifacts in state, never in the human's folder", async () => {
    const tab = fakeTab(sample());
    const written: string[] = [];
    const backend = new AttachedProjectBackend({
      ...state,
      write: async (path: string) => {
        written.push(path);
        return { path, filesUpdate: null };
      },
    } as unknown as StateBackend);
    await tab.run(async () => {
      await backend.write("/artifacts/review.md", "# Review");
    });
    expect(written).toEqual(["/artifacts/review.md"]);
    expect(tab.requests.some((event) => event.op === "write")).toBe(false);
    closeFolderBridge(tab.bridge);
  });
});

describe("workspace tools over a browser folder", () => {
  test("ls, read, grep and write use the bridge", async () => {
    const tab = fakeTab(sample());
    const config = { configurable: { workspaceRoot: ROOT } };
    await tab.run(async () => {
      expect(await listWorkspace(".", 2, config)).toContain("src/app.ts");
      expect(await readWorkspace("README.md", config)).toContain("hello world");
      expect(await grepInWorkspace("add(", ".", config)).toContain("src/deep/util.ts:1:");
      expect(await writeWorkspace("notes.md", "hi", config)).toBe("Wrote 2 bytes to notes.md");
    });
    expect(tab.files["notes.md"]).toBe("hi");
    closeFolderBridge(tab.bridge);
  });

  test("explain instead of crashing when no tab is connected", async () => {
    const config = { configurable: { workspaceRoot: ROOT } };
    const text = await withWorkspaceRoot(ROOT, () => readWorkspace("README.md", config));
    expect(text).toContain("browser tab");
  });
});

describe("folder bridge", () => {
  test("rejects replies from another user and after close", async () => {
    let sent: FolderBridgeEvent | undefined;
    const bridge = openFolderBridge({ userId: USER, send: (event) => (sent = event) });
    const pending = bridge.call({ op: "read", path: "README.md", maxBytes: 10 });
    expect(sent).toBeDefined();
    expect(() => settleFolderCall("someone_else", bridge.id, { id: sent!.id, ok: true, result: {} })).toThrow();
    closeFolderBridge(bridge, "Turn over.");
    await expect(pending).rejects.toThrow("Turn over.");
    expect(() => settleFolderCall(USER, bridge.id, { id: sent!.id, ok: true, result: {} })).toThrow();
  });
});
