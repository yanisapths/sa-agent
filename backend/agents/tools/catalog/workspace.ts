import type { RunnableConfig } from "@langchain/core/runnables";
import { z } from "zod";
import {
  grepInWorkspace,
  listWorkspace,
  readWorkspace,
  writeWorkspace,
} from "../core/workspace";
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

export const workspaceTools = [
  defineTool({
    name: "workspace_ls",
    description:
      "List files in the attached project folder (disk or browser-attached). " +
      "Path is relative to the project root (e.g. internal/handler/voting). " +
      "Prefer this or ls. Only call tools that appear in your tool list. " +
      "ls also sees this folder from / when a project is attached.",
    schema: z.object({
      path: z
        .string()
        .default(".")
        .describe(
          "Directory relative to the project root, e.g. src/ or internal/handler/voting",
        ),
      depth: z
        .number()
        .int()
        .min(1)
        .max(4)
        .default(2)
        .describe("How many directory levels to include"),
    }),
    surfaces: ["langchain"],
    invoke: ({ path, depth }, ctx) =>
      listWorkspace(path, depth, asConfig(ctx)),
  }),
  defineTool({
    name: "workspace_read",
    description:
      "Read a text file from the attached project folder (disk or browser-attached). " +
      "Path is relative to the project root. If the name is wrong, this returns the directory listing. " +
      "Prefer this or read_file. Only call tools that appear in your tool list. " +
      "read_file also sees this folder (use /internal/handler/voting/foo.go).",
    schema: z.object({
      path: z
        .string()
        .min(1)
        .describe(
          "Relative file path, e.g. README.md or internal/handler/voting/handler.go",
        ),
    }),
    surfaces: ["langchain"],
    invoke: ({ path }, ctx) => readWorkspace(path, asConfig(ctx)),
  }),
  defineTool({
    name: "workspace_grep",
    description:
      "Search file names and text contents in the attached project folder (disk or browser-attached). " +
      "Case-insensitive. Prefer this or grep. Only call tools that appear in your tool list. " +
      "grep also sees this folder from / when a project is attached.",
    schema: z.object({
      pattern: z.string().min(1).describe("Text to search for"),
      path: z
        .string()
        .default(".")
        .describe("Relative directory to search under"),
    }),
    surfaces: ["langchain"],
    invoke: ({ pattern, path }, ctx) =>
      grepInWorkspace(pattern, path, asConfig(ctx)),
  }),
  defineTool({
    name: "workspace_write",
    description:
      "Create or overwrite a file inside the attached local project folder. " +
      "Path is relative to the folder root. Parent directories are created. " +
      "Do not write under .git. Do not use this for phase artifacts at /artifacts/*.md " +
      "(those still use write_file) or for human downloads (those still use write_files).",
    schema: z.object({
      path: z
        .string()
        .min(1)
        .describe("Relative file path to write, e.g. src/orders/service.ts"),
      content: z.string().describe("Full file contents"),
    }),
    surfaces: ["langchain"],
    invoke: ({ path, content }, ctx) =>
      writeWorkspace(path, content, asConfig(ctx)),
  }),
] as const;
