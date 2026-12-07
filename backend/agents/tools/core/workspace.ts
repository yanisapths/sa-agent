/**
 * Runtime-agnostic workspace tools. Failures return text so a missing folder
 * does not abort the whole agent run.
 */
import type { RunnableConfig } from "@langchain/core/runnables";
import {
  browserGrep,
  browserRead,
  browserTree,
  browserWrite,
} from "../../../internal/workspace/browser-fs";
import { FolderBridgeError } from "../../../internal/workspace/bridge";
import {
  formatTree,
  grepWorkspace,
  readWorkspaceFile,
  writeWorkspaceFile,
  type GrepHit,
} from "../../../internal/workspace/fs";
import { WorkspacePathError } from "../../../internal/workspace/paths";
import { isBrowserRoot } from "../../../internal/workspace/source";
import { orToolError } from "../errors";

const SOURCE = "The project folder";

const NO_FOLDER =
  "No local folder is attached. Ask the human to pick a project with Work in a folder, " +
  "or mention @Projects/name.";

export function workspaceRootOf(config: RunnableConfig): string | undefined {
  const root = config.configurable?.workspaceRoot;
  return typeof root === "string" && root.trim() ? root.trim() : undefined;
}

type Ops = {
  disk: (root: string) => string;
  browser: () => Promise<string>;
};

function withRoot(config: RunnableConfig, ops: Ops): Promise<string> {
  return orToolError(SOURCE, async () => {
    const root = workspaceRootOf(config);
    if (!root) return NO_FOLDER;
    try {
      return isBrowserRoot(root) ? await ops.browser() : ops.disk(root);
    } catch (err) {
      if (err instanceof WorkspacePathError || err instanceof FolderBridgeError) {
        return `${SOURCE}: ${err.message}`;
      }
      throw err;
    }
  });
}

function formatHits(pattern: string, hits: readonly GrepHit[]): string {
  if (hits.length === 0) {
    return `No matches for "${pattern}" in the project folder.`;
  }
  return hits
    .map((hit) =>
      hit.line === 0
        ? `${hit.path}: ${hit.text}`
        : `${hit.path}:${hit.line}: ${hit.text}`,
    )
    .join("\n");
}

export async function listWorkspace(
  relative: string,
  depth: number,
  config: RunnableConfig,
): Promise<string> {
  return withRoot(config, {
    disk: (root) => `Project folder ${root}\n\n${formatTree(root, relative || ".", depth)}`,
    browser: async () =>
      `Project folder (on the human's computer)\n\n${await browserTree(relative || ".", depth)}`,
  });
}

export async function readWorkspace(
  relative: string,
  config: RunnableConfig,
): Promise<string> {
  return withRoot(config, {
    disk: (root) => readWorkspaceFile(root, relative).toString("utf-8"),
    browser: async () => {
      const file = await browserRead(relative);
      return file.encoding === "utf-8"
        ? file.content
        : Buffer.from(file.content, "base64").toString("utf-8");
    },
  });
}

export async function grepInWorkspace(
  pattern: string,
  relative: string,
  config: RunnableConfig,
): Promise<string> {
  return withRoot(config, {
    disk: (root) => formatHits(pattern, grepWorkspace(root, pattern, relative || ".")),
    browser: async () =>
      formatHits(pattern, (await browserGrep(pattern, relative || ".", { loose: true })).matches),
  });
}

export async function writeWorkspace(
  relative: string,
  content: string,
  config: RunnableConfig,
): Promise<string> {
  return withRoot(config, {
    disk: (root) => {
      const written = writeWorkspaceFile(root, relative, content);
      return `Wrote ${written.bytes} bytes to ${written.path}`;
    },
    browser: async () => {
      const written = await browserWrite(relative, content);
      return `Wrote ${written.bytes} bytes to ${written.path}`;
    },
  });
}
