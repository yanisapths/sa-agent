import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import type { StateBackend } from "deepagents";
import { withWorkspaceRoot } from "../../internal/workspace/runtime";
import { AttachedProjectBackend } from "./attached-project";

const roots: string[] = [];

function repo(): string {
  const root = mkdtempSync(path.join(tmpdir(), "sa-attached-"));
  roots.push(root);
  writeFileSync(path.join(root, ".sa-ignore"), "*.secret\n!keep.secret\n");
  writeFileSync(path.join(root, "a.secret"), "super-secret-token");
  writeFileSync(path.join(root, "keep.secret"), "kept");
  writeFileSync(path.join(root, "notes.txt"), "hello");
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function pathsOf(files: Array<{ path: string }> | undefined): string[] {
  return (files ?? []).map((file) => file.path.replace(/\/+$/, ""));
}

describe("AttachedProjectBackend .sa-ignore", () => {
  test("hides ignored files and rejects read, write, and edit", async () => {
    const root = repo();
    const backend = new AttachedProjectBackend({
      ls: async () => ({ files: [] }),
      grep: async () => ({ matches: [] }),
      glob: async () => ({ files: [] }),
    } as unknown as StateBackend);

    await withWorkspaceRoot(root, async () => {
      const listed = await backend.ls("/");
      const names = pathsOf(listed.files);
      expect(names.some((item) => item.endsWith("a.secret"))).toBe(false);
      expect(names.some((item) => item.endsWith("keep.secret"))).toBe(true);

      const globbed = await backend.glob("**/*");
      expect(pathsOf(globbed.files).some((item) => item.endsWith("a.secret"))).toBe(false);

      const hits = await backend.grep("super-secret-token");
      expect(hits.matches ?? []).toEqual([]);

      const read = await backend.read("/a.secret");
      expect(read.error).toContain("excluded by .sa-ignore");

      const write = await backend.write("/a.secret", "nope");
      expect(write.error).toContain("excluded by .sa-ignore");

      const editIgnore = await backend.edit("/.sa-ignore", "*.secret", "");
      expect(editIgnore.error).toContain("excluded by .sa-ignore");
    });
  });
});
