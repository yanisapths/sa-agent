import { unzipSync } from "fflate";

import type { SkillCreateInput } from "./types";

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const MAX_ARCHIVE_BYTES = 8 * 1024 * 1024;
const MAX_ENTRY_BYTES = 1.5 * 1024 * 1024;
const MAX_FILES = 80;
const TEXT_EXT = new Set([
  ".md",
  ".txt",
  ".json",
  ".yaml",
  ".yml",
  ".csv",
  ".ts",
  ".js",
  ".py",
  ".sh",
  ".toml",
]);

export type ParsedSkillPackage = SkillCreateInput & {
  sourceName: string;
  referencePaths: string[];
};

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63);
}

function extname(path: string): string {
  const base = path.split("/").pop() ?? path;
  const idx = base.lastIndexOf(".");
  return idx >= 0 ? base.slice(idx).toLowerCase() : "";
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

/** Parse Claude-style SKILL.md front matter into create fields. */
export function parseSkillMd(text: string): Partial<SkillCreateInput> {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return { prompt: text.trim() };
  }
  const front = match[1] ?? "";
  const body = (match[2] ?? "").trim();
  const name = /^\s*name:\s*(.+)$/m.exec(front)?.[1]?.trim();
  const description = /^\s*description:\s*(.+)$/m.exec(front)?.[1]?.trim();
  return {
    ...(name ? { name: slugify(name) } : {}),
    ...(description ? { description } : {}),
    prompt: body || text.trim(),
  };
}

function normalizeZipPath(path: string): string | null {
  const cleaned = path.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!cleaned || cleaned.endsWith("/")) return null;
  if (cleaned.split("/").some((part) => part === ".." || part === "")) return null;
  return cleaned;
}

function findSkillMdPaths(paths: string[]): string[] {
  return paths
    .filter((path) => path === "SKILL.md" || path.endsWith("/SKILL.md"))
    .sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
}

function packageRootFor(skillPath: string): string {
  const idx = skillPath.lastIndexOf("/");
  return idx >= 0 ? skillPath.slice(0, idx + 1) : "";
}

function buildPromptWithReferences(
  body: string,
  references: Array<{ path: string; content: string }>,
): string {
  if (references.length === 0) return body.trim();
  const sections = references.map(
    (ref) => `## ${ref.path}\n\n${ref.content.trim()}`,
  );
  return `${body.trim()}\n\n---\n\n# Bundled references\n\n${sections.join("\n\n")}`;
}

function ensureCreateInput(
  partial: Partial<SkillCreateInput>,
  fallbackName: string,
): SkillCreateInput {
  const name = partial.name && NAME_RE.test(partial.name) ? partial.name : slugify(fallbackName);
  if (!NAME_RE.test(name)) {
    throw new Error(
      `Could not derive a valid skill name from "${fallbackName}". Rename the package folder or set name in SKILL.md front matter.`,
    );
  }
  const description = (partial.description ?? "").trim();
  if (description.length < 10) {
    throw new Error(
      "SKILL.md needs a description of at least 10 characters in its front matter.",
    );
  }
  const prompt = (partial.prompt ?? "").trim();
  if (!prompt) {
    throw new Error("SKILL.md body is empty.");
  }
  return { name, description, prompt };
}

async function parseMarkdownFile(file: File): Promise<ParsedSkillPackage> {
  const text = await file.text();
  const partial = parseSkillMd(text);
  const fallback = file.name.replace(/\.md$/i, "") || "skill";
  const input = ensureCreateInput(partial, fallback);
  return { ...input, sourceName: file.name, referencePaths: [] };
}

function parseArchiveBytes(
  bytes: Uint8Array,
  sourceName: string,
): ParsedSkillPackage {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes);
  } catch {
    throw new Error(`Could not read archive "${sourceName}". Use a .zip or .skill file.`);
  }

  const files = new Map<string, Uint8Array>();
  for (const [rawPath, data] of Object.entries(entries)) {
    const path = normalizeZipPath(rawPath);
    if (!path) continue;
    if (data.byteLength > MAX_ENTRY_BYTES) {
      throw new Error(`Archive entry "${path}" is too large (max 1.5 MB).`);
    }
    files.set(path, data);
  }

  if (files.size === 0) {
    throw new Error(`Archive "${sourceName}" is empty.`);
  }
  if (files.size > MAX_FILES) {
    throw new Error(`Archive has too many files (max ${MAX_FILES}).`);
  }

  const skillPaths = findSkillMdPaths([...files.keys()]);
  if (skillPaths.length === 0) {
    throw new Error(
      "Archive must contain a SKILL.md (top-level or inside one folder, e.g. ccoe-skill/SKILL.md).",
    );
  }

  // Prefer the shallowest SKILL.md; if several share that depth, require a single root folder.
  const depth = skillPaths[0]!.split("/").length;
  const candidates = skillPaths.filter((path) => path.split("/").length === depth);
  const skillPath = candidates[0]!;
  if (candidates.length > 1 && depth === 1) {
    // Multiple top-level SKILL.md files — not supported in one upload.
    throw new Error(
      "Archive contains multiple top-level SKILL.md files. Upload one skill package at a time.",
    );
  }

  const root = packageRootFor(skillPath);
  const skillText = decodeUtf8(files.get(skillPath)!);
  const partial = parseSkillMd(skillText);
  const folderFallback =
    root.replace(/\/$/, "").split("/").pop() ||
    sourceName.replace(/\.(zip|skill)$/i, "") ||
    "skill";

  const references: Array<{ path: string; content: string }> = [];
  for (const [path, data] of files) {
    if (path === skillPath) continue;
    if (root && !path.startsWith(root)) continue;
    if (!TEXT_EXT.has(extname(path))) continue;
    const relative = root ? path.slice(root.length) : path;
    references.push({ path: relative, content: decodeUtf8(data) });
  }
  references.sort((a, b) => a.path.localeCompare(b.path));

  const input = ensureCreateInput(
    {
      ...partial,
      prompt: buildPromptWithReferences(partial.prompt ?? "", references),
    },
    folderFallback,
  );

  return {
    ...input,
    sourceName,
    referencePaths: references.map((ref) => ref.path),
  };
}

async function parseArchiveFile(file: File): Promise<ParsedSkillPackage> {
  if (file.size > MAX_ARCHIVE_BYTES) {
    throw new Error(`"${file.name}" is too large (max 8 MB).`);
  }
  const buffer = new Uint8Array(await file.arrayBuffer());
  return parseArchiveBytes(buffer, file.name);
}

function isArchiveName(name: string): boolean {
  return /\.(zip|skill)$/i.test(name);
}

function isMarkdownName(name: string): boolean {
  return /\.md$/i.test(name);
}

/** Parse a .md, .zip, or .skill into a skill create payload. */
export async function parseSkillPackage(file: File): Promise<ParsedSkillPackage> {
  if (isMarkdownName(file.name)) {
    return parseMarkdownFile(file);
  }
  if (isArchiveName(file.name)) {
    return parseArchiveFile(file);
  }
  throw new Error(
    `"${file.name}" is not supported. Use SKILL.md, .zip, or .skill.`,
  );
}

export async function parseSkillPackages(
  files: File[],
): Promise<{ ok: ParsedSkillPackage[]; errors: string[] }> {
  const ok: ParsedSkillPackage[] = [];
  const errors: string[] = [];
  for (const file of files) {
    try {
      ok.push(await parseSkillPackage(file));
    } catch (err: unknown) {
      errors.push(err instanceof Error ? err.message : `Failed to parse ${file.name}`);
    }
  }
  return { ok, errors };
}
