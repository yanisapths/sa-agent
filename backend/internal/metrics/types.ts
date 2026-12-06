export const FEATURE_MODES = ["agent", "manual"] as const;
export type FeatureMode = (typeof FEATURE_MODES)[number];

export const FEATURE_STATUSES = ["active", "shipped", "abandoned"] as const;
export type FeatureStatus = (typeof FEATURE_STATUSES)[number];

export const GATE_OUTCOMES = ["approved", "rework"] as const;
export type GateOutcome = (typeof GATE_OUTCOMES)[number];

export type TurnStatus = "complete" | "error";

export interface FeatureRow {
  id: string;
  user_id: string;
  product_id: string | null;
  feature_key: string;
  title: string | null;
  mode: FeatureMode;
  status: FeatureStatus;
  baseline_hours: number | string | null;
  actual_hours: number | string | null;
  escaped_defects: number | null;
  created_at: string;
  updated_at: string;
  shipped_at: string | null;
}

export interface FeatureTurnRow {
  id: string;
  feature_id: string;
  user_id: string;
  thread_id: string;
  phase: string | null;
  status: TurnStatus;
  started_at: string;
  finished_at: string;
  execution_ms: number;
  wait_ms: number;
  model: string | null;
  calls: number;
  input_tokens: number;
  output_tokens: number;
  /** Supabase returns `numeric` as a string. */
  cost_usd: number | string | null;
  cost_estimated: boolean;
  approvals: number;
  edits: number;
  rejections: number;
  error: string | null;
}

export interface FeatureGateRow {
  id: string;
  feature_id: string;
  user_id: string;
  phase: string;
  outcome: GateOutcome;
  note: string | null;
  created_at: string;
}

export interface DecisionTally {
  approve: number;
  edit: number;
  reject: number;
}

export interface PhaseSummary {
  phase: string;
  firstStartedAt: string;
  lastFinishedAt: string;
  turns: number;
  executionMs: number;
  waitMs: number;
  costUsd: number | null;
  approvedAt: string | null;
  reworkCount: number;
  /** `null` until a human records a gate for this phase. */
  firstPassApproved: boolean | null;
}

export interface FeatureSummary {
  id: string;
  featureKey: string;
  title: string | null;
  productId: string;
  mode: FeatureMode;
  status: FeatureStatus;
  createdAt: string;
  shippedAt: string | null;
  baselineHours: number | null;
  actualHours: number | null;
  /** `baselineHours - actualHours`, when both are known. */
  hoursSaved: number | null;
  escapedDefects: number | null;
  /** Wall clock from the first recorded activity to ship. */
  leadTimeHours: number | null;
  agentExecutionHours: number;
  humanWaitHours: number;
  turns: number;
  failedTurns: number;
  costUsd: number | null;
  costEstimated: boolean;
  inputTokens: number;
  outputTokens: number;
  decisions: DecisionTally;
  /** Rejected HITL actions over all HITL decisions; `null` with none. */
  hitlRejectionRate: number | null;
  phases: PhaseSummary[];
}

export interface FeatureRollup {
  features: number;
  shipped: number;
  byMode: Record<FeatureMode, { shipped: number; medianLeadTimeHours: number | null }>;
  /** Shipped agent features with both hours reported. */
  hoursSaved: number;
  costUsd: number;
  /** Plans approved without rework, over plans that reached a gate. */
  firstPassPlanRate: number | null;
  escapedDefectsPerShipped: Record<FeatureMode, number | null>;
}
