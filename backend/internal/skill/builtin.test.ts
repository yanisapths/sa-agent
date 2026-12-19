import { describe, expect, test } from "bun:test";
import {
  isBuiltinSkillId,
  isBuiltinSkillName,
  listBuiltinSkills,
  mergeWithBuiltinSkills,
} from "./builtin";
import type { Skill } from "./types";

describe("builtin skills", () => {
  test("ships no built-in skills by default", () => {
    const skills = listBuiltinSkills("user_1");
    expect(skills).toEqual([]);
  });

  test("merge keeps user skills when no builtins exist", () => {
    const userSkill: Skill = {
      id: "skl_useruploaded",
      userId: "user_1",
      name: "custom-helper",
      description: "User-uploaded skill",
      prompt: "help",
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
    expect(merged.map((skill) => skill.name)).toEqual([
      "custom-helper",
      "ccoe-devops-ticket-opener",
    ]);
  });

  test("id and name helpers", () => {
    expect(isBuiltinSkillId("skl_builtin_example")).toBe(true);
    expect(isBuiltinSkillId("skl_abc")).toBe(false);
    expect(isBuiltinSkillName("custom-helper")).toBe(false);
    expect(isBuiltinSkillName("ccoe-devops-ticket-opener")).toBe(false);
  });
});
