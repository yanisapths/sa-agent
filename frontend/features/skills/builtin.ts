/**
 * Built-in skills shipped with the agent. Keep names in sync with
 * `backend/internal/skill/builtin.ts` → `BUILTIN_SKILL_NAMES`.
 */
export type BuiltinSkillDef = {
  name: string;
  description: string;
  aliases: readonly string[];
  label: string;
  chipLabel: string;
};

export const BUILTIN_SKILLS: readonly BuiltinSkillDef[] = [];
