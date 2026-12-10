import { config } from "../../config";
import type { VaultMount } from "../vault/mount";
import type { UsageCollector } from "../gateway/usage";
import type { AgentKind } from "../../agents/route";
import { type ChatStyle } from "../../agents/skill";
import type { ResolvedProduct } from "../product/types";
import type { ConnectionKind } from "../../contract/connection";
import type { Skill } from "../skill/types";

/** How long a paused HITL turn keeps its vault/workspace mounts. */
const CONTEXT_TTL_MS = 30 * 60 * 1000;

export interface ChatRunContext {
  threadId: string;
  userId: string | undefined;
  model: string | undefined;
  phase: string | undefined;
  style: ChatStyle | undefined;
  kind: AgentKind | undefined;
  workspaceRoot: string | undefined;
  workspaceId: string | undefined;
  vaultMount: VaultMount | undefined;
  /**
   * The product this turn runs inside: public metadata and env-var names.
   * Browser connections are deliberately absent; resume must resend them.
   */
  product: ResolvedProduct;
  /** Assigned user skills for load_user_skill / catalog (recomputed on resume). */
  assignedSkills?: readonly Skill[];
  /** Which connector kinds the browser sent. Kinds only, never values. */
  connectionKinds: ConnectionKind[];
  /** Wall clock when the human first sent the message — artifact persist cutoff. */
  startedAt: number;
  /** Time spent actually running the graph, excluding HITL wait. */
  executionMs: number;
  collector: UsageCollector;
  expiresAt: number;
  /** LangSmith root span for this user-visible turn. */
  runId?: string;
  /**
   * True until the first stream/invoke of this turn claims `runId` as the
   * root span. Resume hops must not reuse it.
   */
  claimRoot?: boolean;
  /**
   * Human chose "approve all in this session". Later gated tools on this
   * thread run without another approval prompt.
   */
  approveSession?: boolean;
}

/** How long a thread keeps "approve all in this session". */
const SESSION_APPROVE_TTL_MS = 12 * 60 * 60 * 1000;

const sessionApprovals = new Map<string, { userId: string | undefined; until: number }>();

function sessionKey(userId: string | undefined, threadId: string): string {
  return `${userId ?? ""}:${threadId}`;
}

export function wantsApproveSession(raw: unknown): boolean {
  return raw === true || raw === "true";
}

export function rememberSessionApproval(
  userId: string | undefined,
  threadId: string,
): void {
  if (!threadId) return;
  sessionApprovals.set(sessionKey(userId, threadId), {
    userId,
    until: Date.now() + SESSION_APPROVE_TTL_MS,
  });
}

export function hasSessionApproval(
  userId: string | undefined,
  threadId: string,
): boolean {
  if (!threadId) return false;
  const key = sessionKey(userId, threadId);
  const row = sessionApprovals.get(key);
  if (!row) return false;
  if (row.until <= Date.now() || row.userId !== userId) {
    sessionApprovals.delete(key);
    return false;
  }
  return true;
}

const runs = new Map<string, ChatRunContext>();

function sweep(now: number): void {
  for (const [id, run] of runs) {
    if (run.expiresAt <= now) runs.delete(id);
  }
}

export function putChatRun(run: ChatRunContext): void {
  sweep(Date.now());
  runs.set(run.threadId, run);
}

export function getChatRun(threadId: string): ChatRunContext | undefined {
  sweep(Date.now());
  const run = runs.get(threadId);
  if (!run) return undefined;
  run.expiresAt = Date.now() + CONTEXT_TTL_MS;
  return run;
}

export function dropChatRun(threadId: string): void {
  runs.delete(threadId);
}

export function touchChatRun(threadId: string): void {
  const run = runs.get(threadId);
  if (run) run.expiresAt = Date.now() + CONTEXT_TTL_MS;
}

export function executionTimeoutMs(): number {
  return config.agent.invokeTimeoutMs;
}

export function executionMaxMs(): number {
  return Math.max(config.agent.invokeMaxMs, config.agent.invokeTimeoutMs);
}
