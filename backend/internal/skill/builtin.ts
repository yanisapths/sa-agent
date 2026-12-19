import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Skill } from "./types";

/**
 * Built-in skills shipped with the agent. Always available for every user —
 * no Plugins upload or agent assignment required.
 *
 * Keep empty until a skill is intentionally shipped as built-in again.
 * Frontend mirror: `frontend/features/skills/builtin.ts` → `BUILTIN_SKILLS`.
 */
export const BUILTIN_SKILL_NAMES = [] as const;

export type BuiltinSkillName = (typeof BUILTIN_SKILL_NAMES)[number];

const SKILLS_ROOT = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../agents/resources/skills",
);

const EPOCH = "2026-01-01T00:00:00.000Z";

const cache = new Map<string, Omit<Skill, "userId">>();

function builtinId(name: string): string {
  return `skl_builtin_${name.replace(/-/g, "_")}`;
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseSkillMd(markdown: string): { name?: string; description?: string; prompt: string } {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { prompt: markdown.trim() };
  const front = match[1] ?? "";
  const body = (match[2] ?? "").trim();
  const name = /^\s*name:\s*(.+)$/m.exec(front)?.[1];
  const description = /^\s*description:\s*(.+)$/m.exec(front)?.[1];
  return {
    ...(name ? { name: unquote(name) } : {}),
    ...(description ? { description: unquote(description) } : {}),
    prompt: body || markdown.trim(),
  };
}

function loadBuiltin(name: BuiltinSkillName): Omit<Skill, "userId"> {
  const cached = cache.get(name);
  if (cached) return cached;

  const file = path.join(SKILLS_ROOT, name, "SKILL.md");
  const parsed = parseSkillMd(readFileSync(file, "utf8"));
  const skillName = parsed.name ?? name;
  const description = (parsed.description ?? "").trim();
  if (description.length < 10) {
    throw new Error(`Built-in skill "${name}" needs a description of at least 10 characters`);
  }
  const prompt = parsed.prompt.trim();
  if (!prompt) {
    throw new Error(`Built-in skill "${name}" has an empty SKILL.md body`);
  }

  const skill: Omit<Skill, "userId"> = {
    id: builtinId(name),
    name: skillName,
    description,
    prompt,
    connectorIds: [],
    createdAt: EPOCH,
    updatedAt: EPOCH,
    builtin: true,
  };
  cache.set(name, skill);
  return skill;
}

export function isBuiltinSkillId(id: string): boolean {
  return id.startsWith("skl_builtin_");
}

export function isBuiltinSkillName(name: string): boolean {
  return (BUILTIN_SKILL_NAMES as readonly string[]).includes(name);
}

/** All built-in skills, scoped to the requesting user for API shape consistency. */
export function listBuiltinSkills(userId: string): Skill[] {
  return BUILTIN_SKILL_NAMES.map((name) => ({
    ...loadBuiltin(name),
    userId,
  }));
}

/**
 * Built-ins first; drop user skills that collide on name so the shipped
 * definition stays the source of truth.
 */
export function mergeWithBuiltinSkills(userId: string, userSkills: readonly Skill[]): Skill[] {
  const builtins = listBuiltinSkills(userId);
  const builtinNames = new Set(builtins.map((skill) => skill.name));
  return [...builtins, ...userSkills.filter((skill) => !builtinNames.has(skill.name))];
}
