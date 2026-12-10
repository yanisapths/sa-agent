import { describe, expect, test } from "bun:test";
import {
  isBuiltinSkillId,
  isBuiltinSkillName,
  listBuiltinSkills,
  mergeWithBuiltinSkills,
} from "./builtin";
import type { Skill } from "./types";

describe("builtin skills", () => {
  test("loads system-impact-analysis from SKILL.md", () => {
    const skills = listBuiltinSkills("user_1");
    expect(skills.length).toBeGreaterThanOrEqual(1);
    const sia = skills.find((skill) => skill.name === "system-impact-analysis");
    expect(sia).toBeDefined();
    expect(sia?.builtin).toBe(true);
    expect(sia?.id).toBe("skl_builtin_system_impact_analysis");
    expect(sia?.description.length).toBeGreaterThanOrEqual(10);
    expect(sia?.prompt.length).toBeGreaterThan(100);
    expect(sia?.userId).toBe("user_1");
  });

  test("merge prefers builtin over same-named user skill", () => {
    const userSkill: Skill = {
      id: "skl_useruploaded",
      userId: "user_1",
      name: "system-impact-analysis",
      description: "User override that should be hidden",
      prompt: "override",
      connectorIds: [],
      createdAt: "2026-01-02T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
    };
    const other: Skill = {
      id: "skl_other",
      userId: "user_1",
      name: "ccoe-devops-ticket-opener",
      description: "Open DevOps tickets for CCOE",
      prompt: "ccoe",
      connectorIds: [],
      createdAt: "2026-01-02T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
    };
    const merged = mergeWithBuiltinSkills("user_1", [userSkill, other]);
    expect(merged.some((skill) => skill.id === "skl_useruploaded")).toBe(false);
    expect(merged.some((skill) => skill.name === "system-impact-analysis" && skill.builtin)).toBe(
      true,
    );
    expect(merged.some((skill) => skill.name === "ccoe-devops-ticket-opener")).toBe(true);
  });

  test("id and name helpers", () => {
    expect(isBuiltinSkillId("skl_builtin_system_impact_analysis")).toBe(true);
    expect(isBuiltinSkillId("skl_abc")).toBe(false);
    expect(isBuiltinSkillName("system-impact-analysis")).toBe(true);
    expect(isBuiltinSkillName("ccoe-devops-ticket-opener")).toBe(false);
  });
});
