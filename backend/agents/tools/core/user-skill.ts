import { findAssignedSkill, currentAssignedSkills } from "../../../internal/skill/runtime";
import { reportSkillUsage } from "../../../internal/skill/usage";

export function loadUserSkill(name: string): string {
  const skill = findAssignedSkill(name);
  if (!skill) {
    const available = currentAssignedSkills()
      .map((item) => item.name)
      .join(", ");
    return available
      ? `Skill "${name}" is not assigned. Available: ${available}.`
      : `Skill "${name}" is not available. No user skills are assigned to this agent.`;
  }
  reportSkillUsage({ skill: skill.name, trigger: "load_user_skill" });
  return `# ${skill.name}\n\n${skill.description}\n\n${skill.prompt}`;
}
