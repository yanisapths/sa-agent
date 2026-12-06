import { describe, expect, test } from "bun:test";
import { AIMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import { phasesRun, rollup, summarizeFeature, turnPhase } from "./summary";
import type { FeatureGateRow, FeatureRow, FeatureTurnRow } from "./types";

function feature(over: Partial<FeatureRow> = {}): FeatureRow {
  return {
    id: "f1",
    user_id: "u1",
    product_id: null,
    feature_key: "PROJ-1",
    title: "Vote export",
    mode: "agent",
    status: "active",
    baseline_hours: null,
    actual_hours: null,
    escaped_defects: null,
    created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-01T00:00:00.000Z",
    shipped_at: null,
    ...over,
  };
}

function turn(over: Partial<FeatureTurnRow> = {}): FeatureTurnRow {
  return {
    id: crypto.randomUUID(),
    feature_id: "f1",
    user_id: "u1",
    thread_id: "t1",
    phase: "plan",
    status: "complete",
    started_at: "2026-12-01T01:00:00.000Z",
    finished_at: "2026-12-01T01:10:00.000Z",
    execution_ms: 300_000,
    wait_ms: 300_000,
    model: null,
    calls: 3,
    input_tokens: 1000,
    output_tokens: 200,
    cost_usd: "0.25",
    cost_estimated: false,
    approvals: 1,
    edits: 0,
    rejections: 0,
    error: null,
    ...over,
  };
}

function gate(over: Partial<FeatureGateRow> = {}): FeatureGateRow {
  return {
    id: crypto.randomUUID(),
    feature_id: "f1",
    user_id: "u1",
    phase: "plan",
    outcome: "approved",
    note: null,
    created_at: "2026-12-01T02:00:00.000Z",
    ...over,
  };
}

function taskCall(subagent: string) {
  return { id: `call-${subagent}`, name: "task", args: { subagent_type: subagent } };
}

describe("phasesRun", () => {
  test("reads task calls after the last human message only", () => {
    const values = {
      messages: [
        new HumanMessage("discuss PROJ-1"),
        new AIMessage({ content: "", tool_calls: [taskCall("discuss")] }),
        new ToolMessage({ content: "done", tool_call_id: "call-discuss" }),
        new HumanMessage("now plan it"),
        new AIMessage({ content: "", tool_calls: [taskCall("plan")] }),
      ],
    };
    expect(phasesRun(values)).toEqual(["plan"]);
  });

  test("works on serialized messages and ignores unknown specialists", () => {
    const values = {
      messages: [
        { type: "human", content: "go" },
        { type: "ai", content: "", tool_calls: [taskCall("general-purpose"), taskCall("test")] },
      ],
    };
    expect(phasesRun(values)).toEqual(["test"]);
  });

  test("an explicit phase wins over what the router ran", () => {
    const values = { messages: [{ type: "ai", tool_calls: [taskCall("discuss")] }] };
    expect(turnPhase("plan", values)).toBe("plan");
    expect(turnPhase(undefined, values)).toBe("discuss");
    expect(turnPhase(undefined, {})).toBeUndefined();
  });
});

describe("summarizeFeature", () => {
  test("phase timestamps, gates, and first-pass approval", () => {
    const summary = summarizeFeature(
      feature(),
      [
        turn({ phase: "discuss", started_at: "2026-12-01T00:30:00.000Z", finished_at: "2026-12-01T00:40:00.000Z" }),
        turn({ phase: "plan" }),
        turn({ phase: "plan", started_at: "2026-12-01T03:00:00.000Z", finished_at: "2026-12-01T03:05:00.000Z", rejections: 1 }),
      ],
      [
        gate({ phase: "discuss", outcome: "approved", created_at: "2026-12-01T00:45:00.000Z" }),
        gate({ phase: "plan", outcome: "rework", created_at: "2026-12-01T02:00:00.000Z" }),
        gate({ phase: "plan", outcome: "approved", created_at: "2026-12-01T03:10:00.000Z" }),
      ],
    );

    expect(summary.phases.map((phase) => phase.phase)).toEqual(["discuss", "plan"]);
    const plan = summary.phases[1];
    expect(plan.firstStartedAt).toBe("2026-12-01T01:00:00.000Z");
    expect(plan.lastFinishedAt).toBe("2026-12-01T03:05:00.000Z");
    expect(plan.turns).toBe(2);
    expect(plan.reworkCount).toBe(1);
    expect(plan.approvedAt).toBe("2026-12-01T03:10:00.000Z");
    expect(plan.firstPassApproved).toBe(false);
    expect(summary.phases[0].firstPassApproved).toBe(true);
    expect(summary.costUsd).toBeCloseTo(0.75);
    expect(summary.decisions).toEqual({ approve: 3, edit: 0, reject: 1 });
    expect(summary.hitlRejectionRate).toBeCloseTo(0.25);
    expect(summary.agentExecutionHours).toBe(0.25);
    expect(summary.leadTimeHours).toBeNull();
  });

  test("lead time and hours saved once shipped", () => {
    const summary = summarizeFeature(
      feature({
        status: "shipped",
        shipped_at: "2026-12-03T00:00:00.000Z",
        baseline_hours: "40",
        actual_hours: 16,
      }),
      [],
      [],
    );
    expect(summary.leadTimeHours).toBe(48);
    expect(summary.hoursSaved).toBe(24);
    expect(summary.hitlRejectionRate).toBeNull();
    expect(summary.phases).toEqual([]);
  });

  test("an unpriced turn makes the total unknown rather than low", () => {
    const summary = summarizeFeature(feature(), [turn(), turn({ cost_usd: null })], []);
    expect(summary.costUsd).toBeNull();
  });
});

describe("rollup", () => {
  test("compares agent against the manual control group", () => {
    const shipped = (id: string, mode: "agent" | "manual", days: number, defects: number) =>
      summarizeFeature(
        feature({
          id,
          mode,
          status: "shipped",
          shipped_at: new Date(Date.parse("2026-12-01T00:00:00.000Z") + days * 86_400_000).toISOString(),
          baseline_hours: 40,
          actual_hours: mode === "agent" ? 20 : 40,
          escaped_defects: defects,
        }),
        [],
        mode === "agent" ? [gate({ feature_id: id })] : [],
      );

    const totals = rollup([
      shipped("a1", "agent", 2, 0),
      shipped("a2", "agent", 4, 1),
      shipped("m1", "manual", 10, 2),
      summarizeFeature(feature({ id: "x" }), [], [gate({ feature_id: "x", outcome: "rework" })]),
    ]);

    expect(totals.features).toBe(4);
    expect(totals.shipped).toBe(3);
    expect(totals.byMode.agent).toEqual({ shipped: 2, medianLeadTimeHours: 72 });
    expect(totals.byMode.manual).toEqual({ shipped: 1, medianLeadTimeHours: 240 });
    expect(totals.hoursSaved).toBe(40);
    expect(totals.firstPassPlanRate).toBeCloseTo(2 / 3);
    expect(totals.escapedDefectsPerShipped).toEqual({ agent: 0.5, manual: 2 });
  });
});
