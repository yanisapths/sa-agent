/**
 * Built-in skills shipped with the agent. Keep names in sync with
 * `backend/internal/skill/builtin.ts` → `BUILTIN_SKILL_NAMES`.
 */
export const BUILTIN_SKILLS = [
  {
    name: "system-impact-analysis",
    description:
      "Map a BRD or high-level solution to microservices, frontend screens, and database impact",
    aliases: ["/impact", "/impact-analysis", "/sia"],
    label: "System Impact Analysis",
    chipLabel: "Impact Analysis",
  },
] as const;

export type BuiltinSkillDef = (typeof BUILTIN_SKILLS)[number];
