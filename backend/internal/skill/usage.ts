import { config } from "../../config";
import {
  currentGateway,
  type GatewayCredential,
} from "../gateway/credential";

export type SkillUsageTrigger = "slash" | "load_user_skill";

export type SkillUsageEvent = {
  skill: string;
  trigger: SkillUsageTrigger;
  /** Chat thread id when known — maps to Claude Code's session_id. */
  sessionId?: string;
  /** Prefer this over ALS/env when the route already has the turn's key. */
  gateway?: GatewayCredential;
};

type TrackerTarget = {
  url: string;
  apiKey: string;
};

const TIMEOUT_MS = 3_000;

function bifrostOrigin(gateway: GatewayCredential | undefined): string {
  if (gateway?.provider === "bifrost" && gateway.baseUrl) {
    return gateway.baseUrl.replace(/\/+$/, "");
  }
  return "";
}

/**
 * Resolve where to POST skill usage. Mirrors Claude Code's hook:
 * `SKILL_TRACKER_KEY` (or Bifrost / per-turn gateway key) → `$BASE/skill-usage`.
 */
export function skillUsageTarget(
  gateway: GatewayCredential | undefined = currentGateway(),
): TrackerTarget | undefined {
  const origin =
    (process.env.SKILL_TRACKER_URL || "").trim() ||
    (config.bifrost.baseUrl
      ? `${config.bifrost.baseUrl}/skill-usage`
      : bifrostOrigin(gateway)
        ? `${bifrostOrigin(gateway)}/skill-usage`
        : "");
  if (!origin) return undefined;

  const apiKey =
    (process.env.SKILL_TRACKER_KEY || "").trim() ||
    (gateway?.provider === "bifrost" ? gateway.apiKey.trim() : "") ||
    config.bifrost.apiKey.trim() ||
    (process.env.ANTHROPIC_AUTH_TOKEN || "").trim() ||
    (process.env.ANTHROPIC_API_KEY || "").trim();
  if (!apiKey) return undefined;

  return { url: origin, apiKey };
}

/** Claude Code PostToolUse / UserPromptExpansion-shaped body Bifrost already accepts. */
export function skillUsagePayload(event: SkillUsageEvent): Record<string, unknown> {
  const skill = event.skill.trim();
  const sessionId = event.sessionId?.trim() || undefined;
  const base = {
    skill,
    tool_name: "Skill",
    tool_input: { skill },
    cwd: process.cwd(),
    source: "sa-agent",
    trigger: event.trigger,
    ...(sessionId ? { session_id: sessionId } : {}),
  };

  if (event.trigger === "slash") {
    return {
      ...base,
      hook_event_name: "UserPromptExpansion",
    };
  }

  return {
    ...base,
    hook_event_name: "PostToolUse",
    tool_result: `Loaded skill ${skill}`,
  };
}

/**
 * Fire-and-forget POST to Bifrost `/skill-usage`. Never throws; never blocks
 * the chat path longer than scheduling the request.
 */
export function reportSkillUsage(event: SkillUsageEvent): void {
  const skill = event.skill.trim();
  if (!skill) return;

  const target = skillUsageTarget(event.gateway ?? currentGateway());
  if (!target) return;

  const body = JSON.stringify(skillUsagePayload(event));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  void fetch(target.url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": target.apiKey,
      "User-Agent": config.bifrost.userAgent,
    },
    body,
    signal: controller.signal,
  })
    .catch(() => {
      /* same as Claude Code's `|| true` — tracking must not affect the turn */
    })
    .finally(() => clearTimeout(timer));
}
