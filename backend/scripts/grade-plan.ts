import { appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { CASES_DIR, loadCase, loadCases, type LoadedCase } from "../agents/evaluators/planning/cases";
import { gradePlan, type PlanGrade } from "../agents/evaluators/planning/grade";

const USAGE = `Grade a plan.md against the planning grading set.

  bun run grade:plan                                  grade every case's reference plan
  bun run grade:plan --case <id> --plan <path>        grade a generated plan
  bun run grade:plan --case <id> --plan <path> --record   also append to cases/<id>/results.jsonl

Flags: --json prints machine-readable output. Exits 1 when a graded plan fails.`;

const { values } = parseArgs({
  options: {
    case: { type: "string" },
    plan: { type: "string" },
    json: { type: "boolean", default: false },
    record: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

function render(grade: PlanGrade, label: string): string {
  const pct = (value: number) => `${Math.round(value * 100)}%`.padStart(4);
  const lines = [
    `${grade.pass ? "PASS" : "FAIL"}  ${grade.caseId}  ${label}  score ${pct(grade.score)}` +
      `  (structure ${pct(grade.groups.structure)}, grounding ${pct(grade.groups.grounding)}, coverage ${pct(grade.groups.coverage)})`,
  ];
  for (const check of grade.checks) {
    const mark = check.blocking ? "✗!" : check.score === 1 ? "✓ " : "· ";
    lines.push(`  ${mark} ${check.id.padEnd(24)} ${pct(check.score)}  ${check.detail}`);
  }
  return lines.join("\n");
}

function main(): number {
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  if (values.plan && !values.case) {
    console.error("--plan needs --case <id>. Cases:", loadCases().map((c) => c.kase.id).join(", "));
    return 2;
  }

  const runs: Array<{ loaded: LoadedCase; plan: string; label: string }> = [];
  if (values.plan) {
    const loaded = loadCase(path.join(CASES_DIR, values.case as string));
    runs.push({ loaded, plan: readFileSync(values.plan, "utf-8"), label: values.plan });
  } else {
    const cases = values.case ? [loadCase(path.join(CASES_DIR, values.case))] : loadCases();
    for (const loaded of cases) {
      if (loaded.reference) runs.push({ loaded, plan: loaded.reference, label: "reference" });
      else console.error(`${loaded.kase.id}: no reference plan, skipped`);
    }
  }

  const grades = runs.map((run) => ({ ...run, grade: gradePlan(run.plan, run.loaded.kase) }));
  if (values.json) {
    console.log(JSON.stringify(grades.map(({ label, grade }) => ({ label, ...grade })), null, 2));
  } else {
    console.log(grades.map(({ grade, label }) => render(grade, label)).join("\n\n"));
  }

  if (values.record) {
    for (const { loaded, label, grade } of grades) {
      const row = {
        gradedAt: new Date().toISOString(),
        plan: label,
        score: grade.score,
        pass: grade.pass,
        groups: grade.groups,
        failed: grade.checks.filter((check) => check.score < 1).map((check) => check.id),
      };
      appendFileSync(path.join(loaded.dir, "results.jsonl"), `${JSON.stringify(row)}\n`);
    }
  }

  return values.plan && grades.some(({ grade }) => !grade.pass) ? 1 : 0;
}

process.exit(main());
