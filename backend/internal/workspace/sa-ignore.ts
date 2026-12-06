import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import ignore from "ignore";

const FILE_NAME = ".sa-ignore";

type Cached = {
  mtimeMs: number;
  matches: (relPosix: string) => boolean;
};

const cache = new Map<string, Cached>();

function normalize(relPosix: string): string {
  return relPosix
    .replaceAll("\\", "/")
    .replace(/^\.\//, "")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
}

function load(root: string): (relPosix: string) => boolean {
  const file = path.join(root, FILE_NAME);
  let mtimeMs = -1;
  let text = "";
  try {
    const st = statSync(file);
    mtimeMs = st.mtimeMs;
    const cached = cache.get(root);
    if (cached && cached.mtimeMs === mtimeMs) return cached.matches;
    text = readFileSync(file, "utf8");
  } catch {
    const cached = cache.get(root);
    if (cached && cached.mtimeMs === -1) return cached.matches;
    const matches = () => false;
    cache.set(root, { mtimeMs: -1, matches });
    return matches;
  }

  const matcher = ignore().add(text);
  const matches = (relPosix: string) => {
    const rel = normalize(relPosix);
    if (!rel || rel === ".") return false;
    if (!ignore.isPathValid(rel)) return false;
    return matcher.ignores(rel);
  };
  cache.set(root, { mtimeMs, matches });
  return matches;
}

/** Gitignore-style matcher for `<root>/.sa-ignore`. Missing file ignores nothing. */
export function saIgnoreFor(root: string): (relPosix: string) => boolean {
  return (relPosix: string) => load(root)(relPosix);
}

export function isSaIgnored(root: string, relPosix: string): boolean {
  return load(root)(relPosix);
}

/** The rules file is visible and readable, and never writable by the agent. */
export function isSaIgnoreFile(relPosix: string): boolean {
  const rel = normalize(relPosix);
  return rel === FILE_NAME || rel.endsWith(`/${FILE_NAME}`);
}

export function saIgnoreError(relPosix: string): string {
  const rel = normalize(relPosix) || FILE_NAME;
  return `${rel} is excluded by .sa-ignore`;
}
