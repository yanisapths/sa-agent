import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { browserRoot } from "../../../internal/workspace/source";
import { runShell } from "./shell";

describe("runShell", () => {
  let root = "";

  beforeEach(async () => {
    root = await mkdtemp(path.join(realpathSync(tmpdir()), "sa-shell-"));
    await mkdir(path.join(root, "pkg"));
    await writeFile(path.join(root, "pkg", "hello.txt"), "hi\n");
  });

  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true });
  });

  test("refuses when no workspace is attached", async () => {
    const result = await runShell(
      { commands: ["echo hi"] },
      { configurable: {} },
    );
    expect(result).toContain("No local folder is attached");
  });

  test("refuses browser-attached folders", async () => {
    const result = await runShell(
      { commands: ["echo hi"] },
      { configurable: { workspaceRoot: browserRoot("ws-1") } },
    );
    expect(result).toContain("not available for browser-attached folders");
    expect(result).toContain("Choose in Finder");
    expect(result).toContain("Only call tools that appear in your tool list");
  });

  test("runs a command jailed to the workspace root", async () => {
    const raw = await runShell(
      { commands: ["pwd"] },
      { configurable: { workspaceRoot: root } },
    );
    const parsed = JSON.parse(raw) as {
      output: Array<{ stdout: string; outcome: { type: string; exit_code?: number } }>;
    };
    expect(parsed.output).toHaveLength(1);
    expect(parsed.output[0].outcome.type).toBe("exit");
    expect(parsed.output[0].outcome.exit_code).toBe(0);
    expect(parsed.output[0].stdout.trim()).toBe(root);
  });

  test("rejects cwd that escapes the project folder", async () => {
    const result = await runShell(
      { commands: ["echo hi"], cwd: ".." },
      { configurable: { workspaceRoot: root } },
    );
    expect(result).toMatch(/outside this project|Path escapes the project folder/);
  });

  test("honors relative cwd inside the project", async () => {
    const raw = await runShell(
      { commands: ["cat hello.txt"], cwd: "pkg" },
      { configurable: { workspaceRoot: root } },
    );
    const parsed = JSON.parse(raw) as {
      output: Array<{ stdout: string; outcome: { type: string; exit_code?: number } }>;
    };
    expect(parsed.output[0].outcome.exit_code).toBe(0);
    expect(parsed.output[0].stdout).toContain("hi");
  });

  test("captures non-zero exit codes", async () => {
    const raw = await runShell(
      { commands: ["exit 7"] },
      { configurable: { workspaceRoot: root } },
    );
    const parsed = JSON.parse(raw) as {
      output: Array<{ outcome: { type: string; exit_code?: number } }>;
    };
    expect(parsed.output[0].outcome).toEqual({ type: "exit", exit_code: 7 });
  });
});
