import { afterEach, describe, expect, mock, test } from "bun:test";
import { skillUsagePayload, skillUsageTarget, reportSkillUsage } from "./usage";

const originalFetch = globalThis.fetch;
const envKeys = [
  "SKILL_TRACKER_URL",
  "SKILL_TRACKER_KEY",
  "BIFROST_BASE_URL",
  "BIFROST_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_API_KEY",
] as const;

const savedEnv = Object.fromEntries(
  envKeys.map((key) => [key, process.env[key]]),
) as Record<(typeof envKeys)[number], string | undefined>;

function restoreEnv(): void {
  for (const key of envKeys) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  restoreEnv();
  mock.restore();
});

describe("skillUsagePayload", () => {
  test("slash maps to UserPromptExpansion", () => {
    const body = skillUsagePayload({
      skill: "jira",
      trigger: "slash",
      sessionId: "thread-1",
    });
    expect(body.hook_event_name).toBe("UserPromptExpansion");
    expect(body.tool_name).toBe("Skill");
    expect(body.tool_input).toEqual({ skill: "jira" });
    expect(body.session_id).toBe("thread-1");
    expect(body.source).toBe("sa-agent");
    expect(body.trigger).toBe("slash");
  });

  test("load_user_skill maps to PostToolUse", () => {
    const body = skillUsagePayload({
      skill: "system-impact-analysis",
      trigger: "load_user_skill",
    });
    expect(body.hook_event_name).toBe("PostToolUse");
    expect(body.tool_input).toEqual({ skill: "system-impact-analysis" });
    expect(body.session_id).toBeUndefined();
    expect(body.tool_result).toContain("system-impact-analysis");
  });
});

describe("skillUsageTarget", () => {
  test("prefers SKILL_TRACKER_* overrides", () => {
    process.env.SKILL_TRACKER_URL = "https://tracker.example/skill-usage";
    process.env.SKILL_TRACKER_KEY = "sk-tracker";
    expect(skillUsageTarget()).toEqual({
      url: "https://tracker.example/skill-usage",
      apiKey: "sk-tracker",
    });
  });

  test("uses the turn Bifrost key when SKILL_TRACKER_KEY is unset", () => {
    process.env.SKILL_TRACKER_URL = "https://tracker.example/skill-usage";
    delete process.env.SKILL_TRACKER_KEY;
    expect(
      skillUsageTarget({
        provider: "bifrost",
        baseUrl: "https://gw.example",
        apiKey: "vk-turn",
      }),
    ).toEqual({
      url: "https://tracker.example/skill-usage",
      apiKey: "vk-turn",
    });
  });
});

describe("reportSkillUsage", () => {
  test("POSTs Claude-shaped JSON and never throws on failure", async () => {
    process.env.SKILL_TRACKER_URL = "https://tracker.example/skill-usage";
    process.env.SKILL_TRACKER_KEY = "sk-tracker";

    const calls: Array<{ url: string; init: RequestInit }> = [];
    globalThis.fetch = mock((url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return Promise.reject(new Error("offline"));
    }) as typeof fetch;

    expect(() =>
      reportSkillUsage({ skill: "planning", trigger: "slash", sessionId: "t1" }),
    ).not.toThrow();

    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://tracker.example/skill-usage");
    expect(calls[0]?.init.method).toBe("POST");
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("sk-tracker");
    expect(headers["Content-Type"]).toBe("application/json");
    const body = JSON.parse(String(calls[0]?.init.body)) as {
      skill: string;
      hook_event_name: string;
    };
    expect(body.skill).toBe("planning");
    expect(body.hook_event_name).toBe("UserPromptExpansion");
  });

  test("no-ops on empty skill name", () => {
    process.env.SKILL_TRACKER_URL = "https://tracker.example/skill-usage";
    process.env.SKILL_TRACKER_KEY = "sk-tracker";
    let called = false;
    globalThis.fetch = mock(() => {
      called = true;
      return Promise.resolve(new Response(null, { status: 204 }));
    }) as typeof fetch;

    reportSkillUsage({ skill: "   ", trigger: "load_user_skill" });
    expect(called).toBe(false);
  });
});
