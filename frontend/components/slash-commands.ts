export interface SlashCommand {
  token: string;
  aliases: string[];
  label: string;
  description: string;
  chipLabel: string;
  /**
   * Prepended to the message so the router reads the intent as prose. Empty for
   * phase, style, and skill commands, which travel as structured fields instead.
   */
  promptPrefix: string;
  /** Drives the icon and the mutual-exclusion rule below. */
  kind: "mcp" | "phase" | "style" | "skill";
  /**
   * The backend specialist to pin for this turn — one of the `owner` names in
   * `backend/agents/harness.ts`. Sent as the `phase` field on `/chat`, which
   * takes the choice away from the router.
   */
  phase?: string;
  /**
   * Reply style for this turn — sent as the `style` field on `/chat`. Style
   * chips stick across sends until dismissed.
   */
  style?: string;
  /** User skill name — sent as the `skill` field on `/chat`. */
  skill?: string;
}

export const CAVEMAN_COMMAND: SlashCommand = {
  token: "/caveman",
  aliases: ["/cave"],
  label: "Caveman",
  description: "Short declarative replies. No fluff. Default on; dismiss to refuse",
  chipLabel: "Caveman",
  promptPrefix: "",
  kind: "style",
  style: "caveman",
};

/**
 * Slash commands come in four kinds.
 *
 * `/jira` and `/jira-create` are MCP commands: they rewrite the message so the
 * agent knows to read or create a ticket. The phase commands name which
 * specialist runs, deterministically, instead of leaving it to the router.
 * `/caveman` is the default sticky style: it does not rewrite the text, starts
 * on, and survives across sends until the chip is dismissed. Skill commands
 * pin a built-in or user-uploaded skill for the turn.
 *
 * The `sa-` prefix is the feature loop; `pvt-` is the separate Production
 * Verification Test prep track. They are not phases of one another.
 */
export const BUILTIN_SLASH_COMMANDS: SlashCommand[] = [
  {
    token: "/jira",
    aliases: ["/mcp", "/story"],
    label: "Atlassian Jira",
    description: "Read a user story by ticket key",
    chipLabel: "Jira",
    promptPrefix: "Read user story",
    kind: "mcp",
  },
  {
    token: "/jira-create",
    aliases: ["/create-jira", "/jira-new"],
    label: "Create Jira",
    description: "Create a Jira ticket (project key + summary)",
    chipLabel: "Create Jira",
    promptPrefix: "Create a Jira ticket",
    kind: "mcp",
  },
  CAVEMAN_COMMAND,
  {
    token: "/sa-discuss",
    aliases: ["/discuss"],
    label: "Discuss",
    description: "Ground the request, map fields, list gaps",
    chipLabel: "Discuss",
    promptPrefix: "",
    kind: "phase",
    phase: "discuss",
  },
  {
    token: "/sa-plan",
    aliases: ["/plan"],
    label: "Plan",
    description: "Spec, Mermaid flow, and an execute checklist",
    chipLabel: "Plan",
    promptPrefix: "",
    kind: "phase",
    phase: "plan",
  },
  {
    token: "/sa-execute",
    aliases: ["/execute"],
    label: "Execute",
    description: "Implement the approved plan",
    chipLabel: "Execute",
    promptPrefix: "",
    kind: "phase",
    phase: "execute",
  },
  {
    token: "/sa-test",
    aliases: ["/test"],
    label: "Test",
    description: "Quiz the change against discuss and plan",
    chipLabel: "Test",
    promptPrefix: "",
    kind: "phase",
    phase: "test",
  },
  {
    token: "/sa-review",
    aliases: ["/review"],
    label: "Review",
    description: "Findings and required refactors before ship",
    chipLabel: "Review",
    promptPrefix: "",
    kind: "phase",
    phase: "review",
  },
  {
    token: "/pvt-discuss",
    aliases: [],
    label: "PVT Discuss",
    description: "Inventory the test cases against the live schema",
    chipLabel: "PVT Discuss",
    promptPrefix: "",
    kind: "phase",
    phase: "pvt-discuss",
  },
  {
    token: "/pvt-plan",
    aliases: [],
    label: "PVT Plan",
    description: "Group cases into scenarios and lay out the script set",
    chipLabel: "PVT Plan",
    promptPrefix: "",
    kind: "phase",
    phase: "pvt-plan",
  },
  {
    token: "/pvt-execute",
    aliases: [],
    label: "PVT Execute",
    description: "Generate the numbered, owner-tagged SQL scripts",
    chipLabel: "PVT Execute",
    promptPrefix: "",
    kind: "phase",
    phase: "pvt-execute",
  },
];

/** @deprecated Use BUILTIN_SLASH_COMMANDS + skillCommands; kept for callers. */
export const SLASH_COMMANDS = BUILTIN_SLASH_COMMANDS;

export function skillToSlashCommand(skill: {
  name: string;
  description: string;
  aliases?: readonly string[];
  label?: string;
  chipLabel?: string;
}): SlashCommand {
  return {
    token: `/${skill.name}`,
    aliases: [...(skill.aliases ?? [])],
    label: skill.label ?? skill.name,
    description: skill.description,
    chipLabel: skill.chipLabel ?? skill.label ?? skill.name,
    promptPrefix: "",
    kind: "skill",
    skill: skill.name,
  };
}

/** Merge skill slash commands; first entry for a token wins. */
export function mergeSkillSlashCommands(
  base: readonly SlashCommand[],
  extras: readonly SlashCommand[],
): SlashCommand[] {
  const seen = new Set(
    base.filter((command) => command.kind === "skill").map((command) => command.token),
  );
  const merged = [...base];
  for (const command of extras) {
    if (command.kind !== "skill") {
      merged.push(command);
      continue;
    }
    if (seen.has(command.token)) continue;
    seen.add(command.token);
    merged.push(command);
  }
  return merged;
}

const SLASH_TOKEN_AT_END = /(?:^|\s)\/([^\s]*)\s?$/;

export function matchSlashQuery(value: string): string | null {
  const match = value.match(SLASH_TOKEN_AT_END);
  return match ? match[1] : null;
}

export function consumeSlashToken(value: string): string {
  return value.replace(SLASH_TOKEN_AT_END, (token) =>
    token.startsWith(" ") ? " " : "",
  );
}

export function findSlashCommand(
  token: string,
  catalog: readonly SlashCommand[] = BUILTIN_SLASH_COMMANDS,
): SlashCommand | undefined {
  const normalized = token.startsWith("/")
    ? token.toLowerCase()
    : `/${token.toLowerCase()}`;
  return catalog.find(
    (command) =>
      command.token === normalized || command.aliases.includes(normalized),
  );
}

export function isPhaseCommand(command: SlashCommand): boolean {
  return command.kind === "phase";
}

export function isStyleCommand(command: SlashCommand): boolean {
  return command.kind === "style";
}

export function isSkillCommand(command: SlashCommand): boolean {
  return command.kind === "skill";
}

/** The phase to send with the turn, or `undefined` to let the router decide. */
export function selectedPhase(
  commands: readonly SlashCommand[],
): string | undefined {
  return commands.find(isPhaseCommand)?.phase;
}

/** Sticky reply style. Caveman is on unless the chip is gone. */
export function selectedStyle(
  commands: readonly SlashCommand[],
): "caveman" | "off" {
  return commands.find(isStyleCommand)?.style === "caveman" ? "caveman" : "off";
}

export function selectedSkill(
  commands: readonly SlashCommand[],
): string | undefined {
  return commands.find(isSkillCommand)?.skill;
}

export function isMcpCommand(command: SlashCommand): boolean {
  return command.kind === "mcp";
}

/**
 * A phase replaces any phase already picked — a turn runs exactly one
 * specialist, so two phase chips could not both be honoured. Style, skill, and
 * MCP chips likewise replace each other (read vs create Jira). An MCP chip
 * coexists with whichever phase, style, or skill is active.
 */
export function withSlashCommand(
  commands: readonly SlashCommand[],
  next: SlashCommand,
): SlashCommand[] {
  if (commands.some((item) => item.token === next.token)) return [...commands];
  const kept = isPhaseCommand(next)
    ? commands.filter((item) => !isPhaseCommand(item))
    : isStyleCommand(next)
      ? commands.filter((item) => !isStyleCommand(item))
      : isSkillCommand(next)
        ? commands.filter((item) => !isSkillCommand(item))
        : isMcpCommand(next)
          ? commands.filter((item) => !isMcpCommand(item))
          : [...commands];
  return [...kept, next];
}

export function filterSlashCommands(
  query: string,
  activeTokens: readonly string[],
  catalog: readonly SlashCommand[] = BUILTIN_SLASH_COMMANDS,
): SlashCommand[] {
  const q = query.toLowerCase();
  return catalog
    .filter((command) => {
      if (activeTokens.includes(command.token)) return false;
      const haystack = [
        command.token,
        ...command.aliases,
        command.label,
        command.description,
        command.chipLabel,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q) || command.token.slice(1).startsWith(q);
    })
    .slice(0, 11);
}

export function composeSlashMessage(
  text: string,
  commands: readonly SlashCommand[],
): string {
  const trimmed = text.trim();
  if (commands.length === 0) return trimmed;

  let message = trimmed;
  for (const command of commands) {
    /** Phase, style, and skill commands travel as a field and must not touch the text. */
    if (!command.promptPrefix) continue;
    if (message.toLowerCase().includes(command.promptPrefix.toLowerCase())) {
      continue;
    }
    message = message
      ? `${command.promptPrefix} ${message}`
      : command.promptPrefix;
  }
  return message;
}
