import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { listHomeSkills, mergeWithHomeSkills } from "./home";
import { parseSkillMd, skillNameFrom } from "./parse-md";
import type { Skill } from "./types";

const temps: string[] = [];

afterEach(() => {
  for (const dir of temps.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
  delete process.env.SA_HOME_SKILLS;
});

function tempHome(): string {
  const dir = mkdtempSync(path.join(import.meta.dir, ".tmp-home-skills-"));
  temps.push(dir);
  process.env.SA_HOME_SKILLS = "1";
  return dir;
}

function writeSkill(root: string, folder: string, markdown: string, extras?: Record<string, string>) {
  const dir = path.join(root, folder);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "SKILL.md"), markdown);
  for (const [relative, content] of Object.entries(extras ?? {})) {
    const file = path.join(dir, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
}

describe("parseSkillMd", () => {
  test("reads a folded description block", () => {
    const parsed = parseSkillMd(`---
name: golang-logging
description: >
  Best practices for structured logging in Go with log/slog.
  Emphasizes "Log Once", severity hygiene, context propagation, and middleware.
---
# Golang Logging Patterns
`);
    expect(parsed.name).toBe("golang-logging");
    expect(parsed.description).toContain("structured logging in Go");
    expect(parsed.description).toContain("Log Once");
    expect(parsed.prompt).toContain("Golang Logging Patterns");
    expect(skillNameFrom(parsed, "folder")).toBe("golang-logging");
  });
});

describe("home skills", () => {
  test("loads SKILL.md from ~/.agents/skills and inlines references", () => {
    const home = tempHome();
    writeSkill(
      path.join(home, ".agents", "skills"),
      "golang-logging",
      `---
name: golang-logging
description: >
  Best practices for structured logging in Go with log/slog.
---
# Body
`,
      { "references/log-schema.md": "Use a stable schema." },
    );

    const skills = listHomeSkills("user_1", home);
    expect(skills).toHaveLength(1);
    expect(skills[0]?.id).toBe("skl_home_golang_logging");
    expect(skills[0]?.home).toBe(true);
    expect(skills[0]?.description).toContain("structured logging");
    expect(skills[0]?.prompt).toContain("# Body");
    expect(skills[0]?.prompt).toContain("references/log-schema.md");
    expect(skills[0]?.prompt).toContain("Use a stable schema.");
  });

  test("dedupes a ~/.claude/skills symlink to the same package", () => {
    const home = tempHome();
    const agents = path.join(home, ".agents", "skills");
    writeSkill(
      agents,
      "golang-logging",
      `---
name: golang-logging
description: Best practices for structured logging in Go.
---
# Body
`,
    );
    mkdirSync(path.join(home, ".claude", "skills"), { recursive: true });
    symlinkSync(
      path.join(agents, "golang-logging"),
      path.join(home, ".claude", "skills", "golang-logging"),
    );

    expect(listHomeSkills("user_1", home).map((skill) => skill.name)).toEqual([
      "golang-logging",
    ]);
  });

  test("loads a Claude-only skill that is not under ~/.agents/skills", () => {
    const home = tempHome();
    writeSkill(
      path.join(home, ".claude", "skills"),
      "claude-only",
      `---
name: claude-only
description: A skill that lives only in the Claude home folder.
---
# Claude
`,
    );
    expect(listHomeSkills("user_1", home).map((skill) => skill.name)).toEqual(["claude-only"]);
  });

  test("skips packages with a short description", () => {
    const home = tempHome();
    writeSkill(
      path.join(home, ".agents", "skills"),
      "too-short",
      `---
name: too-short
description: short
---
# Body
`,
    );
    expect(listHomeSkills("user_1", home)).toEqual([]);
  });

  test("uploaded skills win on name", () => {
    const home = tempHome();
    writeSkill(
      path.join(home, ".agents", "skills"),
      "golang-logging",
      `---
name: golang-logging
description: Best practices for structured logging in Go.
---
# Home body
`,
    );
    const uploaded: Skill = {
      id: "skl_uploaded",
      userId: "user_1",
      name: "golang-logging",
      description: "Uploaded override for logging",
      prompt: "uploaded",
      connectorIds: [],
      createdAt: "2026-01-02T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
    };
    const merged = mergeWithHomeSkills("user_1", [uploaded], home);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.id).toBe("skl_uploaded");
    expect(merged[0]?.prompt).toBe("uploaded");
  });

  test("SA_HOME_SKILLS=0 disables the scan", () => {
    const home = tempHome();
    writeSkill(
      path.join(home, ".agents", "skills"),
      "golang-logging",
      `---
name: golang-logging
description: Best practices for structured logging in Go.
---
# Body
`,
    );
    process.env.SA_HOME_SKILLS = "0";
    expect(listHomeSkills("user_1", home)).toEqual([]);
  });
});
