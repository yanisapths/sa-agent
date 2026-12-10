import { PHASE, PVT_PHASE } from "./harness";
import { SPECIALISTS } from "./specialists";

type ToolCallLike = {
  name?: string;
  args?: Record<string, unknown>;
};

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function clip(text: string, max: number): string {
  const value = text.trim();
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1).trimEnd()}…`;
}

function specialistMeta(owner: string): { label: string; willDo: string } {
  const phase = [...Object.values(PHASE), ...Object.values(PVT_PHASE)].find(
    (row) => row.owner === owner,
  );
  const spec = SPECIALISTS[owner as keyof typeof SPECIALISTS];
  const label = owner.replace(/^pvt-/, "PVT ").replace(/-/g, " ");
  const willDo = phase?.produces
    ? `Produce ${phase.produces}.`
    : spec?.description
      ? spec.description
      : `Run the ${label} specialist and return its artifact.`;
  return { label, willDo };
}

function filePath(args: Record<string, unknown>): string {
  return (
    asString(args.file_path) ||
    asString(args.path) ||
    asString(args.filename) ||
    asString(args.target)
  );
}

function sqlKind(sql: string): string {
  const head = sql.replace(/^\s*\(?\s*/u, "").slice(0, 12).toUpperCase();
  if (head.startsWith("SELECT") || head.startsWith("WITH")) return "read";
  if (head.startsWith("INSERT")) return "insert";
  if (head.startsWith("UPDATE")) return "update";
  if (head.startsWith("DELETE")) return "delete";
  return "run";
}

function section(title: string, body: string): string {
  const text = body.trim();
  if (!text) return "";
  return `${title}\n${text}`;
}

/**
 * BLUF approval copy for HITL interrupts. First line is the decision ask;
 * following lines explain what will happen and surface the payload the human
 * needs to judge.
 */
export function interruptBlufMessage(toolCall: ToolCallLike): string {
  const name = asString(toolCall.name) || "tool";
  const args = toolCall.args ?? {};

  if (name === "task") {
    const owner = asString(args.subagent_type) || "specialist";
    const { label, willDo } = specialistMeta(owner);
    const brief =
      asString(args.description) ||
      asString(args.prompt) ||
      asString(args.task);
    return [
      `Approve running the ${label} specialist?`,
      "",
      `Action plan: ${willDo}`,
      "Will not continue to later phases until you approve again.",
      brief ? `\nBrief for the specialist:\n${clip(brief, 1200)}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  }

  if (name === "write_file" || name === "workspace_write") {
    const path = filePath(args) || "(path missing)";
    const content = asString(args.content);
    return [
      `Approve writing ${path}?`,
      "",
      "Action plan: create or overwrite that file with the content below.",
      content ? `\nContent preview:\n${clip(content, 1200)}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  }

  if (name === "edit_file") {
    const path = filePath(args) || "(path missing)";
    const oldString = asString(args.old_string);
    const newString = asString(args.new_string);
    return [
      `Approve editing ${path}?`,
      "",
      "Action plan: replace matching text in that file.",
      oldString ? `\nFind:\n${clip(oldString, 500)}` : "",
      newString ? `\nReplace with:\n${clip(newString, 500)}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  }

  if (name === "write_files") {
    const files = Array.isArray(args.files) ? args.files : [];
    const names = files
      .map((file) => {
        const row = file && typeof file === "object" ? (file as Record<string, unknown>) : {};
        return asString(row.path) || asString(row.filename) || asString(row.name);
      })
      .filter(Boolean);
    const list =
      names.length > 0
        ? names.map((item) => `- ${item}`).join("\n")
        : "- (file list missing)";
    return [
      `Approve saving ${names.length || files.length || "these"} file(s) to Artifacts?`,
      "",
      "Action plan: write downloadable artifact file(s) for you.",
      "",
      list,
    ].join("\n");
  }

  if (name === "run_sql") {
    const sql = asString(args.sql);
    const kind = sqlKind(sql);
    const bluf =
      kind === "read"
        ? "Approve running this read-only SQL?"
        : `Approve this SQL ${kind}? It can change live data.`;
    return [
      bluf,
      "",
      kind === "read"
        ? "Action plan: execute one statement against the live database (read-only transaction)."
        : "Action plan: execute one mutating statement against the live database after you approve.",
      sql ? `\nSQL:\n${clip(sql, 1200)}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  }

  if (name === "run_shell") {
    const commands = Array.isArray(args.commands)
      ? args.commands
          .map((cmd) => (typeof cmd === "string" ? cmd.trim() : ""))
          .filter(Boolean)
      : [];
    const cwd = asString(args.cwd) || ".";
    const list =
      commands.length > 0
        ? commands.map((cmd) => `- ${clip(cmd, 400)}`).join("\n")
        : "- (commands missing)";
    return [
      `Approve running ${commands.length || "these"} shell command(s) in the project?`,
      "",
      `Action plan: execute in the attached project folder (cwd: ${cwd}).`,
      "",
      list,
    ].join("\n");
  }

  if (name === "record_decision") {
    const title = asString(args.title) || "Untitled decision";
    return [
      `Approve recording decision: ${title}?`,
      "",
      "Action plan: write a reviewable decision record under .sa/decisions/ and link it in the system model.",
      section("\nContext", asString(args.context)),
      section("\nDecision", asString(args.decision)),
      section("\nReason", asString(args.reason)),
    ]
      .filter(Boolean)
      .join("\n");
  }

  if (name === "build_system_model") {
    return [
      "Approve rebuilding the system model?",
      "",
      "Action plan: scan the attached project (or vault repo) and rebuild .sa/system-model.db.",
      "This is deterministic and does not call a model.",
    ].join("\n");
  }

  return [
    `Approve running ${name}?`,
    "",
    "Action plan: execute this gated tool with the arguments below.",
    `\nArgs:\n${clip(JSON.stringify(args, null, 2), 1200)}`,
  ].join("\n");
}
