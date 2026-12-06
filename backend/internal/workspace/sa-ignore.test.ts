import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import {
  grepWorkspace,
  listWorkspace,
  readWorkspaceFile,
  writeWorkspaceFile,
} from "./fs";
import { WorkspacePathError } from "./paths";
import { isSaIgnored, saIgnoreFor } from "./sa-ignore";

const roots: string[] = [];

function repo(rules: string | null): string {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), "sa-ignore-"));
  roots.push(root);
  writeFileSync(path.join(root, "a.secret"), "super-secret-token");
  writeFileSync(path.join(root, "keep.secret"), "kept");
  writeFileSync(path.join(root, "notes.txt"), "hello");
  if (rules !== null) writeFileSync(path.join(root, ".sa-ignore"), rules);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe(".sa-ignore", () => {
  test("a missing file ignores nothing", () => {
    const root = repo(null);
    expect(isSaIgnored(root, "a.secret")).toBe(false);
    expect(listWorkspace(root).some((entry) => entry.path === "a.secret")).toBe(true);
  });

  test("hides, rejects, and re-includes with gitignore rules", () => {
    const root = repo("*.secret\n!keep.secret\n");
    const ignored = saIgnoreFor(root);

    expect(ignored("a.secret")).toBe(true);
    expect(ignored("keep.secret")).toBe(false);

    const names = listWorkspace(root).map((entry) => entry.path);
    expect(names).not.toContain("a.secret");
    expect(names).toContain("keep.secret");
    expect(names).toContain("notes.txt");

    expect(() => readWorkspaceFile(root, "a.secret")).toThrow(WorkspacePathError);
    expect(() => readWorkspaceFile(root, "a.secret")).toThrow(/excluded by \.sa-ignore/);
    expect(readWorkspaceFile(root, "keep.secret").toString()).toBe("kept");

    expect(grepWorkspace(root, "super-secret-token")).toEqual([]);
    expect(grepWorkspace(root, "hello").some((hit) => hit.path === "notes.txt")).toBe(true);
    expect(grepWorkspace(root, "keep.secret").some((hit) => hit.path === "keep.secret")).toBe(true);

    expect(() => writeWorkspaceFile(root, "a.secret", "nope")).toThrow(/excluded by \.sa-ignore/);
    expect(() => writeWorkspaceFile(root, ".sa-ignore", "*")).toThrow(/excluded by \.sa-ignore/);
  });

  test("picks up an edit on the next call", () => {
    const root = repo("*.secret\n");
    expect(isSaIgnored(root, "notes.txt")).toBe(false);
    writeFileSync(path.join(root, ".sa-ignore"), "notes.txt\n");
    expect(isSaIgnored(root, "notes.txt")).toBe(true);
    expect(isSaIgnored(root, "a.secret")).toBe(false);
  });
});
