import { SystemMessage } from "@langchain/core/messages";
import { agentFor } from "../../agents";
import { chatAgentFor } from "../../agents/chat-agent";
import type { AgentKind } from "../../agents/route";
import { loadSkillBody, type ChatStyle } from "../../agents/skill";
import { config } from "../../config";
import { HttpError } from "../httpError";
import type { UsageCollector } from "../gateway/usage";
import { withGateway, type GatewayCredential } from "../gateway/credential";
import { withLlmSession } from "../gateway/session";
import { withVaultMount, type VaultMount } from "../vault/mount";
import { withWorkspaceRoot } from "../workspace/runtime";
import {
  closeFolderBridge,
  openFolderBridge,
  withFolderBridge,
  type FolderBridge,
} from "../workspace/bridge";
import { isBrowserRoot } from "../workspace/source";
import type { ChatSseEvent } from "./events";
import { recordAssistantTurn } from "../chats/service";
import { persistTurnArtifacts, responseFromState } from "./finalize";
import { mintFeedbackUrls, type ChatFeedback } from "./feedback";
import {
  autoApproveDecisions,
  costHintFor,
  createStreamMapper,
  interruptFromState,
  isAbortError,
  isGraphRecursion,
  parseStreamChunk,
  resumeCommand,
  scopeOf,
  valuesEvent,
  type HitlDecision,
} from "./stream";
import { executionMaxMs, executionTimeoutMs } from "./run-context";
import { invokePlainTurn, streamPlainTurn } from "./plain";
import type { ChatActionRequest } from "./events";
import type { Connection } from "../../contract/connection";
import type { HarnessProfile } from "../../agents/harness";
import { capabilitiesOf } from "../product/capabilities";
import { withConnections } from "../product/connections";
import { withProduct } from "../product/runtime";
import type { ResolvedProduct } from "../product/types";
import { withAssignedSkills } from "../skill/runtime";
import type { Skill } from "../skill/types";

export interface AgentRunConfig {
  threadId: string;
  userId?: string;
  model?: string;
  phase?: string;
  /** Reply style. Injected on chat/plain turns only — never on harness. */
  style?: ChatStyle;
  /** `plain` = no tools. `chat` = web/Jira. `deep` = harness. */
  kind?: AgentKind;
  workspaceId?: string;
  workspaceRoot?: string;
  vaultMount?: VaultMount;
  /** The active product. Public metadata and env-var names only. */
  product: ResolvedProduct;
  /** User skills assigned to the chat agent for this turn (secret-free prompts). */
  assignedSkills?: readonly Skill[];
  collector: UsageCollector;
  startedAt: number;
  /** LangSmith root span for this user-visible turn. */
  runId?: string;
  claimRoot?: boolean;
  /** Skip later HITL prompts on this thread after the human approved the session. */
  approveSession?: boolean;
}

/**
 * Connections are passed per segment, never stored on the run: a paused HITL
 * run is held for 30 minutes and must not hold the user's credentials.
 */
export function harnessProfileFor(
  run: Pick<AgentRunConfig, "product" | "workspaceRoot">,
  connections: readonly Connection[],
): HarnessProfile {
  return {
    caps: capabilitiesOf(run.product, { attachedRoot: run.workspaceRoot, connections }),
    models: run.product.models,
  };
}

function agentForRun(run: AgentRunConfig, connections: readonly Connection[]) {
  const profile = harnessProfileFor(run, connections);
  return run.kind === "chat"
    ? chatAgentFor(run.model, profile)
    : agentFor(run.model, profile);
}

/**
 * Caveman is a conversational voice. Prepend it on chat turns so the JSON
 * envelope still holds; harness specialists never see it.
 */
function inputWithStyle(input: unknown, run: AgentRunConfig): unknown {
  if (run.style !== "caveman" || run.kind !== "chat") return input;
  if (!input || typeof input !== "object") return input;
  const rec = input as { messages?: unknown[] };
  if (!Array.isArray(rec.messages)) return input;
  return {
    ...rec,
    messages: [new SystemMessage(loadSkillBody("caveman")), ...rec.messages],
  };
}

type CheckpointGraph = {
  getState: (config: {
    configurable: { thread_id: string };
  }) => Promise<{ values?: unknown; tasks?: unknown }>;
};

function checkpointGraph(agent: ReturnType<typeof agentForRun>): CheckpointGraph {
  const rec = agent as { graph?: CheckpointGraph } & CheckpointGraph;
  return rec.graph ?? rec;
}

function progressCallbacks(onProgress?: () => void) {
  if (!onProgress) return [];
  return [
    {
      handleLLMStart: onProgress,
      handleLLMNewToken: onProgress,
      handleLLMEnd: onProgress,
      handleToolStart: onProgress,
      handleToolEnd: onProgress,
    },
  ];
}

function tracingFields(run: AgentRunConfig): Record<string, unknown> {
  if (!run.runId || run.claimRoot === false) return {};
  return {
    runId: run.runId,
    runName: "chat-turn",
    tags: ["gui", run.kind ?? "deep"],
    metadata: {
      thread_id: run.threadId,
      agent_kind: run.kind ?? "deep",
      product: run.product.slug,
    },
  };
}

function invokeConfig(
  run: AgentRunConfig,
  signal: AbortSignal,
  onProgress?: () => void,
): Record<string, unknown> {
  return {
    configurable: {
      thread_id: run.threadId,
      userId: run.userId,
      productId: run.product.id,
      ...(run.workspaceId
        ? { workspaceId: run.workspaceId, workspaceRoot: run.workspaceRoot }
        : {}),
    },
    recursionLimit: recursionLimitFor(run.kind),
    signal,
    callbacks: [run.collector.handler, ...progressCallbacks(onProgress)],
    promptCacheKey: run.threadId,
    ...tracingFields(run),
  };
}

function recursionLimitFor(kind: AgentKind | undefined): number {
  return kind === "chat"
    ? config.agent.chatRecursionLimit
    : config.agent.recursionLimit;
}

function withMounts<T>(
  run: AgentRunConfig,
  connections: readonly Connection[],
  gateway: GatewayCredential | undefined,
  fn: () => Promise<T>,
  bridge?: FolderBridge,
): Promise<T> {
  const runTurn = () =>
    withLlmSession(run.threadId, () =>
      withProduct(run.product, () =>
        withConnections(connections, () =>
          withAssignedSkills(run.assignedSkills, () =>
            withWorkspaceRoot(run.workspaceRoot, () =>
              withFolderBridge(bridge, () => withVaultMount(run.vaultMount, fn)),
            ),
          ),
        ),
      ),
    );
  return gateway ? withGateway(gateway, runTurn) : runTurn();
}

/** A browser folder is only reachable through the tab reading this stream. */
function folderBridgeFor(
  run: AgentRunConfig,
  emit: (event: ChatSseEvent) => void,
  onProgress?: () => void,
): FolderBridge | undefined {
  if (!isBrowserRoot(run.workspaceRoot) || !run.userId) return undefined;
  return openFolderBridge({
    userId: run.userId,
    send: (data) => emit({ event: "workspace_request", data }),
    onActivity: onProgress,
  });
}

function toActionRequests(
  interrupt: NonNullable<ReturnType<typeof interruptFromState>>,
  model?: string,
): ChatActionRequest[] {
  return interrupt.actionRequests.map((action) => ({
    name: action.name,
    args: action.args,
    description: action.description,
    allowedDecisions: action.allowedDecisions,
    costHint: costHintFor(action.name, action.args, model),
    permission: "interrupt" as const,
    scope: scopeOf(action.name, action.args),
  }));
}

export async function streamAgentTurn(opts: {
  input: unknown;
  run: AgentRunConfig;
  connections?: readonly Connection[];
  gateway?: GatewayCredential;
  signal: AbortSignal;
  emit: (event: ChatSseEvent) => void;
  onProgress?: () => void;
  /** When set, later HITL interrupts in this stream are approved automatically. */
  approveSession?: boolean;
}): Promise<{ interrupted: boolean; values: unknown }> {
  if (opts.run.kind === "plain") {
    return opts.gateway ? withGateway(opts.gateway, () => streamPlainTurn(opts)) : streamPlainTurn(opts);
  }
  const connections = opts.connections ?? [];
  const agent = agentForRun(opts.run, connections);
  const mapper = createStreamMapper();
  const cfg = invokeConfig(opts.run, opts.signal, opts.onProgress);
  opts.run.claimRoot = false;
  const bridge = folderBridgeFor(opts.run, opts.emit, opts.onProgress);

  const approveSession = Boolean(opts.approveSession || opts.run.approveSession);

  try {
    await withMounts(
      opts.run,
      connections,
      opts.gateway,
      async () => {
        let nextInput: unknown = inputWithStyle(opts.input, opts.run);
        const hopLimit = approveSession ? 64 : 1;
        for (let hop = 0; hop < hopLimit; hop++) {
          const stream = await agent.stream(nextInput as never, {
            ...cfg,
            streamMode: ["messages", "updates", "values"],
            subgraphs: true,
          });
          for await (const chunk of stream) {
            opts.onProgress?.();
            if (opts.signal.aborted) break;
            mapper.push(parseStreamChunk(chunk), opts.emit, opts.run.model);
          }
          if (opts.signal.aborted || !approveSession) break;
          const paused = await checkpointGraph(agent).getState({
            configurable: { thread_id: opts.run.threadId },
          });
          const pending =
            interruptFromState(paused) ?? interruptFromState(mapper.lastValues);
          if (!pending) break;
          nextInput = resumeCommand(
            autoApproveDecisions(pending.actionRequests.length),
          );
          delete cfg.runId;
          opts.run.claimRoot = false;
        }
      },
      bridge,
    );
  } catch (err) {
    if (opts.signal.aborted || isAbortError(err)) throw err;
    if (isGraphRecursion(err)) {
      throw new HttpError(
        504,
        `Agent stopped after ${recursionLimitFor(opts.run.kind)} steps to prevent a retry loop.`,
      );
    }
    throw err;
  } finally {
    if (bridge) closeFolderBridge(bridge);
  }

  const snapshot = await checkpointGraph(agent).getState({
    configurable: { thread_id: opts.run.threadId },
  });
  const interrupt = interruptFromState(snapshot) ?? interruptFromState(mapper.lastValues);
  if (interrupt) {
    opts.emit({
      event: "interrupt",
      data: { actionRequests: toActionRequests(interrupt, opts.run.model) },
    });
    return { interrupted: true, values: mapper.lastValues ?? snapshot.values };
  }

  const values = mapper.lastValues ?? snapshot.values;
  return { interrupted: false, values };
}

export async function finishTurn(opts: {
  run: AgentRunConfig;
  values: unknown;
  emit?: (event: ChatSseEvent) => void;
}): Promise<{
  data: unknown;
  artifacts: unknown[];
  feedback: ChatFeedback | null;
}> {
  const artifacts = await withProduct(opts.run.product, () =>
    persistTurnArtifacts({
      userId: opts.run.userId,
      threadId: opts.run.threadId,
      phase: opts.run.phase,
      result: opts.values,
      startedAt: opts.run.startedAt,
      vaultMount: opts.run.vaultMount,
    }),
  );
  if (opts.emit) opts.emit(valuesEvent(opts.values, artifacts));
  const data = responseFromState(opts.values);
  const feedback = await mintFeedbackUrls(
    opts.run.runId,
    opts.run.threadId,
    opts.run.userId,
  );
  await recordAssistantTurn({
    userId: opts.run.userId,
    threadId: opts.run.threadId,
    data,
    artifacts,
    feedback: feedback ?? undefined,
  });
  if (opts.emit && feedback) {
    opts.emit({
      event: "feedback",
      data: { user_score: feedback.urls.user_score, runId: feedback.runId },
    });
  }
  return { data, artifacts, feedback };
}

export async function invokeAgentTurn(opts: {
  input: unknown;
  run: AgentRunConfig;
  connections?: readonly Connection[];
  gateway?: GatewayCredential;
  signal: AbortSignal;
  onProgress?: () => void;
}): Promise<{
  data: unknown;
  artifacts: unknown[];
  values: unknown;
  feedback: ChatFeedback | null;
}> {
  if (opts.run.kind === "plain") {
    const result = opts.gateway
      ? await withGateway(opts.gateway, () => invokePlainTurn(opts))
      : await invokePlainTurn(opts);
    const finished = await finishTurn({ run: opts.run, values: result.values });
    return { ...finished, values: result.values };
  }
  const connections = opts.connections ?? [];
  const agent = agentForRun(opts.run, connections);
  const cfg = invokeConfig(opts.run, opts.signal, opts.onProgress);
  opts.run.claimRoot = false;
  let next: unknown = inputWithStyle(opts.input, opts.run);
  let result: unknown;

  try {
    for (let hop = 0; hop < 16; hop++) {
      opts.onProgress?.();
      result = await withMounts(opts.run, connections, opts.gateway, () =>
        agent.invoke(next as never, cfg),
      );
      delete cfg.runId;
      const interrupt =
        interruptFromState(result) ??
        interruptFromState(
          await checkpointGraph(agent).getState({
            configurable: { thread_id: opts.run.threadId },
          }),
        );
      if (!interrupt) break;
      next = resumeCommand(
        autoApproveDecisions(interrupt.actionRequests.length),
      );
    }
  } catch (err) {
    if (opts.signal.aborted || isAbortError(err)) throw err;
    if (isGraphRecursion(err)) {
      throw new HttpError(
        504,
        `Agent stopped after ${recursionLimitFor(opts.run.kind)} steps to prevent a retry loop.`,
      );
    }
    throw err;
  }

  const finished = await finishTurn({ run: opts.run, values: result });
  return { ...finished, values: result };
}

export function parseDecisions(raw: unknown): HitlDecision[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new HttpError(400, "decisions[] is required.");
  }
  return raw.map((item) => {
    const rec =
      item && typeof item === "object"
        ? (item as Record<string, unknown>)
        : {};
    const type = rec.type;
    if (type === "approve") return { type: "approve" };
    if (type === "reject") {
      return {
        type: "reject",
        message:
          typeof rec.message === "string"
            ? rec.message
            : "User rejected this action. Do not retry the same tool call; revise the approach or ask what they want instead.",
      };
    }
    if (type === "edit") {
      const edited = rec.editedAction;
      const action =
        edited && typeof edited === "object"
          ? (edited as Record<string, unknown>)
          : rec;
      const name = String(action.name ?? "");
      const args =
        action.args && typeof action.args === "object"
          ? (action.args as Record<string, unknown>)
          : {};
      if (!name) throw new HttpError(400, "edit decisions need editedAction.name.");
      return { type: "edit", editedAction: { name, args } };
    }
    throw new HttpError(400, `Unknown decision type "${String(type)}".`);
  });
}

export interface ExecutionWatchdog {
  bump: () => void;
  stop: () => void;
}

/**
 * Two clocks: an idle timer that resets whenever the graph emits, and a hard
 * wall clock that does not. A pvt-plan that is still calling tools must not
 * die at three minutes; a specialist that has gone silent still must.
 */
export function startExecutionTimer(abort: AbortController): ExecutionWatchdog {
  const idleMs = executionTimeoutMs();
  const maxMs = executionMaxMs();
  let idleTimer: ReturnType<typeof setTimeout> | undefined;

  const fire = (reason: "timeout-idle" | "timeout-max") => {
    if (!abort.signal.aborted) abort.abort(reason);
  };

  const armIdle = () => {
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => fire("timeout-idle"), idleMs);
  };

  const maxTimer = setTimeout(() => fire("timeout-max"), maxMs);
  armIdle();

  return {
    bump() {
      if (!abort.signal.aborted) armIdle();
    },
    stop() {
      if (idleTimer !== undefined) clearTimeout(idleTimer);
      clearTimeout(maxTimer);
    },
  };
}

export { resumeCommand };
