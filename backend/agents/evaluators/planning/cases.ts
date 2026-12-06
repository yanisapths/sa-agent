import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { planCaseSchema, type PlanCase } from "./grade";

export const CASES_DIR = path.join(import.meta.dir, "cases");

export interface LoadedCase {
  dir: string;
  kase: PlanCase;
  input: string;
  reference: string | null;
}

export function loadCase(dir: string): LoadedCase {
  const file = path.join(dir, "case.json");
  const parsed = planCaseSchema.safeParse(JSON.parse(readFileSync(file, "utf-8")));
  if (!parsed.success) {
    throw new Error(`${file}: ${parsed.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`).join("; ")}`);
  }
  const kase = parsed.data;
  const reference = kase.reference ? path.join(dir, kase.reference) : null;
  return {
    dir,
    kase,
    input: readFileSync(path.join(dir, kase.input), "utf-8"),
    reference: reference && existsSync(reference) ? readFileSync(reference, "utf-8") : null,
  };
}

export function loadCases(root = CASES_DIR): LoadedCase[] {
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(path.join(root, entry.name, "case.json")))
    .map((entry) => loadCase(path.join(root, entry.name)))
    .sort((a, b) => a.kase.id.localeCompare(b.kase.id));
}
