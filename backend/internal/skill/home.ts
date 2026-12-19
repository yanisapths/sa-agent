import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { isLocalDeployment } from "../product/connections";
import { parseSkillMd, skillNameFrom } from "./parse-md";
import type { Skill } from "./types";

const HOME_ID_PREFIX = "skl_home_";
const EPOCH = "2026-01-01T00:00:00.000Z";
const MAX_FILE_BYTES = 1.5 * 1024 * 1024;
const MAX_FILES = 80;
const MAX_PACKAGE_BYTES = 8 * 1024 * 1024;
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

export function isHomeSkillId(id: string): boolean {
  return id.startsWith(HOME_ID_PREFIX);
}

function homeSkillId(name: string): string {
  return `${HOME_ID_PREFIX}${name.replace(/-/g, "_")}`;
}

function envFlag(name: string): boolean | undefined {
  const raw = process.env[name]?.trim().toLowerCase();
  if (!raw) return undefined;
  if (raw === "0" || raw === "false" || raw === "off") return false;
  if (raw === "1" || raw === "true" || raw === "on") return true;
  return undefined;
}

/** Local Chat GUI reads the operator's home skill folders. Hosted processes do not. */
export function homeSkillsEnabled(): boolean {
  const override = envFlag("SA_HOME_SKILLS");
  if (override !== undefined) return override;
  return isLocalDeployment();
}

export function homeSkillRoots(home = os.homedir()): string[] {
  return [path.join(home, ".agents", "skills"), path.join(home, ".claude", "skills")];
}

function isInside(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function readInside(root: string, file: string): string | undefined {
  let real: string;
  try {
    real = realpathSync(file);
  } catch {
    return undefined;
  }
  if (!isInside(root, real)) return undefined;
  const stat = statSync(real);
  if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return undefined;
  return readFileSync(real, "utf8");
}

function collectReferences(skillRoot: string): Array<{ path: string; content: string }> {
  const references: Array<{ path: string; content: string }> = [];
  let total = 0;

  const walk = (dir: string) => {
    if (references.length >= MAX_FILES) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (references.length >= MAX_FILES) return;
      if (entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      let real: string;
      try {
        real = realpathSync(full);
      } catch {
        continue;
      }
      if (!isInside(skillRoot, real)) continue;
      const stat = statSync(real);
      if (stat.isDirectory()) {
        walk(real);
        continue;
      }
      if (!stat.isFile()) continue;
      const relative = path.relative(skillRoot, real).split(path.sep).join("/");
      if (relative === "SKILL.md") continue;
      if (!TEXT_EXT.has(path.extname(relative).toLowerCase())) continue;
      if (stat.size > MAX_FILE_BYTES) continue;
      if (total + stat.size > MAX_PACKAGE_BYTES) continue;
      const content = readFileSync(real, "utf8").trim();
      if (!content) continue;
      total += stat.size;
      references.push({ path: relative, content });
    }
  };

  walk(skillRoot);
  references.sort((a, b) => a.path.localeCompare(b.path));
  return references;
}

function promptWithReferences(
  body: string,
  references: Array<{ path: string; content: string }>,
): string {
  if (references.length === 0) return body.trim();
  const sections = references.map((ref) => `## ${ref.path}\n\n${ref.content}`);
  return `${body.trim()}\n\n---\n\n# Bundled references\n\n${sections.join("\n\n")}`;
}

function loadSkillDir(userId: string, skillRoot: string, folderName: string): Skill | undefined {
  const markdown = readInside(skillRoot, path.join(skillRoot, "SKILL.md"));
  if (!markdown) return undefined;

  const parsed = parseSkillMd(markdown);
  const name = skillNameFrom(parsed, folderName);
  const description = (parsed.description ?? "").trim();
  const prompt = promptWithReferences(parsed.prompt, collectReferences(skillRoot));
  if (!name || description.length < 10 || !prompt) return undefined;

  return {
    id: homeSkillId(name),
    userId,
    name,
    description,
    prompt,
    connectorIds: [],
    createdAt: EPOCH,
    updatedAt: EPOCH,
    home: true,
  };
}

function scanRoot(userId: string, root: string, seenReal: Set<string>, byName: Map<string, Skill>) {
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const skillPath = path.join(root, entry.name);
    let real: string;
    try {
      real = realpathSync(skillPath);
    } catch {
      continue;
    }
    if (seenReal.has(real)) continue;
    let stat;
    try {
      stat = statSync(real);
    } catch {
      continue;
    }
    if (!stat.isDirectory()) continue;
    const skill = loadSkillDir(userId, real, entry.name);
    if (!skill) continue;
    seenReal.add(real);
    if (!byName.has(skill.name)) byName.set(skill.name, skill);
  }
}

/** Skills found under `~/.agents/skills` and `~/.claude/skills`. */
export function listHomeSkills(userId: string, home = os.homedir()): Skill[] {
  if (!homeSkillsEnabled()) return [];
  const seenReal = new Set<string>();
  const byName = new Map<string, Skill>();
  for (const root of homeSkillRoots(home)) {
    scanRoot(userId, root, seenReal, byName);
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function findHomeSkill(userId: string, ref: string): Skill | undefined {
  const needle = ref.trim();
  if (!needle) return undefined;
  return listHomeSkills(userId).find(
    (skill) => skill.id === needle || skill.name === needle,
  );
}

/**
 * Existing skills win on name so an uploaded copy stays the source of truth.
 * Home skills are always available; they do not need a Plugins assignment.
 */
export function mergeWithHomeSkills(
  userId: string,
  skills: readonly Skill[],
  home = os.homedir(),
): Skill[] {
  const taken = new Set(skills.map((skill) => skill.name));
  return [...skills, ...listHomeSkills(userId, home).filter((skill) => !taken.has(skill.name))];
}
