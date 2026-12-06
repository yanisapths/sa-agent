import { randomUUID } from "node:crypto";
import { getSupabase } from "../../database/supabase";
import { HttpError } from "../httpError";
import type { ChatRunContext } from "../chat/run-context";
import { productColumn, scopeToProduct } from "../product/scope";
import { rollup, summarizeFeature, turnPhase } from "./summary";
import type {
  FeatureGateRow,
  FeatureMode,
  FeatureRollup,
  FeatureRow,
  FeatureStatus,
  FeatureSummary,
  FeatureTurnRow,
  GateOutcome,
  TurnStatus,
} from "./types";

const FEATURES = "features";
const TURNS = "feature_turns";
const GATES = "feature_gates";
const MISSING_TABLE = "PGRST205";

function codeOf(error: unknown): string | undefined {
  return typeof error === "object" && error && "code" in error
    ? (error as { code?: string }).code
    : undefined;
}

function throwIfMissingTable(error: unknown): void {
  if (!error) return;
  if (codeOf(error) === MISSING_TABLE) {
    throw new HttpError(
      503,
      "Metrics tables are missing. Run backend/sql/metrics.sql in the Supabase SQL editor.",
    );
  }
  throw error;
}

async function featureByKey(userId: string, featureKey: string): Promise<FeatureRow | null> {
  const { data, error } = await getSupabase()
    .from(FEATURES)
    .select("*")
    .eq("user_id", userId)
    .eq("feature_key", featureKey)
    .maybeSingle();
  throwIfMissingTable(error);
  return (data as FeatureRow | null) ?? null;
}

async function featureForThread(userId: string, threadId: string): Promise<string | null> {
  const { data, error } = await getSupabase()
    .from(TURNS)
    .select("feature_id")
    .eq("user_id", userId)
    .eq("thread_id", threadId)
    .order("finished_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  throwIfMissingTable(error);
  return (data as { feature_id: string } | null)?.feature_id ?? null;
}

async function ensureFeature(
  userId: string,
  input: { featureKey: string; title?: string | null; productId?: string; mode?: FeatureMode },
): Promise<FeatureRow> {
  const existing = await featureByKey(userId, input.featureKey);
  if (existing) return existing;
  const now = new Date().toISOString();
  const row = {
    id: randomUUID(),
    user_id: userId,
    ...productColumn(input.productId),
    feature_key: input.featureKey,
    title: input.title ?? null,
    mode: input.mode ?? "agent",
    created_at: now,
    updated_at: now,
  };
  const { error } = await getSupabase()
    .from(FEATURES)
    .upsert(row, { onConflict: "user_id,feature_key", ignoreDuplicates: true });
  throwIfMissingTable(error);
  const created = await featureByKey(userId, input.featureKey);
  if (!created) throw new Error(`Feature ${input.featureKey} was not stored.`);
  return created;
}

let warnedMissing = false;

/**
 * One row per finished turn. Turns that ran no specialist are chat, not
 * feature work, and are skipped unless the thread already belongs to a
 * feature. Never throws: metrics must not fail a turn the human paid for.
 */
export async function recordFeatureTurn(opts: {
  run: ChatRunContext;
  values?: unknown;
  status: TurnStatus;
  error?: string;
}): Promise<void> {
  const { run } = opts;
  if (!run.userId) return;
  try {
    const phase = turnPhase(run.phase, opts.values);
    let featureId: string | null = null;
    if (run.metrics.featureKey) {
      featureId = (
        await ensureFeature(run.userId, {
          featureKey: run.metrics.featureKey,
          title: run.metrics.title,
          productId: run.product.id,
        })
      ).id;
    } else {
      featureId = await featureForThread(run.userId, run.threadId);
    }
    if (!featureId) {
      if (!phase) return;
      featureId = (
        await ensureFeature(run.userId, {
          featureKey: run.threadId,
          title: run.metrics.title,
          productId: run.product.id,
        })
      ).id;
    }

    const usage = await run.collector.totals();
    const finished = Date.now();
    const row: FeatureTurnRow = {
      id: randomUUID(),
      feature_id: featureId,
      user_id: run.userId,
      thread_id: run.threadId,
      phase: phase ?? null,
      status: opts.status,
      started_at: new Date(run.startedAt).toISOString(),
      finished_at: new Date(finished).toISOString(),
      execution_ms: Math.round(run.executionMs),
      wait_ms: Math.max(0, Math.round(finished - run.startedAt - run.executionMs)),
      model: run.model ?? null,
      calls: usage.calls,
      input_tokens: usage.inputTokens,
      output_tokens: usage.outputTokens,
      cost_usd: usage.costUsd,
      cost_estimated: usage.costEstimated,
      approvals: run.metrics.decisions.approve,
      edits: run.metrics.decisions.edit,
      rejections: run.metrics.decisions.reject,
      error: opts.error?.slice(0, 500) ?? null,
    };
    const { error } = await getSupabase().from(TURNS).insert(row);
    throwIfMissingTable(error);
    await getSupabase()
      .from(FEATURES)
      .update({ updated_at: row.finished_at })
      .eq("id", featureId);
  } catch (err) {
    if (err instanceof HttpError && err.status === 503) {
      if (!warnedMissing) console.warn(err.message);
      warnedMissing = true;
      return;
    }
    console.error("Failed to record feature metrics:", err);
  }
}

async function loadSummaries(
  userId: string,
  features: readonly FeatureRow[],
): Promise<FeatureSummary[]> {
  if (features.length === 0) return [];
  const ids = features.map((feature) => feature.id);
  const [turns, gates] = await Promise.all([
    getSupabase().from(TURNS).select("*").eq("user_id", userId).in("feature_id", ids),
    getSupabase().from(GATES).select("*").eq("user_id", userId).in("feature_id", ids),
  ]);
  throwIfMissingTable(turns.error);
  throwIfMissingTable(gates.error);
  const turnRows = (turns.data ?? []) as FeatureTurnRow[];
  const gateRows = (gates.data ?? []) as FeatureGateRow[];
  return features.map((feature) =>
    summarizeFeature(
      feature,
      turnRows.filter((turn) => turn.feature_id === feature.id),
      gateRows.filter((gate) => gate.feature_id === feature.id),
    ),
  );
}

export async function listFeatures(
  userId: string,
  productId?: string,
): Promise<{ features: FeatureSummary[]; totals: FeatureRollup }> {
  const query = getSupabase()
    .from(FEATURES)
    .select("*")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(500);
  const { data, error } = await scopeToProduct(query, productId);
  throwIfMissingTable(error);
  const features = await loadSummaries(userId, (data ?? []) as FeatureRow[]);
  return { features, totals: rollup(features) };
}

async function featureRow(userId: string, id: string): Promise<FeatureRow> {
  const { data, error } = await getSupabase()
    .from(FEATURES)
    .select("*")
    .eq("user_id", userId)
    .eq("id", id)
    .maybeSingle();
  throwIfMissingTable(error);
  if (!data) throw new HttpError(404, "Feature not found.");
  return data as FeatureRow;
}

export async function getFeature(userId: string, id: string): Promise<FeatureSummary> {
  const [summary] = await loadSummaries(userId, [await featureRow(userId, id)]);
  return summary;
}

export interface FeatureInput {
  title?: string | null;
  mode?: FeatureMode;
  status?: FeatureStatus;
  baselineHours?: number | null;
  actualHours?: number | null;
  escapedDefects?: number | null;
  shippedAt?: string | null;
}

function patchColumns(input: FeatureInput, current?: FeatureRow): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if (input.title !== undefined) patch.title = input.title;
  if (input.mode !== undefined) patch.mode = input.mode;
  if (input.baselineHours !== undefined) patch.baseline_hours = input.baselineHours;
  if (input.actualHours !== undefined) patch.actual_hours = input.actualHours;
  if (input.escapedDefects !== undefined) patch.escaped_defects = input.escapedDefects;
  if (input.shippedAt !== undefined) patch.shipped_at = input.shippedAt;
  if (input.status !== undefined) {
    patch.status = input.status;
    if (input.status === "shipped" && input.shippedAt === undefined && !current?.shipped_at) {
      patch.shipped_at = new Date().toISOString();
    }
    if (input.status !== "shipped" && input.shippedAt === undefined) patch.shipped_at = null;
  }
  return patch;
}

/** Registers a feature before work starts, so its baseline exists up front. */
export async function createFeature(
  userId: string,
  input: FeatureInput & { featureKey: string; productId?: string },
): Promise<FeatureSummary> {
  const row = await ensureFeature(userId, {
    featureKey: input.featureKey,
    title: input.title,
    productId: input.productId,
    mode: input.mode,
  });
  return updateFeature(userId, row.id, input);
}

export async function updateFeature(
  userId: string,
  id: string,
  input: FeatureInput,
): Promise<FeatureSummary> {
  const current = await featureRow(userId, id);
  const patch = patchColumns(input, current);
  if (Object.keys(patch).length > 0) {
    const { error } = await getSupabase()
      .from(FEATURES)
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("user_id", userId)
      .eq("id", id);
    throwIfMissingTable(error);
  }
  return getFeature(userId, id);
}

export async function recordGate(
  userId: string,
  id: string,
  input: { phase: string; outcome: GateOutcome; note?: string },
): Promise<FeatureSummary> {
  await featureRow(userId, id);
  const row: FeatureGateRow = {
    id: randomUUID(),
    feature_id: id,
    user_id: userId,
    phase: input.phase,
    outcome: input.outcome,
    note: input.note ?? null,
    created_at: new Date().toISOString(),
  };
  const { error } = await getSupabase().from(GATES).insert(row);
  throwIfMissingTable(error);
  return getFeature(userId, id);
}
