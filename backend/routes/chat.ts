import path from "node:path";
import { HumanMessage, type ContentBlock } from "@langchain/core/messages";
import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import multer from "multer";
import { randomUUID } from "node:crypto";
import { PHASE_OWNERS, selectAgentKind, type AgentKind } from "../agents";
import {
  CHAT_STYLES,
  DEFAULT_CHAT_STYLE,
  parseChatStyle,
  type ChatStyle,
} from "../agents/skill";
import {
  ensureDefaultChatAgent,
  listAssignedSkills,
  resolveAssignedSkill,
} from "../internal/agent/service";
import { listBuiltinSkills } from "../internal/skill/builtin";
import { mergeWithHomeSkills } from "../internal/skill/home";
import {
  skillCatalogNote,
  skillDirective,
} from "../internal/skill/runtime";
import { reportSkillUsage } from "../internal/skill/usage";
import { config } from "../config";
import { chatModels } from "../internal/gateway/models";
import {
  holdGateway,
  parseGatewayHeader,
  releaseGateway,
  scrubGatewayKey,
  GATEWAY_HEADER,
  type GatewayCredential,
} from "../internal/gateway/credential";
import {
  createUsageCollector,
  type UsageCollector,
} from "../internal/gateway/usage";
import { HttpError } from "../internal/httpError";
import { isCsvFile, parkPvtCases } from "../internal/pvtCases";
import {
  artifactMentionTokens,
  resolveMentions as resolveArtifactMentions,
} from "../internal/artifactStore/service";
import {
  extractMentionTokens,
  resolveMentions as resolveVaultMentions,
} from "../internal/vault/service";
import type { ResolvedMention as VaultResolvedMention } from "../internal/vault/types";
import { parkVaultMentions } from "../internal/vault/mount";
import {
  getWorkspace,
  liveWorkspaceRoot,
  resolveMentions as resolveWorkspaceMentions,
  workspaceMentionTokens,
} from "../internal/workspace/service";
import { isBrowserRoot } from "../internal/workspace/source";
import { requireAuth } from "../middleware/requireAuth";
import { rateLimit } from "../middleware/rateLimit";
import {
  finishTurn,
  invokeAgentTurn,
  parseDecisions,
  resumeCommand,
  startExecutionTimer,
  streamAgentTurn,
} from "../internal/chat/execute";
import { openSse, wantsEventStream, writeSse } from "../internal/chat/events";
import {
  overPromptTokenLimit,
  TOKEN_LIMIT_MESSAGE,
} from "../internal/chat/token-budget";
import { isAbortError } from "../internal/chat/stream";
import {
  dropChatRun,
  getChatRun,
  hasSessionApproval,
  putChatRun,
  rememberSessionApproval,
  wantsApproveSession,
  type ChatRunContext,
} from "../internal/chat/run-context";
import { seedCheckpointIfEmpty } from "../internal/chats/seed";
import {
  findAssistantFeedback,
  patchMessageFeedback,
  recordUserTurn,
  threadProductId,
} from "../internal/chats/service";
import type { Connection } from "../contract/connection";
import { harnessProfileFor } from "../internal/chat/execute";
import {
  assertConnectionsAllowed,
  CONNECTIONS_HEADER,
  parseConnections,
} from "../internal/product/connections";
import { resolveProduct } from "../internal/product/service";
import type { ResolvedProduct } from "../internal/product/types";
import {
  asFeedback,
  asUserScore,
  newChatRunId,
  pendingFeedback,
  postFeedbackToken,
  type ChatFeedback,
} from "../internal/chat/feedback";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 20 },
});

/** One shape for both an upload and a file pulled out of the vault. */
interface ChatFile {
  name: string;
  mimetype: string;
  buffer: Buffer;
  vaultFileId?: string;
}

/**
 * Extensions we can put in a prompt as text. `.pdf`, `.docx`, and `.xlsx` are
 * uploadable to the vault but are containers — decoding them as UTF-8 yields
 * mojibake the model would read as data, so they are named and skipped instead.
 */
const TEXT_EXTENSIONS = new Set([
  ".md",
  ".txt",
  ".csv",
  ".json",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".sql",
  ".yaml",
  ".yml",
  ".py",
  ".go",
  ".java",
  ".kt",
  ".rb",
  ".php",
  ".rs",
  ".c",
  ".h",
  ".cpp",
  ".hpp",
  ".cs",
  ".sh",
  ".html",
  ".css",
  ".xml",
  ".toml",
  ".ini",
  ".graphql",
  ".proto",
  ".vue",
  ".svelte",
]);

function toFileBlock(file: ChatFile): ContentBlock {
  if (file.mimetype.startsWith("image/")) {
    return {
      type: "image_url",
      image_url: {
        url: `data:${file.mimetype};base64,${file.buffer.toString("base64")}`,
      },
    } as ContentBlock;
  }

  const ext = path.extname(file.name).toLowerCase();
  if (!TEXT_EXTENSIONS.has(ext)) {
    return {
      type: "text",
      text: `[Attached file: ${file.name} — ${file.mimetype} cannot be read as text. Ask for a CSV, Markdown, or plain-text export.]`,
    } as ContentBlock;
  }

  return {
    type: "text",
    text: `[Attached file: ${file.name}]\n\`\`\`${ext.slice(1)}\n${file.buffer.toString("utf-8")}\n\`\`\``,
  } as ContentBlock;
}

function toContentBlocks(
  message: string,
  files: ChatFile[],
  notes: string[] = [],
): ContentBlock[] {
  const blocks: ContentBlock[] = files.map(toFileBlock);

  for (const note of notes) {
    blocks.push({ type: "text", text: note } as ContentBlock);
  }

  if (message) blocks.push({ type: "text", text: message });
  return blocks;
}

/**
 * `@folder/file.csv` in the message is inert text on its own. Resolve it to
 * bytes so the file reaches the agent the same way an upload does.
 */
function requestedMentions(body: Record<string, unknown>): string[] {
  const raw = body.mentions;
  if (typeof raw === "string") {
    return raw.trim() ? [raw.trim()] : [];
  }
  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === "string");
  }
  return [];
}

async function chatMentions(
  message: string,
  explicit: readonly string[],
  userId: string,
  threadId: string,
  productId: string,
): Promise<{
  files: ChatFile[];
  notes: string[];
  vaultFiles: VaultResolvedMention[];
}> {
  // An explicit `mentions[]` is authoritative — the client knows which
  // suggestion the human picked. Scanning the text is the fallback for
  // clients that only send the message.
  const tokens = [
    ...new Set([...explicit, ...extractMentionTokens(message)]),
  ];
  if (tokens.length === 0) {
    return { files: [], notes: [], vaultFiles: [] };
  }

  const { artifact, other: notArtifact } = artifactMentionTokens(tokens);
  const { workspace, other } = workspaceMentionTokens(notArtifact);
  const vault = await resolveVaultMentions(userId, other);
  const stored = await resolveArtifactMentions(userId, artifact, threadId);
  const projects = await resolveWorkspaceMentions(userId, workspace, productId);

  return {
    files: [
      ...vault.files.map((file) => ({
        name: file.name,
        mimetype: file.mimeType,
        buffer: file.buffer,
        vaultFileId: file.id,
      })),
      ...[...stored.files, ...projects.files].map((file) => ({
        name: file.name,
        mimetype: file.mimeType,
        buffer: file.buffer,
      })),
    ],
    vaultFiles: vault.files,
    notes: [
      ...vault.unresolved.map(
        (item) =>
          `[Vault mention ${item.token} could not be read: ${item.reason}.]`,
      ),
      ...stored.unresolved.map(
        (item) =>
          `[Artifact mention ${item.token} could not be read: ${item.reason}.]`,
      ),
      ...projects.unresolved.map(
        (item) =>
          `[Project mention ${item.token} could not be read: ${item.reason}.]`,
      ),
    ],
  };
}

/**
 * The model the human picked in the GUI, checked against the gateway's own
 * catalogue. Validating here rather than letting it through means an unknown or
 * embedding-only id fails as a 400 up front, instead of as a 404 from the
 * gateway several supersteps into an agent run the caller has already paid for.
 */
async function requestedModel(
  body: Record<string, unknown>,
  cred: GatewayCredential,
): Promise<string> {
  const models = await chatModels(cred);
  const raw = body.model;
  if (typeof raw !== "string" || !raw.trim()) {
    const first = models[0];
    if (!first) throw new HttpError(503, "This provider returned no chat models.");
    return first.id;
  }

  const model = raw.trim();
  if (!models.some((row) => row.id === model)) {
    throw new HttpError(
      400,
      `Unknown model "${model}". Ask GET /v1/gateway/models what this key can reach.`,
    );
  }
  return model;
}

/**
 * A phase pins the specialist for this turn. Without one the router decides,
 * which is right for an open-ended question and wrong when the human has
 * already said "plan this" — it may re-run discuss instead.
 */
function requestedPhase(body: Record<string, unknown>): string | undefined {
  const raw = body.phase;
  if (typeof raw !== "string" || !raw.trim()) return undefined;

  const phase = raw.trim();
  if (!PHASE_OWNERS.has(phase)) {
    throw new HttpError(
      400,
      `Unknown phase "${phase}". Expected one of: ${[...PHASE_OWNERS].join(", ")}.`,
    );
  }
  return phase;
}

/**
 * A style is a conversational voice, not a specialist. Default is ordinary
 * prose (`off`); caveman only when the human sends that style.
 * Unknown values fail here rather than silently no-opping inside the agent.
 */
function requestedStyle(body: Record<string, unknown>): ChatStyle {
  const raw = body.style;
  if (typeof raw !== "string" || !raw.trim()) return DEFAULT_CHAT_STYLE;

  const style = raw.trim().toLowerCase();
  const parsed = parseChatStyle(style);
  if (!parsed) {
    throw new HttpError(
      400,
      `Unknown style "${style}". Expected one of: ${CHAT_STYLES.join(", ")}, normal.`,
    );
  }
  return parsed;
}

/** Slash-selected skill name or id. Empty means catalog-only auto-detect. */
function requestedSkill(body: Record<string, unknown>): string | undefined {
  const raw = body.skill;
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  return raw.trim();
}

function requestedAgentId(body: Record<string, unknown>): string | undefined {
  const raw = body.agentId;
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  return raw.trim();
}

/**
 * Phrased to reinforce the router contract in `agents/prompt.ts` — "task()
 * exactly one specialist" — rather than argue with it, so the only thing left
 * for the router to decide is already decided.
 *
 * The last sentence is doing real work. The router is also told that questions
 * needing no specialist should be answered directly and stopped, and left to
 * itself it sometimes reads a request like this as one of those. An explicit
 * phase has to win over that rule, or the selection silently does nothing.
 */
function phaseDirective(phase: string): string {
  return `[Phase: ${phase}] The human explicitly selected this phase, so the routing decision is already made. task() the \`${phase}\` specialist for this turn and return its artifact. Do not choose a different specialist, and do not answer directly even if you believe you could — an explicit phase overrides the rule about questions that need no specialist.`;
}

function requestedWorkspaceId(body: Record<string, unknown>): string | undefined {
  const raw = body.workspaceId;
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  return raw.trim();
}

function requestedProductId(body: Record<string, unknown>): string | undefined {
  const raw = body.productId;
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  return raw.trim();
}

/**
 * Credentials the browser sent for the active product. Parsed and checked
 * against the outbound rules up front so a blocked host is a 400 before any
 * agent work. The value is never logged and never stored on the run.
 */
async function requestGateway(req: Request): Promise<GatewayCredential> {
  return parseGatewayHeader(req.headers[GATEWAY_HEADER]);
}

async function requestConnections(req: Request): Promise<Connection[]> {
  const conns = parseConnections(req.headers[CONNECTIONS_HEADER]);
  await assertConnectionsAllowed(conns);
  return conns;
}

/**
 * The checkpointer is keyed by thread id only, so continuing a thread under
 * another product would carry its context across. A new thread has no row.
 */
async function assertThreadProduct(
  userId: string,
  threadId: string | undefined,
  product: ResolvedProduct,
): Promise<void> {
  if (!threadId) return;
  const stored = await threadProductId(userId, threadId);
  if (stored !== undefined && stored !== product.id) {
    throw new HttpError(409, "Thread belongs to another product. Start a new chat.");
  }
}

function workspaceDirective(name: string, root: string): string {
  const browser = isBrowserRoot(root);
  const where = browser
    ? `[Workspace: ${name}, a folder on the human's computer opened through their browser] `
    : `[Workspace: ${name} at ${root}] `;
  const noHostPath = browser
    ? `Use /path/from/repo/root. `
    : `Do not pass ${root}/… — use /path/from/repo/root. `;
  const shell = browser
    ? `run_shell is unavailable for browser-attached folders. ` +
      `Only call tools that appear in your tool list — use ls / read_file / glob / grep / workspace_ls / workspace_read / workspace_grep. ` +
      `For build/test commands, read Makefile / package.json / .gitlab-ci.yml and say they were not executed. `
    : `run_shell runs commands in this folder (human approval). `;
  return (
    where +
    `The product repo is mounted as the agent's filesystem. ` +
    `ls, read_file, glob, and grep from / see this folder (e.g. ls /internal/handler/voting or glob with pattern **/*.go). ` +
    noHostPath +
    shell +
    `If a name is wrong, ls the parent; spelling and case may differ (e.g. Redme.md). ` +
    `You can write this repo: edit_file or write_file (human approval). ` +
    `Never claim you have no filesystem or only paste a patch in chat JSON instead of editing. ` +
    `Small attached-folder edits do not wait for discuss/plan — apply them. ` +
    `/artifacts/*.md is still virtual phase scratch (write_file). ` +
    `Mentioned vault files are at /vault/folder/file and can be edited with edit_file / write_file. ` +
    `/resources is skills. workspace_ls / workspace_read / workspace_grep also work with relative paths.`
  );
}

async function attachedWorkspace(
  userId: string,
  workspaceId: string | undefined,
  product: ResolvedProduct,
  streaming: boolean,
): Promise<{ id: string; name: string; path: string } | undefined> {
  if (!workspaceId) return undefined;
  try {
    const ws = await getWorkspace(userId, workspaceId);
    if (ws.productId !== product.id) {
      throw new HttpError(400, "That folder belongs to another product.");
    }
    if (isBrowserRoot(ws.path)) {
      if (!streaming) {
        throw new HttpError(400, "A folder on your computer needs the streaming chat in the browser tab.");
      }
      return { id: ws.id, name: ws.name, path: ws.path };
    }
    return { id: ws.id, name: ws.name, path: liveWorkspaceRoot(ws.path) };
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) {
      throw new HttpError(400, "Unknown project folder.");
    }
    throw err;
  }
}

/** The `usage` block on a response, successful or not. */
async function usagePayload(
  collector: UsageCollector,
  model: string | undefined,
  phase: string | undefined,
  durationMs: number,
  kind?: string,
  product?: string,
  cred?: GatewayCredential,
): Promise<Record<string, unknown>> {
  return {
    model: model ?? config.model.orchestrator,
    phase: phase ?? null,
    agent: kind ?? "deep",
    product: product ?? "default",
    durationMs,
    ...(await collector.totals(cred)),
  };
}

function abortError(clientGone: boolean, signal?: AbortSignal): HttpError {
  if (clientGone) return new HttpError(504, "Chat cancelled.");
  if (signal?.reason === "timeout-max") {
    return new HttpError(
      504,
      `Agent timed out after ${config.agent.invokeMaxMs}ms.`,
    );
  }
  return new HttpError(
    504,
    `Agent stalled for ${config.agent.invokeTimeoutMs}ms with no progress.`,
  );
}

async function runStreamSegment(opts: {
  req: Request;
  res: Response;
  input: unknown;
  run: ChatRunContext;
  connections: readonly Connection[];
  gateway: GatewayCredential;
  streaming: boolean;
  approveSession?: boolean;
}): Promise<void> {
  const abort = new AbortController();
  const watchdog = startExecutionTimer(abort);
  const segmentStarted = Date.now();
  let clientGone = false;
  const onClose = () => {
    if (opts.res.writableEnded) return;
    clientGone = true;
    abort.abort();
  };
  opts.req.on("close", onClose);

  const emit = (event: Parameters<typeof writeSse>[1]) => {
    if (opts.streaming) writeSse(opts.res, event);
  };

  try {
    const result = await streamAgentTurn({
      input: opts.input,
      run: opts.run,
      connections: opts.connections,
      gateway: opts.gateway,
      signal: abort.signal,
      emit,
      onProgress: watchdog.bump,
      approveSession: Boolean(opts.approveSession || opts.run.approveSession),
    });
    opts.run.executionMs += Date.now() - segmentStarted;
    if (result.interrupted) {
      putChatRun(opts.run);
      const usage = await usagePayload(
        opts.run.collector,
        opts.run.model,
        opts.run.phase,
        opts.run.executionMs,
        opts.run.kind,
        opts.run.product.slug,
        opts.gateway,
      );
      emit({ event: "usage", data: usage });
      emit({ event: "done", data: { status: "waiting" } });
      return;
    }
    dropChatRun(opts.run.threadId);
    await finishTurn({ run: opts.run, values: result.values, emit });
    const usage = await usagePayload(
      opts.run.collector,
      opts.run.model,
      opts.run.phase,
      opts.run.executionMs,
      opts.run.kind,
      opts.run.product.slug,
      opts.gateway,
    );
    emit({ event: "usage", data: usage });
    emit({ event: "done", data: { status: "complete" } });
  } catch (err) {
    opts.run.executionMs += Date.now() - segmentStarted;
    if (abort.signal.aborted || isAbortError(err)) {
      throw abortError(clientGone, abort.signal);
    }
    throw err;
  } finally {
    watchdog.stop();
    opts.req.off("close", onClose);
  }
}

async function chatHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  /**
   * Hoisted out of the try so a failure can still report what it spent. The
   * turns worth costing are exactly the ones that time out or hit the step cap.
   */
  const startedAt = Date.now();
  let collector: UsageCollector | undefined;
  let model: string | undefined;
  let phase: string | undefined;
  let style: ChatStyle = DEFAULT_CHAT_STYLE;
  let kind: AgentKind | undefined;
  let product: ResolvedProduct | undefined;
  let executionMs = 0;
  let boundThread = "";
  let gatewayCred: GatewayCredential | undefined;
  const streaming = wantsEventStream(req.headers.accept);

  try {
    const message: string = req.body.message ?? "";
    const uploads: ChatFile[] = ((req.files ?? []) as Express.Multer.File[]).map(
      (file) => ({
        name: file.originalname,
        mimetype: file.mimetype,
        buffer: file.buffer,
      }),
    );

    const body = (req.body ?? {}) as Record<string, unknown>;
    const gateway = await requestGateway(req);
    gatewayCred = gateway;
    model = await requestedModel(body, gateway);
    phase = requestedPhase(body);
    style = requestedStyle(body);
    const connections = await requestConnections(req);
    product = await resolveProduct(req.userId, requestedProductId(body));
    const workspace = await attachedWorkspace(
      req.userId,
      requestedWorkspaceId(body),
      product,
      streaming,
    );

    await assertThreadProduct(req.userId, req.body.threadId, product);
    // A stable threadId keeps the agent's short-term session memory across turns.
    const threadId: string = req.body.threadId || randomUUID();
    boundThread = threadId;
    holdGateway(threadId, gateway);

    const mentioned = await chatMentions(
      message,
      requestedMentions(body),
      req.userId,
      threadId,
      product.id,
    );
    const vaultParked = parkVaultMentions(req.userId, mentioned.vaultFiles);
    const incoming = [...uploads, ...mentioned.files];
    const csvs = incoming.filter(isCsvFile);
    const otherFiles = incoming.filter(
      (file) =>
        !isCsvFile(file) &&
        !(file.vaultFileId && vaultParked.fileIds.has(file.vaultFileId)),
    );
    const parked = await parkPvtCases(csvs);
    const seededFiles = { ...parked.files, ...vaultParked.files };

    let assignedSkills: Awaited<ReturnType<typeof listAssignedSkills>> = [];
    let selectedSkill: Awaited<ReturnType<typeof resolveAssignedSkill>> | undefined;
    const skillRef = requestedSkill(body);
    try {
      const defaultAgent = await ensureDefaultChatAgent(req.userId);
      const agentId = requestedAgentId(body) ?? defaultAgent.id;
      assignedSkills = await listAssignedSkills(req.userId, agentId);
      if (skillRef) {
        selectedSkill = await resolveAssignedSkill(req.userId, agentId, skillRef);
        if (selectedSkill) {
          reportSkillUsage({
            skill: selectedSkill.name,
            trigger: "slash",
            sessionId: threadId,
            gateway,
          });
        }
      }
    } catch (err) {
      // Skills tables may not be migrated yet; only fail hard when the human
      // explicitly asked for a skill.
      if (skillRef) throw err;
      if (!(err instanceof HttpError && err.status === 503)) throw err;
      assignedSkills = mergeWithHomeSkills(req.userId, listBuiltinSkills(req.userId));
    }
    const catalogNote = selectedSkill
      ? undefined
      : skillCatalogNote(assignedSkills);

    kind = selectAgentKind({
      threadId,
      message,
      phase,
      hasPvtCases: csvs.length > 0 || Object.keys(parked.files).length > 0,
      hasWorkspace: Boolean(workspace),
      hasSkill: Boolean(selectedSkill),
    });
    const content = toContentBlocks(message, otherFiles, [
      ...mentioned.notes,
      ...vaultParked.notes,
      ...(kind === "deep" ? parked.notes : []),
      ...(kind === "deep" && workspace
        ? [workspaceDirective(workspace.name, workspace.path)]
        : []),
      ...(kind === "deep" && phase ? [phaseDirective(phase)] : []),
      ...(selectedSkill ? [skillDirective(selectedSkill)] : []),
      ...(catalogNote ? [catalogNote] : []),
    ]);

    if (overPromptTokenLimit(content)) {
      throw new HttpError(400, TOKEN_LIMIT_MESSAGE);
    }

    if (content.length === 0) {
      throw new HttpError(400, "Message or file required.");
    }

    await seedCheckpointIfEmpty({
      userId: req.userId,
      threadId,
      model,
      kind,
      profile: harnessProfileFor(
        { product, workspaceRoot: workspace?.path },
        connections,
      ),
    });
    await recordUserTurn({
      userId: req.userId,
      threadId,
      text: message,
      fileNames: uploads.map((file) => file.name),
      productId: product.id,
    });

    collector = createUsageCollector(model ?? config.model.orchestrator);
    const input = {
      messages: [new HumanMessage({ content })],
      ...(kind === "deep" && Object.keys(seededFiles).length > 0
        ? { files: seededFiles }
        : {}),
    };
    const run: ChatRunContext = {
      threadId,
      userId: req.userId,
      model,
      phase,
      style,
      kind,
      workspaceRoot: workspace?.path,
      workspaceId: workspace?.id,
      vaultMount: vaultParked.mount,
      product,
      assignedSkills,
      connectionKinds: connections.map((conn) => conn.kind),
      startedAt,
      executionMs: 0,
      collector,
      expiresAt: Date.now() + 30 * 60 * 1000,
      runId: newChatRunId(),
      claimRoot: true,
      approveSession:
        wantsApproveSession(body.approveSession) ||
        hasSessionApproval(req.userId, threadId),
    };
    if (run.approveSession) rememberSessionApproval(req.userId, threadId);

    if (!streaming) {
      const abort = new AbortController();
      const watchdog = startExecutionTimer(abort);
      let clientGone = false;
      const onClose = () => {
        if (res.writableEnded) return;
        clientGone = true;
        abort.abort();
      };
      req.on("close", onClose);
      try {
        const result = await invokeAgentTurn({
          input,
          run,
          connections,
          gateway,
          signal: abort.signal,
          onProgress: watchdog.bump,
        });
        executionMs = Date.now() - startedAt;
        res.json({
          ok: true,
          threadId,
          data: result.data,
          artifacts: result.artifacts,
          usage: await usagePayload(collector, model, phase, executionMs, kind, product.slug, gatewayCred),
          ...(result.feedback
            ? {
                feedback: {
                  user_score: result.feedback.urls.user_score,
                  runId: result.feedback.runId,
                },
              }
            : {}),
        });
      } catch (err) {
        if (abort.signal.aborted || isAbortError(err)) {
          throw abortError(clientGone, abort.signal);
        }
        throw err;
      } finally {
        watchdog.stop();
        req.off("close", onClose);
      }
      return;
    }

    openSse(res);
    writeSse(res, { event: "thread", data: { threadId } });
    await runStreamSegment({
      req,
      res,
      input,
      run,
      connections,
      gateway,
      streaming: true,
      approveSession: run.approveSession,
    });
    if (!res.writableEnded) res.end();
  } catch (err) {
    /**
     * A timeout or a step-cap stop has already been paid for, so it carries its
     * usage rather than going to the generic error handler empty. A cancelled
     * request has nowhere to send it — the socket is gone.
     */
    if (err instanceof HttpError && collector) {
      const usage = await usagePayload(
        collector,
        model,
        phase,
        executionMs || Date.now() - startedAt,
        kind,
        product?.slug,
        gatewayCred,
      );
      if (streaming && res.headersSent && !res.writableEnded) {
        writeSse(res, {
          event: "error",
          data: { error: scrubGatewayKey(err.message, gatewayCred) },
        });
        writeSse(res, { event: "usage", data: usage });
        res.end();
        return;
      }
      if (!res.writableEnded) {
        res.status(err.status).json({
          ok: false,
          error: scrubGatewayKey(err.message, gatewayCred),
          usage,
        });
        return;
      }
      return;
    }
    if (streaming && res.headersSent && !res.writableEnded) {
      const message = scrubGatewayKey(
        err instanceof Error ? err.message : "Agent failed.",
        gatewayCred,
      );
      writeSse(res, { event: "error", data: { error: message } });
      res.end();
      return;
    }
    next(err);
  } finally {
    if (boundThread) releaseGateway(boundThread);
  }
}

async function resumeHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const streaming = wantsEventStream(req.headers.accept);
  const body = (req.body ?? {}) as Record<string, unknown>;
  const threadId = typeof body.threadId === "string" ? body.threadId.trim() : "";
  let run: ChatRunContext | undefined;
  let gatewayCred: GatewayCredential | undefined;

  try {
    if (!threadId) throw new HttpError(400, "threadId is required.");
    run = getChatRun(threadId);
    if (!run || run.userId !== req.userId) {
      throw new HttpError(
        404,
        "No paused turn for this thread. Send a new message.",
      );
    }
    const decisions = parseDecisions(body.decisions);
    if (wantsApproveSession(body.approveSession)) {
      run.approveSession = true;
      rememberSessionApproval(req.userId, threadId);
    } else if (hasSessionApproval(run.userId, threadId)) {
      run.approveSession = true;
    }
    const gateway = await requestGateway(req);
    gatewayCred = gateway;
    holdGateway(threadId, gateway);
    const connections = await requestConnections(req);
    const resent = new Set(connections.map((conn) => conn.kind));
    if (run.connectionKinds.some((kind) => !resent.has(kind))) {
      throw new HttpError(409, "Reconnect to resume: this turn needs the product's connections again.");
    }
    if (streaming) {
      openSse(res);
      writeSse(res, { event: "thread", data: { threadId } });
    }
    const abort = new AbortController();
    const watchdog = startExecutionTimer(abort);
    const segmentStarted = Date.now();
    let clientGone = false;
    const onClose = () => {
      if (res.writableEnded) return;
      clientGone = true;
      abort.abort();
    };
    req.on("close", onClose);
    try {
      if (streaming) {
        const result = await streamAgentTurn({
          input: resumeCommand(decisions),
          run,
          connections,
          gateway,
          signal: abort.signal,
          emit: (event) => writeSse(res, event),
          onProgress: watchdog.bump,
          approveSession: run.approveSession,
        });
        run.executionMs += Date.now() - segmentStarted;
        if (result.interrupted) {
          putChatRun(run);
          const usage = await usagePayload(
            run.collector,
            run.model,
            run.phase,
            run.executionMs,
            run.kind,
            run.product.slug,
            gatewayCred,
          );
          writeSse(res, { event: "usage", data: usage });
          writeSse(res, { event: "done", data: { status: "waiting" } });
        } else {
          dropChatRun(threadId);
          await finishTurn({
            run,
            values: result.values,
            emit: (event) => writeSse(res, event),
          });
          const usage = await usagePayload(
            run.collector,
            run.model,
            run.phase,
            run.executionMs,
            run.kind,
            run.product.slug,
            gatewayCred,
          );
          writeSse(res, { event: "usage", data: usage });
          writeSse(res, { event: "done", data: { status: "complete" } });
        }
        if (!res.writableEnded) res.end();
        return;
      }

      const finished = await invokeAgentTurn({
        input: resumeCommand(decisions),
        run,
        connections,
        gateway,
        signal: abort.signal,
        onProgress: watchdog.bump,
      });
      dropChatRun(threadId);
      res.json({
        ok: true,
        threadId,
        data: finished.data,
        artifacts: finished.artifacts,
        usage: await usagePayload(
          run.collector,
          run.model,
          run.phase,
          run.executionMs + (Date.now() - segmentStarted),
          run.kind,
          run.product.slug,
          gatewayCred,
        ),
        ...(finished.feedback
          ? {
              feedback: {
                user_score: finished.feedback.urls.user_score,
                runId: finished.feedback.runId,
              },
            }
          : {}),
      });
    } catch (err) {
      run.executionMs += Date.now() - segmentStarted;
      if (abort.signal.aborted || isAbortError(err)) {
        throw abortError(clientGone, abort.signal);
      }
      throw err;
    } finally {
      watchdog.stop();
      req.off("close", onClose);
    }
  } catch (err) {
    const message = scrubGatewayKey(err instanceof Error ? err.message : "Agent failed.", gatewayCred);
    if (streaming && res.headersSent && !res.writableEnded) {
      writeSse(res, { event: "error", data: { error: message } });
      if (run) {
        writeSse(res, {
          event: "usage",
          data: await usagePayload(
            run.collector,
            run.model,
            run.phase,
            run.executionMs,
            run.kind,
            run.product.slug,
            gatewayCred,
          ),
        });
      }
      res.end();
      return;
    }
    if (err instanceof HttpError && run && !res.writableEnded) {
      res.status(err.status).json({
        ok: false,
        error: scrubGatewayKey(err.message, gatewayCred),
        usage: await usagePayload(
          run.collector,
          run.model,
          run.phase,
          run.executionMs,
          run.kind,
          run.product.slug,
          gatewayCred,
        ),
      });
      return;
    }
    next(err);
  } finally {
    if (threadId) releaseGateway(threadId);
  }
}

async function feedbackHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const threadId =
      typeof body.threadId === "string" ? body.threadId.trim() : "";
    if (!threadId) throw new HttpError(400, "threadId is required.");
    const score = asUserScore(body.score);
    if (score === undefined) {
      throw new HttpError(400, "score must be 1 or -1.");
    }
    const runId = typeof body.runId === "string" ? body.runId.trim() : "";
    const comment =
      typeof body.comment === "string" && body.comment.trim()
        ? body.comment.trim().slice(0, 2000)
        : undefined;

    const stored = await findAssistantFeedback(
      req.userId,
      threadId,
      runId || undefined,
    );
    const pending = pendingFeedback(threadId, req.userId, runId || undefined);
    const feedback: ChatFeedback | undefined =
      asFeedback(stored?.content.feedback) ??
      (pending
        ? { runId: pending.runId, urls: pending.urls }
        : undefined);

    if (!feedback) {
      throw new HttpError(404, "No feedback token for this turn.");
    }
    if (feedback.score !== undefined) {
      throw new HttpError(409, "Feedback already submitted for this turn.");
    }

    await postFeedbackToken(feedback.urls.user_score, score, comment);
    const next = { ...feedback, score, ...(comment ? { comment } : {}) };
    if (stored) {
      await patchMessageFeedback(req.userId, stored.id, threadId, next);
    }
    res.json({ ok: true, score, comment: comment ?? null });
  } catch (err) {
    next(err);
  }
}

const chat = Router();
chat.post("/", requireAuth, rateLimit, upload.array("files"), chatHandler);
chat.post("/resume", requireAuth, rateLimit, resumeHandler);
chat.post("/feedback", requireAuth, rateLimit, feedbackHandler);

export { chat };
