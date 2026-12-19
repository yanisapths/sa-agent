/**
 * Workspace-jailed shell execution for the run_shell catalog tool.
 * Failures return text so a missing folder does not abort the agent run.
 */
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import type { RunnableConfig } from "@langchain/core/runnables";
import {
  isInside,
  resolveInsideRoot,
  WorkspacePathError,
} from "../../../internal/workspace/paths";
import { isBrowserRoot } from "../../../internal/workspace/source";
import { orToolError } from "../errors";
import { workspaceRootOf } from "./workspace";

const SOURCE = "Shell";

const NO_FOLDER =
  "No local folder is attached. Ask the human to pick a project with Work in a folder, " +
  "or mention @Projects/name.";

const BROWSER_FOLDER =
  "Shell is not available for browser-attached folders. Use workspace_ls / workspace_read / " +
  "ls / read_file instead. Only call tools that appear in your tool list. Read Makefile / package.json / " +
  ".gitlab-ci.yml for build commands and say they were not executed. Ask the human to re-attach " +
  "with Choose in Finder (backend on this Mac) when shell is required.";

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_OUTPUT = 64 * 1024;

export type ShellCallOutcome =
  | { type: "exit"; exit_code: number }
  | { type: "timeout" };

export type ShellCommandOutput = {
  stdout: string;
  stderr: string;
  outcome: ShellCallOutcome;
};

export type ShellResult = {
  output: ShellCommandOutput[];
  maxOutputLength?: number | null;
};

export type RunShellInput = {
  commands: string[];
  timeout_ms?: number;
  max_output_length?: number;
  /** Relative working directory inside the attached workspace. */
  cwd?: string;
};

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n... [truncated]`;
}

function resolveTimeout(timeoutMs: number | undefined): number {
  const raw = typeof timeoutMs === "number" && Number.isFinite(timeoutMs)
    ? timeoutMs
    : DEFAULT_TIMEOUT_MS;
  return Math.min(Math.max(1, Math.floor(raw)), MAX_TIMEOUT_MS);
}

function resolveMaxOutput(maxOutputLength: number | undefined): number {
  if (typeof maxOutputLength !== "number" || !Number.isFinite(maxOutputLength)) {
    return DEFAULT_MAX_OUTPUT;
  }
  return Math.min(Math.max(256, Math.floor(maxOutputLength)), DEFAULT_MAX_OUTPUT);
}

function execOne(
  command: string,
  cwd: string,
  timeoutMs: number,
  maxOutput: number,
): Promise<ShellCommandOutput> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const child = spawn(command, {
      shell: true,
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      env: process.env,
    });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);

    child.stdout?.on("data", (chunk: Buffer) => {
      if (stdout.length >= maxOutput) return;
      stdout += chunk.toString("utf8").slice(0, maxOutput - stdout.length);
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length >= maxOutput) return;
      stderr += chunk.toString("utf8").slice(0, maxOutput - stderr.length);
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        stdout: clip(stdout, maxOutput),
        stderr: clip(stderr || err.message, maxOutput),
        outcome: timedOut
          ? { type: "timeout" }
          : { type: "exit", exit_code: 1 },
      });
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        stdout: clip(stdout, maxOutput),
        stderr: clip(stderr, maxOutput),
        outcome: timedOut
          ? { type: "timeout" }
          : { type: "exit", exit_code: code ?? 1 },
      });
    });
  });
}

/**
 * Run shell commands with cwd jailed to the attached local workspace.
 * Returns a JSON string shaped like LangChain OpenAI ShellResult.
 */
export async function runShell(
  input: RunShellInput,
  config: RunnableConfig,
): Promise<string> {
  return orToolError(SOURCE, async () => {
    const attached = workspaceRootOf(config);
    if (!attached) return NO_FOLDER;
    if (isBrowserRoot(attached)) return BROWSER_FOLDER;

    // Canonicalise so macOS /var → /private/var does not fail isInside checks.
    let root: string;
    try {
      root = realpathSync(attached);
    } catch {
      return `${SOURCE}: Project folder could not be resolved`;
    }

    const commands = input.commands.filter(
      (cmd) => typeof cmd === "string" && cmd.trim().length > 0,
    );
    if (commands.length === 0) {
      return "No commands provided. Pass a non-empty commands array.";
    }

    let cwd: string;
    try {
      cwd = resolveInsideRoot(root, input.cwd?.trim() || ".", true);
      if (!isInside(root, cwd)) {
        return `${SOURCE}: Path escapes the project folder`;
      }
    } catch (err) {
      if (err instanceof WorkspacePathError) {
        return `${SOURCE}: ${err.message}`;
      }
      throw err;
    }

    const timeoutMs = resolveTimeout(input.timeout_ms);
    const maxOutput = resolveMaxOutput(input.max_output_length);

    const output: ShellCommandOutput[] = [];
    for (const command of commands) {
      output.push(await execOne(command, cwd, timeoutMs, maxOutput));
    }

    const result: ShellResult = {
      output,
      maxOutputLength:
        typeof input.max_output_length === "number"
          ? input.max_output_length
          : maxOutput,
    };
    return JSON.stringify(result);
  });
}
