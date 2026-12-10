import { type ActionRequest } from "@/lib/chat-stream";

export type InterruptView = {
  /** One-line bottom line up front. */
  bluf: string;
  /** Short lines explaining the effect. */
  willDo: string[];
  /** Optional labeled body the human must actually read. */
  detail?: { label: string; text: string; mono?: boolean };
};

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function clip(text: string, max: number): string {
  const value = text.trim();
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1).trimEnd()}…`;
}

function specialistLabel(owner: string): string {
  return owner.replace(/^pvt-/, "PVT ").replace(/-/g, " ");
}

function filePath(args: Record<string, unknown>): string {
  return (
    asString(args.file_path) ||
    asString(args.path) ||
    asString(args.filename) ||
    asString(args.target)
  );
}

function sqlKind(sql: string): "read" | "insert" | "update" | "delete" | "run" {
  const head = sql.replace(/^\s*\(?\s*/u, "").slice(0, 12).toUpperCase();
  if (head.startsWith("SELECT") || head.startsWith("WITH")) return "read";
  if (head.startsWith("INSERT")) return "insert";
  if (head.startsWith("UPDATE")) return "update";
  if (head.startsWith("DELETE")) return "delete";
  return "run";
}

/** Default LangChain HITL dump — not useful as a title. */
export function isLegacyInterruptDescription(text: string | undefined): boolean {
  const value = text?.trim() ?? "";
  return (
    value.startsWith("Tool execution requires approval") ||
    /^Tool:\s+\S+\nArgs:/m.test(value)
  );
}

function fromArgs(action: ActionRequest): InterruptView {
  const { name, args } = action;

  if (name === "task") {
    const owner = asString(args.subagent_type) || "specialist";
    const label = specialistLabel(owner);
    const brief =
      asString(args.description) ||
      asString(args.prompt) ||
      asString(args.task);
    return {
      bluf: `Approve running the ${label} specialist?`,
      willDo: [
        `Hands work to ${label} and waits for its artifact.`,
        "Later phases stay blocked until you approve again.",
      ],
      detail: brief
        ? { label: "Brief for the specialist", text: clip(brief, 1600) }
        : undefined,
    };
  }

  if (name === "write_file" || name === "workspace_write") {
    const path = filePath(args) || "(path missing)";
    const content = asString(args.content);
    return {
      bluf: `Approve writing ${path}?`,
      willDo: ["Create or overwrite that file with the content below."],
      detail: content
        ? { label: "Content preview", text: clip(content, 1600), mono: true }
        : undefined,
    };
  }

  if (name === "edit_file") {
    const path = filePath(args) || "(path missing)";
    const oldString = asString(args.old_string);
    const newString = asString(args.new_string);
    const parts = [
      oldString ? `Find:\n${clip(oldString, 600)}` : "",
      newString ? `Replace with:\n${clip(newString, 600)}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    return {
      bluf: `Approve editing ${path}?`,
      willDo: ["Replace matching text in that file."],
      detail: parts ? { label: "Edit", text: parts, mono: true } : undefined,
    };
  }

  if (name === "write_files") {
    const files = Array.isArray(args.files) ? args.files : [];
    const names = files
      .map((file) => {
        const row =
          file && typeof file === "object"
            ? (file as Record<string, unknown>)
            : {};
        return (
          asString(row.path) || asString(row.filename) || asString(row.name)
        );
      })
      .filter(Boolean);
    return {
      bluf: `Approve saving ${names.length || files.length || "these"} file(s) to Artifacts?`,
      willDo: ["Write downloadable artifact file(s) for you."],
      detail:
        names.length > 0
          ? {
              label: "Files",
              text: names.map((item) => `• ${item}`).join("\n"),
            }
          : undefined,
    };
  }

  if (name === "run_sql") {
    const sql = asString(args.sql);
    const kind = sqlKind(sql);
    return {
      bluf:
        kind === "read"
          ? "Approve running this read-only SQL?"
          : `Approve this SQL ${kind}? It can change live data.`,
      willDo: [
        kind === "read"
          ? "Execute one statement against the live database (read-only transaction)."
          : "Execute one mutating statement against the live database after you approve.",
      ],
      detail: sql
        ? { label: "SQL", text: clip(sql, 1600), mono: true }
        : undefined,
    };
  }

  if (name === "run_shell") {
    const commands = Array.isArray(args.commands)
      ? args.commands
          .map((cmd) => (typeof cmd === "string" ? cmd.trim() : ""))
          .filter(Boolean)
      : [];
    const cwd = asString(args.cwd) || ".";
    return {
      bluf: `Approve running ${commands.length || "these"} shell command(s) in the project?`,
      willDo: [
        `Execute in the attached project folder (cwd: ${cwd}).`,
      ],
      detail:
        commands.length > 0
          ? {
              label: "Commands",
              text: commands.map((cmd) => `$ ${clip(cmd, 400)}`).join("\n"),
              mono: true,
            }
          : undefined,
    };
  }

  if (name === "record_decision") {
    const title = asString(args.title) || "Untitled decision";
    const body = [
      asString(args.context) && `Context: ${asString(args.context)}`,
      asString(args.decision) && `Decision: ${asString(args.decision)}`,
      asString(args.reason) && `Reason: ${asString(args.reason)}`,
    ]
      .filter(Boolean)
      .join("\n\n");
    return {
      bluf: `Approve recording decision: ${title}?`,
      willDo: [
        "Write a reviewable decision record under .sa/decisions/ and link it in the system model.",
      ],
      detail: body ? { label: "Decision", text: clip(body, 1600) } : undefined,
    };
  }

  if (name === "build_system_model") {
    return {
      bluf: "Approve rebuilding the system model?",
      willDo: [
        "Scan the attached project (or vault repo) and rebuild .sa/system-model.db.",
        "Deterministic — does not call a model.",
      ],
    };
  }

  const fallback =
    asString(args.description) ||
    asString(args.query) ||
    asString(args.sql) ||
    "";
  return {
    bluf: `Approve running ${name}?`,
    willDo: ["Execute this gated tool with the arguments shown in details."],
    detail: fallback
      ? { label: "Details", text: clip(fallback, 1600) }
      : undefined,
  };
}

/**
 * Prefer deriving a structured view from args (always readable). If the server
 * sent a non-legacy BLUF description, use its first line as the headline and
 * keep arg-derived willDo/detail as the body.
 */
export function interruptView(action: ActionRequest): InterruptView {
  const fromTool = fromArgs(action);
  const description = action.description?.trim() ?? "";
  if (!description || isLegacyInterruptDescription(description)) {
    return fromTool;
  }

  const lines = description
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line, index, all) => line.trim() || (index > 0 && all[index - 1]?.trim()));
  const bluf = (lines[0] ?? fromTool.bluf).trim();
  const rest = lines.slice(1).join("\n").trim();

  // Server BLUF already includes will-do + payload; show it as readable prose.
  if (rest) {
    return {
      bluf,
      willDo: [],
      detail: { label: "Action plan", text: rest },
    };
  }
  return { ...fromTool, bluf };
}

export const REJECT_INTERRUPT_MESSAGE =
  "User rejected this action. Do not retry the same tool call; revise the approach or ask what they want instead.";
