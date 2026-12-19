import { SKILL_NAME_RE } from "./schema";

export type ParsedSkillMd = {
  name?: string;
  description?: string;
  prompt: string;
};

function unquote(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63);
}

function foldBlock(lines: string[], style: "folded" | "literal"): string {
  if (style === "literal") {
    return lines.map((line) => line.replace(/^\s+/, "")).join("\n").trim();
  }
  return lines
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ")
    .trim();
}

/**
 * Read `name` and `description` from SKILL.md YAML front matter.
 * Handles single-line values plus `>` / `|` blocks used by home skills.
 */
export function parseSkillMd(markdown: string): ParsedSkillMd {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { prompt: markdown.trim() };

  const front = match[1] ?? "";
  const body = (match[2] ?? "").trim();
  const lines = front.split(/\r?\n/);
  let name: string | undefined;
  let description: string | undefined;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const field = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!field) continue;
    const key = field[1];
    const raw = field[2] ?? "";
    if (key !== "name" && key !== "description") continue;

    let value: string;
    if (raw === ">" || raw === ">-" || raw === "|" || raw === "|-") {
      const block: string[] = [];
      while (i + 1 < lines.length) {
        const next = lines[i + 1] ?? "";
        if (next.trim() !== "" && !/^\s/.test(next)) break;
        i += 1;
        block.push(next);
      }
      value = foldBlock(block, raw.startsWith("|") ? "literal" : "folded");
    } else {
      value = unquote(raw);
    }

    if (key === "name") name = value;
    else description = value;
  }

  return {
    ...(name ? { name } : {}),
    ...(description ? { description } : {}),
    prompt: body || markdown.trim(),
  };
}

export function skillNameFrom(parsed: ParsedSkillMd, fallback: string): string | undefined {
  const candidate = slugify(parsed.name || fallback);
  return SKILL_NAME_RE.test(candidate) ? candidate : undefined;
}
