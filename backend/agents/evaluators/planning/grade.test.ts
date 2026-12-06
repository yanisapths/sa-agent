import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { loadCases } from "./cases";
import { gradePlan, planCaseSchema } from "./grade";

const fixture = (name: string) =>
  readFileSync(path.join(import.meta.dir, "fixtures", name), "utf-8");

const votesCase = planCaseSchema.parse({
  id: "votes-export",
  title: "Export votes as CSV",
  source: "fixture",
  input: "unused.md",
  known: { endpoints: ["GET /v1/polls/:id"], tables: ["polls", "votes"] },
  expected: {
    newEndpoints: ["GET /v1/polls/{pollId}/votes.csv"],
    mustMention: ["votes", "403"],
    mustCut: ["scheduled exports"],
    diagrams: ["flowchart", "erDiagram"],
  },
});

function check(grade: ReturnType<typeof gradePlan>, id: string) {
  const found = grade.checks.find((item) => item.id === id);
  if (!found) throw new Error(`no check ${id}`);
  return found;
}

describe("gradePlan", () => {
  test("a plan that follows the planning skill passes every check", () => {
    const grade = gradePlan(fixture("good-plan.md"), votesCase);
    const imperfect = grade.checks.filter((item) => item.score < 1);
    expect(imperfect).toEqual([]);
    expect(grade.score).toBe(1);
    expect(grade.pass).toBe(true);
  });

  test("a plan that invents, designs cut items, and skips structure fails", () => {
    const grade = gradePlan(fixture("bad-plan.md"), votesCase);
    expect(grade.pass).toBe(false);
    expect(check(grade, "no-invented-endpoints").detail).toContain("POST /v1/exports/schedule");
    expect(check(grade, "no-invented-tables").detail).toContain("export_jobs");
    expect(check(grade, "cut-not-designed").blocking).toBe(true);
    expect(check(grade, "diagram-labels-quoted").score).toBe(0);
    expect(check(grade, "diagrams").detail).toContain("erDiagram");
    const shape = check(grade, "task-shape").detail;
    expect(shape).toContain("4 acceptance criteria");
    expect(shape).toContain("scope XL");
    expect(shape).toContain("no verification");
    expect(check(grade, "checkpoints").score).toBe(0);
    expect(check(grade, "sections").detail).toContain("Cut");
  });

  test("items named only under Cut or next to out of scope are not designs", () => {
    const plan = `${fixture("good-plan.md")}\nScheduled exports stay out of scope for now.\n`;
    expect(check(gradePlan(plan, votesCase), "cut-not-designed").score).toBe(1);
  });

  test("every case in the grading set loads and its reference plan is gradable", () => {
    const cases = loadCases();
    expect(cases.length).toBeGreaterThan(0);
    for (const loaded of cases) {
      expect(loaded.input.length).toBeGreaterThan(0);
      if (loaded.reference) {
        const grade = gradePlan(loaded.reference, loaded.kase);
        expect(grade.score).toBeGreaterThan(0);
      }
    }
  });
});
