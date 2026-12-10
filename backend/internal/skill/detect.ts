import type { Skill, SkillMatch } from "./types";

const STOP = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "to",
  "for",
  "of",
  "in",
  "on",
  "at",
  "is",
  "are",
  "be",
  "with",
  "this",
  "that",
  "it",
  "as",
  "by",
  "from",
  "use",
  "using",
  "please",
  "can",
  "you",
  "me",
  "my",
  "i",
]);

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2 && !STOP.has(token));
}

/**
 * Keyword/token overlap over name + description. Score is matched / skillTokens
 * (capped at 1). Empty message yields no matches.
 */
export function detectSkills(
  message: string,
  skills: readonly Pick<Skill, "id" | "name" | "description">[],
  topK = 3,
): SkillMatch[] {
  const query = tokens(message);
  if (query.length === 0 || skills.length === 0) return [];

  const querySet = new Set(query);
  const scored: SkillMatch[] = [];

  for (const skill of skills) {
    const skillTokens = tokens(`${skill.name.replace(/-/g, " ")} ${skill.description}`);
    if (skillTokens.length === 0) continue;

    const matched = [...new Set(skillTokens)].filter((token) => querySet.has(token));
    if (matched.length === 0) continue;

    const uniqueSkill = new Set(skillTokens);
    const score = Math.min(1, matched.length / Math.max(uniqueSkill.size, 1));
    // Boost when the skill name itself appears in the message.
    const nameParts = tokens(skill.name.replace(/-/g, " "));
    const nameHit = nameParts.length > 0 && nameParts.every((part) => querySet.has(part));
    const boosted = nameHit ? Math.min(1, score + 0.25) : score;

    scored.push({
      skillId: skill.id,
      skillName: skill.name,
      score: Math.round(boosted * 1000) / 1000,
      reason: `matched keywords: ${matched.slice(0, 6).join(", ")}`,
    });
  }

  return scored
    .sort((a, b) => b.score - a.score || a.skillName.localeCompare(b.skillName))
    .slice(0, topK);
}
