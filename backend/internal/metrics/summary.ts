import { PHASE_OWNERS, PHASES, PVT_PHASES } from "../../agents/harness";
import type {
  FeatureGateRow,
  FeatureMode,
  FeatureRollup,
  FeatureRow,
  FeatureSummary,
  FeatureTurnRow,
  PhaseSummary,
} from "./types";
import { DEFAULT_PRODUCT_ID } from "../product/types";

const HOUR_MS = 60 * 60 * 1000;
const PHASE_ORDER: readonly string[] = [...PHASES, ...PVT_PHASES];

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

/** Serialized messages carry `type`; live LangChain instances expose `_getType()`. */
function roleOf(msg: Record<string, unknown>): string {
  if (typeof msg.type === "string") return msg.type;
  const getType = msg._getType ?? msg.getType;
  if (typeof getType === "function") return String(getType.call(msg));
  return "";
}

/**
 * Specialists the router handed this turn to, in call order. Only messages
 * after the last human message count; the state carries the whole thread.
 */
export function phasesRun(values: unknown): string[] {
  const messages = asRecord(values).messages;
  if (!Array.isArray(messages)) return [];
  let start = 0;
  messages.forEach((msg, index) => {
    if (roleOf(asRecord(msg)) === "human") start = index + 1;
  });
  const phases: string[] = [];
  for (const msg of messages.slice(start)) {
    const rec = asRecord(msg);
    const calls = rec.tool_calls ?? rec.toolCalls;
    if (!Array.isArray(calls)) continue;
    for (const call of calls) {
      const tool = asRecord(call);
      if (tool.name !== "task") continue;
      const owner = String(asRecord(tool.args).subagent_type ?? "");
      if (PHASE_OWNERS.has(owner)) phases.push(owner);
    }
  }
  return phases;
}

/** The phase a turn is attributed to: the human's pick, else the last specialist run. */
export function turnPhase(explicit: string | undefined, values: unknown): string | undefined {
  if (explicit) return explicit;
  return phasesRun(values).at(-1);
}

function num(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function sumCost(turns: readonly FeatureTurnRow[]): number | null {
  let total = 0;
  for (const turn of turns) {
    const cost = num(turn.cost_usd);
    if (cost === null) return null;
    total += cost;
  }
  return total;
}

function hours(ms: number): number {
  return Math.round((ms / HOUR_MS) * 100) / 100;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function phaseRank(phase: string): number {
  const at = PHASE_ORDER.indexOf(phase);
  return at === -1 ? PHASE_ORDER.length : at;
}

function summarizePhases(
  turns: readonly FeatureTurnRow[],
  gates: readonly FeatureGateRow[],
): PhaseSummary[] {
  const names = new Set<string>();
  for (const turn of turns) if (turn.phase) names.add(turn.phase);
  for (const gate of gates) names.add(gate.phase);

  return [...names]
    .sort((a, b) => phaseRank(a) - phaseRank(b))
    .map((phase) => {
      const own = turns.filter((turn) => turn.phase === phase);
      const verdicts = gates
        .filter((gate) => gate.phase === phase)
        .sort((a, b) => a.created_at.localeCompare(b.created_at));
      const approved = verdicts.find((gate) => gate.outcome === "approved");
      const reworkCount = verdicts.filter((gate) => gate.outcome === "rework").length;
      const starts = own.map((turn) => turn.started_at).sort();
      const ends = own.map((turn) => turn.finished_at).sort();
      return {
        phase,
        firstStartedAt: starts[0] ?? verdicts[0]?.created_at ?? "",
        lastFinishedAt: ends.at(-1) ?? verdicts.at(-1)?.created_at ?? "",
        turns: own.length,
        executionMs: own.reduce((total, turn) => total + turn.execution_ms, 0),
        waitMs: own.reduce((total, turn) => total + turn.wait_ms, 0),
        costUsd: sumCost(own),
        approvedAt: approved?.created_at ?? null,
        reworkCount,
        firstPassApproved:
          verdicts.length === 0 ? null : verdicts[0].outcome === "approved",
      };
    });
}

export function summarizeFeature(
  feature: FeatureRow,
  turns: readonly FeatureTurnRow[],
  gates: readonly FeatureGateRow[],
): FeatureSummary {
  const baselineHours = num(feature.baseline_hours);
  const actualHours = num(feature.actual_hours);
  const firstActivity = [feature.created_at, ...turns.map((turn) => turn.started_at)].sort()[0];
  const decisions = turns.reduce(
    (total, turn) => ({
      approve: total.approve + turn.approvals,
      edit: total.edit + turn.edits,
      reject: total.reject + turn.rejections,
    }),
    { approve: 0, edit: 0, reject: 0 },
  );
  const decided = decisions.approve + decisions.edit + decisions.reject;

  return {
    id: feature.id,
    featureKey: feature.feature_key,
    title: feature.title,
    productId: feature.product_id ?? DEFAULT_PRODUCT_ID,
    mode: feature.mode,
    status: feature.status,
    createdAt: feature.created_at,
    shippedAt: feature.shipped_at,
    baselineHours,
    actualHours,
    hoursSaved:
      baselineHours !== null && actualHours !== null ? baselineHours - actualHours : null,
    escapedDefects: feature.escaped_defects,
    leadTimeHours: feature.shipped_at
      ? hours(Date.parse(feature.shipped_at) - Date.parse(firstActivity))
      : null,
    agentExecutionHours: hours(turns.reduce((total, turn) => total + turn.execution_ms, 0)),
    humanWaitHours: hours(turns.reduce((total, turn) => total + turn.wait_ms, 0)),
    turns: turns.length,
    failedTurns: turns.filter((turn) => turn.status === "error").length,
    costUsd: sumCost(turns),
    costEstimated: turns.some((turn) => turn.cost_estimated),
    inputTokens: turns.reduce((total, turn) => total + turn.input_tokens, 0),
    outputTokens: turns.reduce((total, turn) => total + turn.output_tokens, 0),
    decisions,
    hitlRejectionRate: decided === 0 ? null : decisions.reject / decided,
    phases: summarizePhases(turns, gates),
  };
}

export function rollup(features: readonly FeatureSummary[]): FeatureRollup {
  const shipped = features.filter((feature) => feature.status === "shipped");
  const modeStats = (mode: FeatureMode) => {
    const own = shipped.filter((feature) => feature.mode === mode);
    const defects = own
      .map((feature) => feature.escapedDefects)
      .filter((value): value is number => value !== null);
    return {
      shipped: own.length,
      medianLeadTimeHours: median(
        own
          .map((feature) => feature.leadTimeHours)
          .filter((value): value is number => value !== null),
      ),
      defectsPerShipped:
        defects.length === 0 ? null : defects.reduce((a, b) => a + b, 0) / defects.length,
    };
  };
  const agent = modeStats("agent");
  const manual = modeStats("manual");
  const plans = features
    .map((feature) => feature.phases.find((phase) => phase.phase === "plan"))
    .filter((phase): phase is PhaseSummary => phase?.firstPassApproved != null);

  return {
    features: features.length,
    shipped: shipped.length,
    byMode: {
      agent: { shipped: agent.shipped, medianLeadTimeHours: agent.medianLeadTimeHours },
      manual: { shipped: manual.shipped, medianLeadTimeHours: manual.medianLeadTimeHours },
    },
    hoursSaved: shipped
      .filter((feature) => feature.mode === "agent")
      .reduce((total, feature) => total + (feature.hoursSaved ?? 0), 0),
    costUsd: features.reduce((total, feature) => total + (feature.costUsd ?? 0), 0),
    firstPassPlanRate:
      plans.length === 0
        ? null
        : plans.filter((phase) => phase.firstPassApproved).length / plans.length,
    escapedDefectsPerShipped: {
      agent: agent.defectsPerShipped,
      manual: manual.defectsPerShipped,
    },
  };
}
