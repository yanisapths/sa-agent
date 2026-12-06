import { PHASE_OWNERS } from "../../agents";
import { HttpError } from "../../internal/httpError";
import type { FeatureInput } from "../../internal/metrics/service";
import {
  FEATURE_MODES,
  FEATURE_STATUSES,
  GATE_OUTCOMES,
  type FeatureMode,
  type FeatureStatus,
  type GateOutcome,
} from "../../internal/metrics/types";

function oneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
): T | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "string" && (allowed as readonly string[]).includes(value)) {
    return value as T;
  }
  throw new HttpError(400, `${field} must be one of: ${allowed.join(", ")}.`);
}

function hoursOrNull(value: unknown, field: string): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  throw new HttpError(400, `${field} must be a non-negative number or null.`);
}

function countOrNull(value: unknown, field: string): number | null | undefined {
  const parsed = hoursOrNull(value, field);
  if (parsed == null) return parsed;
  if (!Number.isInteger(parsed)) throw new HttpError(400, `${field} must be a whole number.`);
  return parsed;
}

function textOrNull(value: unknown, field: string, max: number): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") throw new HttpError(400, `${field} must be a string.`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new HttpError(400, `${field} must be ${max} characters or fewer.`);
  return trimmed || null;
}

function isoOrNull(value: unknown, field: string): string | null | undefined {
  if (value === undefined || value === null) return value;
  if (typeof value === "string" && Number.isFinite(Date.parse(value))) {
    return new Date(value).toISOString();
  }
  throw new HttpError(400, `${field} must be an ISO timestamp or null.`);
}

export function parseFeatureInput(body: Record<string, unknown>): FeatureInput {
  return {
    title: textOrNull(body.title, "title", 200),
    mode: oneOf<FeatureMode>(body.mode, FEATURE_MODES, "mode"),
    status: oneOf<FeatureStatus>(body.status, FEATURE_STATUSES, "status"),
    baselineHours: hoursOrNull(body.baselineHours, "baselineHours"),
    actualHours: hoursOrNull(body.actualHours, "actualHours"),
    escapedDefects: countOrNull(body.escapedDefects, "escapedDefects"),
    shippedAt: isoOrNull(body.shippedAt, "shippedAt"),
  };
}

export function parseFeatureKey(body: Record<string, unknown>): string {
  const key = textOrNull(body.featureKey, "featureKey", 128);
  if (!key) throw new HttpError(400, "featureKey is required.");
  return key;
}

export function parseGate(body: Record<string, unknown>): {
  phase: string;
  outcome: GateOutcome;
  note?: string;
} {
  const phase = typeof body.phase === "string" ? body.phase.trim() : "";
  if (!PHASE_OWNERS.has(phase)) {
    throw new HttpError(400, `phase must be one of: ${[...PHASE_OWNERS].join(", ")}.`);
  }
  const outcome = oneOf<GateOutcome>(body.outcome, GATE_OUTCOMES, "outcome");
  if (!outcome) throw new HttpError(400, "outcome is required.");
  return { phase, outcome, note: textOrNull(body.note, "note", 2000) ?? undefined };
}
