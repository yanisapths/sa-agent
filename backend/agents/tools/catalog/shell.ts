import type { RunnableConfig } from "@langchain/core/runnables";
import { z } from "zod";
import { runShell } from "../core/shell";
import { defineTool, type ToolContext } from "./types";

function asConfig(ctx: ToolContext): RunnableConfig {
  return {
    configurable: {
      workspaceRoot: ctx.workspaceRoot,
      userId: ctx.userId,
      thread_id: ctx.threadId,
    },
  };
}

export const shellTools = [
  defineTool({
    name: "run_shell",
    description:
      "Run shell command(s) inside the attached local disk project folder. " +
      "Working directory defaults to the project root; optional cwd is relative to it. " +
      "Requires Choose in Finder / a disk path — not a browser-attached folder. " +
      "Unavailable when shell is missing from capabilities; then use workspace_ls / read_file and only call tools in your list. " +
      "Human approval is required before each call. " +
      "Use for builds, tests, git status, and other CLI diagnostics in the project.",
    schema: z.object({
      commands: z
        .array(z.string().min(1))
        .min(1)
        .describe("Shell commands to run sequentially in the project folder"),
      timeout_ms: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("Per-command timeout in milliseconds (default 30000, max 120000)"),
      max_output_length: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("Max characters of stdout/stderr to keep per command"),
      cwd: z
        .string()
        .optional()
        .describe(
          "Working directory relative to the project root, e.g. backend or apps/web",
        ),
    }),
    surfaces: ["langchain"],
    invoke: (args, ctx) => runShell(args, asConfig(ctx)),
  }),
] as const;
