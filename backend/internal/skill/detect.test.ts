import { describe, expect, test } from "bun:test";
import { detectSkills } from "./detect";

const SKILLS = [
  {
    id: "skl_jira",
    name: "jira-helper",
    description: "Open and summarize Jira tickets and user stories",
  },
  {
    id: "skl_sql",
    name: "sql-explainer",
    description: "Explain SQL queries against the product schema",
  },
];

describe("detectSkills", () => {
  test("empty message yields no matches", () => {
    expect(detectSkills("", SKILLS)).toEqual([]);
    expect(detectSkills("   ", SKILLS)).toEqual([]);
  });

  test("ranks jira keywords toward jira-helper", () => {
    const matches = detectSkills("please open a jira ticket for me", SKILLS, 3);
    expect(matches.length).toBeGreaterThan(0);
    expect(matches[0]?.skillName).toBe("jira-helper");
    expect(matches[0]?.score).toBeGreaterThan(0);
  });

  test("respects topK", () => {
    const matches = detectSkills("jira ticket sql schema query", SKILLS, 1);
    expect(matches).toHaveLength(1);
  });
});
