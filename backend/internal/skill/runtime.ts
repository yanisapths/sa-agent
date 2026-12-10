import { AsyncLocalStorage } from "node:async_hooks";
import type { Skill } from "./types";

const store = new AsyncLocalStorage<readonly Skill[]>();

/** Assigned skills for this chat turn only — never cached on the agent graph. */
export function withAssignedSkills<T>(
  skills: readonly Skill[] | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  return store.run(skills ?? [], fn);
}

export function currentAssignedSkills(): readonly Skill[] {
  return store.getStore() ?? [];
}

export function findAssignedSkill(ref: string): Skill | undefined {
  const needle = ref.trim().toLowerCase();
  if (!needle) return undefined;
  return currentAssignedSkills().find(
    (skill) => skill.id === ref || skill.name.toLowerCase() === needle,
  );
}

export function skillCatalogNote(skills: readonly Skill[]): string | undefined {
  if (skills.length === 0) return undefined;
  const lines = skills.map(
    (skill) => `- \`/${skill.name}\` (${skill.name}): ${skill.description}`,
  );
  return (
    `[Skills] The human may slash-select a skill, or you may load one with load_user_skill when it matches the request. ` +
    `Available skills:\n${lines.join("\n")}`
  );
}

export function skillDirective(skill: Skill): string {
  return (
    `[Skill: ${skill.name}] The human selected this skill. Follow these instructions for this turn:\n\n` +
    skill.prompt
  );
}
