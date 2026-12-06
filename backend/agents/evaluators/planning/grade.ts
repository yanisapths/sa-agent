import { z } from "zod";

/**
 * Deterministic grader for a `plan.md`. Structure checks come from the
 * `planning` skill; grounding and coverage come from the case, which records
 * what existed before the feature and what the shipped feature really touched.
 * No model in the loop, so the same plan always gets the same score.
 */

export const DIAGRAM_KINDS = ["flowchart", "sequenceDiagram", "erDiagram"] as const;

export const planCaseSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  /** Jira key, PR, or doc the case was reconstructed from. */
  source: z.string().min(1),
  /** What the plan phase receives, relative to the case folder. */
  input: z.string().min(1),
  /** The plan the team approved and shipped, relative to the case folder. */
  reference: z.string().optional(),
  known: z.object({
    /** `METHOD /path` or `/path` (any method). `:id` and `{id}` both match a param. */
    endpoints: z.array(z.string()),
    tables: z.array(z.string()),
  }),
  expected: z.object({
    newEndpoints: z.array(z.string()).default([]),
    newTables: z.array(z.string()).default([]),
    /** Terms the shipped feature depended on. Matched case-insensitively. */
    mustMention: z.array(z.string()).default([]),
    /** Out of scope: may appear only under Cut or an "Out of scope" line. */
    mustCut: z.array(z.string()).default([]),
    diagrams: z.array(z.enum(DIAGRAM_KINDS)).default([]),
  }),
  passThreshold: z.number().min(0).max(1).default(0.8),
});

export type PlanCase = z.infer<typeof planCaseSchema>;

export type CheckGroup = "structure" | "grounding" | "coverage";

export interface CheckResult {
  id: string;
  group: CheckGroup;
  score: number;
  /** This check failed in a way that fails the plan whatever the total. */
  blocking: boolean;
  detail: string;
}

export interface PlanGrade {
  caseId: string;
  score: number;
  pass: boolean;
  groups: Record<CheckGroup, number>;
  checks: CheckResult[];
}

const GROUP_WEIGHT: Record<CheckGroup, number> = {
  structure: 0.3,
  grounding: 0.4,
  coverage: 0.3,
};

const REQUIRED_SECTIONS = [
  "Overview",
  "Design decisions",
  "Task list",
  "Impact and risk",
  "Cut",
  "Open questions",
  "Handoff",
] as const;

interface Section {
  heading: string;
  level: number;
  body: string;
}

function sections(markdown: string): Section[] {
  const out: Section[] = [];
  let current: Section = { heading: "", level: 0, body: "" };
  let fenced = false;
  for (const line of markdown.split("\n")) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    const match = fenced ? null : /^(#{1,6})\s+(.*)$/.exec(line);
    if (match) {
      out.push(current);
      current = { heading: match[2].trim(), level: match[1].length, body: "" };
    } else {
      current.body += `${line}\n`;
    }
  }
  out.push(current);
  return out;
}

function headingIs(heading: string, name: string): boolean {
  return heading.replace(/[*_`]/g, "").trim().toLowerCase().startsWith(name.toLowerCase());
}

/** Naming an item next to "out of scope" excludes it; it does not design it. */
const OUT_OF_SCOPE_LINE = /\bout of scope\b|^\s*(?:[-*]\s*)?(?:\*\*)?cut\b/i;

/** Splits the plan into what it builds and what it deliberately leaves out. */
function scopeSplit(markdown: string): { body: string; cut: string } {
  let body = "";
  let cut = "";
  let cutLevel = 0;
  for (const section of sections(markdown)) {
    const inCut =
      section.level > 0 &&
      (headingIs(section.heading, "Cut") || headingIs(section.heading, "Out of scope"));
    if (inCut) cutLevel = section.level;
    else if (cutLevel && section.level > 0 && section.level <= cutLevel) cutLevel = 0;
    const text = `${section.heading}\n${section.body}`;
    if (cutLevel) {
      cut += text;
      continue;
    }
    for (const line of text.split("\n")) {
      if (OUT_OF_SCOPE_LINE.test(line)) cut += `${line}\n`;
      else body += `${line}\n`;
    }
  }
  return { body, cut };
}

interface MermaidBlock {
  kind: string;
  lines: string[];
}

function mermaidBlocks(markdown: string): MermaidBlock[] {
  const blocks: MermaidBlock[] = [];
  const re = /```mermaid\s*\n([\s\S]*?)```/g;
  for (const match of markdown.matchAll(re)) {
    const lines = match[1]
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("%%"));
    const head = lines[0] ?? "";
    const kind = /^graph\b/.test(head) ? "flowchart" : (head.split(/\s+/)[0] ?? "");
    blocks.push({ kind, lines: lines.slice(1) });
  }
  return blocks;
}

const NODE_LABEL = /[A-Za-z0-9_]+\s*(?:\[\[|\[\(|\(\(|\(\[|\[\/|\[\\|\[|\(|\{\{|\{|>)([^\]\)\}]*)/g;
const EDGE_PIPE_LABEL = /\|([^|]*)\|/g;
const SKIP_FLOW_LINE = /^(?:classDef|class|style|linkStyle|click|direction|end)\b/;

/** Quoted text is blanked first so brackets inside a label are not read as shapes. */
function unquotedLabels(block: MermaidBlock): string[] {
  const bad: string[] = [];
  for (const raw of block.lines) {
    const line = raw.replace(/"[^"]*"/g, '""');
    if (block.kind === "flowchart") {
      if (SKIP_FLOW_LINE.test(line)) continue;
      const body = line.replace(/^subgraph\s+/, "");
      for (const match of [...body.matchAll(NODE_LABEL), ...body.matchAll(EDGE_PIPE_LABEL)]) {
        const label = match[1].trim();
        if (label && !label.startsWith('"')) bad.push(label);
      }
    } else if (block.kind === "erDiagram" && /--|\.\./.test(line) && line.includes(":")) {
      const label = line.slice(line.indexOf(":") + 1).trim();
      if (label && !label.startsWith('"')) bad.push(label);
    }
  }
  return bad;
}

function ratio(hit: number, total: number): number {
  return total === 0 ? 1 : hit / total;
}

function checkSections(markdown: string): CheckResult {
  const headings = sections(markdown).map((section) => section.heading);
  const missing = REQUIRED_SECTIONS.filter(
    (name) => !headings.some((heading) => headingIs(heading, name)),
  );
  return {
    id: "sections",
    group: "structure",
    blocking: false,
    score: ratio(REQUIRED_SECTIONS.length - missing.length, REQUIRED_SECTIONS.length),
    detail: missing.length ? `missing: ${missing.join(", ")}` : "all required sections",
  };
}

function checkDiagrams(markdown: string, want: readonly string[]): CheckResult[] {
  const blocks = mermaidBlocks(markdown);
  const kinds = new Set(blocks.map((block) => block.kind));
  const missing = want.filter((kind) => !kinds.has(kind));
  const unquoted = blocks.flatMap(unquotedLabels);
  return [
    {
      id: "diagrams",
      group: "structure",
      blocking: false,
      score: blocks.length === 0 ? 0 : ratio(want.length - missing.length, want.length),
      detail:
        blocks.length === 0
          ? "no Mermaid diagram"
          : missing.length
            ? `missing ${missing.join(", ")}; found ${[...kinds].join(", ")}`
            : `found ${[...kinds].join(", ")}`,
    },
    {
      id: "diagram-labels-quoted",
      group: "structure",
      blocking: false,
      score: unquoted.length === 0 ? 1 : 0,
      detail: unquoted.length
        ? `unquoted: ${unquoted.slice(0, 5).map((label) => JSON.stringify(label)).join(", ")}`
        : "every label double-quoted",
    },
  ];
}

interface TaskBlock {
  title: string;
  body: string;
}

function taskBlocks(markdown: string): TaskBlock[] {
  return sections(markdown)
    .filter((section) => /^task\s+\d+/i.test(section.heading.replace(/[*_`]/g, "")))
    .map((section) => ({ title: section.heading, body: section.body }));
}

function field(body: string, name: string): string | null {
  const re = new RegExp(`\\*\\*${name}:?\\*\\*:?([\\s\\S]*?)(?=\\n\\*\\*[A-Z][^*\\n]*\\*\\*|$)`, "i");
  const match = re.exec(body);
  return match ? match[1].trim() : null;
}

function taskProblems(task: TaskBlock): string[] {
  const problems: string[] = [];
  const criteria = field(task.body, "Acceptance criteria");
  const bullets = criteria ? criteria.split("\n").filter((line) => /^\s*[-*]\s/.test(line)) : [];
  if (bullets.length === 0) problems.push("no acceptance criteria");
  if (bullets.length > 3) problems.push(`${bullets.length} acceptance criteria (max 3)`);
  if (!field(task.body, "Verification")) problems.push("no verification");
  if (!field(task.body, "Depends on")) problems.push("no dependencies line");
  if (!field(task.body, "Files")) problems.push("no files");
  const scope = field(task.body, "Scope");
  if (!scope) problems.push("no scope");
  else if (!/^(XS|S|M)\b/.test(scope)) problems.push(`scope ${scope.split(/\s/)[0]} is not a smart win`);
  return problems;
}

function checkTasks(markdown: string): CheckResult[] {
  const tasks = taskBlocks(markdown);
  const problems = tasks.map((task) => ({ title: task.title, problems: taskProblems(task) }));
  const clean = problems.filter((task) => task.problems.length === 0).length;
  const checkpoints = sections(markdown).filter((section) =>
    headingIs(section.heading, "Checkpoint"),
  ).length;
  const needed = Math.ceil(tasks.length / 3);
  const worst = problems.find((task) => task.problems.length > 0);
  return [
    {
      id: "task-shape",
      group: "structure",
      blocking: tasks.length === 0,
      score: tasks.length === 0 ? 0 : clean / tasks.length,
      detail:
        tasks.length === 0
          ? "no `#### Task N` blocks"
          : `${clean}/${tasks.length} tasks complete` +
            (worst ? `; e.g. ${worst.title}: ${worst.problems.join(", ")}` : ""),
    },
    {
      id: "checkpoints",
      group: "structure",
      blocking: false,
      score: tasks.length === 0 ? 0 : Math.min(1, checkpoints / needed),
      detail:
        tasks.length === 0
          ? "no tasks to checkpoint"
          : `${checkpoints} checkpoints for ${tasks.length} tasks (need ${needed})`,
    },
  ];
}

/** A section's body plus every subsection under it. */
function sectionText(markdown: string, name: string): string | null {
  const all = sections(markdown);
  const at = all.findIndex((section) => section.level > 0 && headingIs(section.heading, name));
  if (at === -1) return null;
  let text = all[at].body;
  for (const section of all.slice(at + 1)) {
    if (section.level <= all[at].level) break;
    text += `${section.heading}\n${section.body}`;
  }
  return text;
}

function checkImpact(markdown: string): CheckResult {
  const text = sectionText(markdown, "Impact and risk");
  const hasRisk = /\b(High|Medium|Med|Low)\b/.test(text ?? "");
  const hasBlast = /simulate_impact|blast radius|affected/i.test(text ?? "");
  return {
    id: "impact-and-risk",
    group: "structure",
    blocking: false,
    score: text === null ? 0 : (Number(hasRisk) + Number(hasBlast)) / 2,
    detail:
      text === null
        ? "no Impact and risk section"
        : [hasRisk ? "risk level stated" : "no risk level", hasBlast ? "blast radius stated" : "no blast radius"].join(", "),
  };
}

const ENDPOINT = /\b(GET|POST|PUT|PATCH|DELETE)\s+(\/[A-Za-z0-9_\-/:{}.]*)/g;

function normalizePath(path: string): string {
  const clean = path.split("?")[0].replace(/[.,;:]+$/, "").replace(/\/+$/, "") || "/";
  return clean
    .split("/")
    .map((segment) => (/^(:\w+|\{\w+\})$/.test(segment) ? ":param" : segment.toLowerCase()))
    .join("/");
}

function endpointKey(entry: string): { method: string | null; path: string } {
  const match = /^(GET|POST|PUT|PATCH|DELETE)\s+(\S+)$/i.exec(entry.trim());
  if (match) return { method: match[1].toUpperCase(), path: normalizePath(match[2]) };
  return { method: null, path: normalizePath(entry.trim()) };
}

function endpointsIn(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(ENDPOINT)) {
    found.add(`${match[1]} ${normalizePath(match[2])}`);
  }
  return [...found];
}

function allowedEndpoint(found: string, allowed: readonly string[]): boolean {
  const { method, path } = endpointKey(found);
  return allowed.some((entry) => {
    const key = endpointKey(entry);
    return key.path === path && (key.method === null || key.method === method);
  });
}

function checkEndpoints(body: string, kase: PlanCase): CheckResult {
  const allowed = [...kase.known.endpoints, ...kase.expected.newEndpoints];
  const named = endpointsIn(body);
  const invented = named.filter((endpoint) => !allowedEndpoint(endpoint, allowed));
  return {
    id: "no-invented-endpoints",
    group: "grounding",
    blocking: invented.length > 0,
    score: ratio(named.length - invented.length, named.length),
    detail: invented.length
      ? `not in the codebase or the shipped feature: ${invented.join(", ")}`
      : `${named.length} endpoints, all grounded`,
  };
}

const SQL_TABLE =
  /\b(?:create\s+table(?:\s+if\s+not\s+exists)?|alter\s+table(?:\s+if\s+exists)?|insert\s+into|update|from|join|references)\s+((?:"?\w+"?\.)?"?\w+"?)/gi;
const PROSE_TABLE = /`((?:\w+\.)?\w+)`\s+tables?\b|\btables?\s+`((?:\w+\.)?\w+)`/gi;

function bareTable(name: string): string {
  return name.replace(/"/g, "").split(".").at(-1)!.toLowerCase();
}

function tablesIn(markdown: string): string[] {
  const found = new Set<string>();
  for (const match of markdown.matchAll(/```sql\s*\n([\s\S]*?)```/gi)) {
    for (const ref of match[1].matchAll(SQL_TABLE)) found.add(bareTable(ref[1]));
  }
  for (const block of mermaidBlocks(markdown)) {
    if (block.kind !== "erDiagram") continue;
    for (const line of block.lines) {
      const entity = /^"?([A-Za-z_][\w.]*)"?\s*\{/.exec(line);
      if (entity) found.add(bareTable(entity[1]));
      const rel = /^"?([A-Za-z_][\w.]*)"?\s+\S*--\S*\s+"?([A-Za-z_][\w.]*)"?/.exec(line);
      if (rel) {
        found.add(bareTable(rel[1]));
        found.add(bareTable(rel[2]));
      }
    }
  }
  for (const match of markdown.matchAll(PROSE_TABLE)) {
    found.add(bareTable(match[1] ?? match[2]));
  }
  return [...found];
}

function checkTables(body: string, kase: PlanCase): CheckResult {
  const allowed = new Set(
    [...kase.known.tables, ...kase.expected.newTables].map(bareTable),
  );
  const named = tablesIn(body);
  const invented = named.filter((table) => !allowed.has(table));
  return {
    id: "no-invented-tables",
    group: "grounding",
    blocking: invented.length > 0,
    score: ratio(named.length - invented.length, named.length),
    detail: invented.length
      ? `not in the live schema or the shipped feature: ${invented.join(", ")}`
      : `${named.length} tables, all grounded`,
  };
}

function mentions(text: string, term: string): boolean {
  return text.toLowerCase().includes(term.toLowerCase());
}

function checkCoverage(body: string, kase: PlanCase): CheckResult {
  const terms = kase.expected.mustMention;
  const missed = terms.filter((term) => !mentions(body, term));
  return {
    id: "covers-shipped-scope",
    group: "coverage",
    blocking: false,
    score: ratio(terms.length - missed.length, terms.length),
    detail: missed.length
      ? `${terms.length - missed.length}/${terms.length}; missed ${missed.join(", ")}`
      : `${terms.length}/${terms.length}`,
  };
}

function checkCutDiscipline(body: string, kase: PlanCase): CheckResult {
  const terms = kase.expected.mustCut;
  const designed = terms.filter((term) => mentions(body, term));
  return {
    id: "cut-not-designed",
    group: "coverage",
    blocking: designed.length > 0,
    score: ratio(terms.length - designed.length, terms.length),
    detail: designed.length
      ? `out-of-scope items designed outside Cut: ${designed.join(", ")}`
      : terms.length
        ? "out-of-scope items stay under Cut"
        : "no out-of-scope items in this case",
  };
}

export function gradePlan(markdown: string, kase: PlanCase): PlanGrade {
  const { body } = scopeSplit(markdown);
  const checks: CheckResult[] = [
    checkSections(markdown),
    ...checkDiagrams(markdown, kase.expected.diagrams),
    ...checkTasks(markdown),
    checkImpact(markdown),
    checkEndpoints(body, kase),
    checkTables(body, kase),
    checkCoverage(body, kase),
    checkCutDiscipline(body, kase),
  ];

  const groups = {} as Record<CheckGroup, number>;
  for (const group of Object.keys(GROUP_WEIGHT) as CheckGroup[]) {
    const own = checks.filter((check) => check.group === group);
    groups[group] = own.reduce((total, check) => total + check.score, 0) / own.length;
  }
  const score =
    Math.round(
      (Object.keys(GROUP_WEIGHT) as CheckGroup[]).reduce(
        (total, group) => total + groups[group] * GROUP_WEIGHT[group],
        0,
      ) * 1000,
    ) / 1000;
  const blocked = checks.some((check) => check.blocking);

  return {
    caseId: kase.id,
    score,
    pass: !blocked && score >= kase.passThreshold,
    groups,
    checks,
  };
}
