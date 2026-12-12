import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { UIMessage, UIPart } from "@/components/chat-message";
import { Attachment } from "@/components/chat-input";
import { useChatSession } from "@/features/chat-session/ChatSessionProvider";
import { useChatHistory } from "@/features/chats/ChatHistoryProvider";
import { titleFromText } from "@/features/chats/types";
import { canSendConnections, encodeConnectionsHeader } from "@/features/connections/store";
import { canSendGateway, encodeGatewayHeader, loadGateway } from "@/features/gateway/credential-store";
import { markFirstMessage } from "@/features/onboarding/progress";
import { useProduct } from "@/features/product/ProductProvider";
import {
  answerFolderRequest,
  ensureFolderAccess,
  loadFolderHandle,
  pickBrowserFolder,
  saveFolderHandle,
  type FolderHandle,
  type FolderRequest,
} from "@/features/workspace/browser-folder";
import { type ChatUsage } from "@/features/gateway/types";
import { type ChatArtifact as StoredArtifact } from "@/features/artifacts/types";
import { AGENT_API, authHeaders, authorizedFetch, userFacingApiError } from "@/lib/api";
import { type ChatResponse } from "@/lib/chat-response";
import { CONNECTIONS_HEADER, type Connection } from "@/lib/connection";
import {
  asFeedbackEvent,
  asUsage,
  isBusyStatus,
  mergeStep,
  readSse,
  type ChatLiveStatus,
  type HitlDecision,
  type HitlDecideOptions,
  type InterruptPayload,
  type ThoughtStep,
  type UserScore,
  type ValuesPayload,
} from "@/lib/chat-stream";

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function phaseFromTurn(
  usage: ChatUsage | undefined,
  artifacts: { phase?: string | null }[],
  requested?: string,
): string | null {
  if (usage?.phase) return usage.phase;
  if (requested) return requested;
  const fromFile = artifacts.find((file) => file.phase)?.phase;
  return fromFile ?? null;
}

function responseToPart(payload: unknown): UIPart {
  const rec =
    payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : {};
  let text =
    typeof rec.content === "string"
      ? rec.content
      : typeof rec.text === "string"
        ? rec.text
        : typeof payload === "string"
          ? payload
          : "";
  text = text.replace(/^ai:\s*/i, "").trim();
  if (!text && Object.keys(rec).length > 0) {
    text = JSON.stringify(payload, null, 2);
  }
  return { type: "text", text };
}

const APPROVE_SESSION_PREFIX = "sa.approveSession.";

function readApproveSession(threadId: string | null): boolean {
  if (!threadId || typeof sessionStorage === "undefined") return false;
  try {
    return sessionStorage.getItem(APPROVE_SESSION_PREFIX + threadId) === "1";
  } catch {
    return false;
  }
}

function writeApproveSession(threadId: string | null): void {
  if (!threadId || typeof sessionStorage === "undefined") return;
  try {
    sessionStorage.setItem(APPROVE_SESSION_PREFIX + threadId, "1");
  } catch {
    // Private mode or quota should not block the approval itself.
  }
}

const THREAD_PRODUCT_CONFLICT = /belongs to another product/i;
const RECONNECT_TO_RESUME = /reconnect to resume/i;

/** Status 409 bodies are small JSON; read a copy so the stream reader still gets the original. */
async function conflictMessage(res: Response): Promise<string | null> {
  if (res.status !== 409) return null;
  try {
    const json = (await res.clone().json()) as { error?: unknown };
    return typeof json.error === "string" ? json.error : null;
  } catch {
    return null;
  }
}

function patchAssistant(
  setMessages: Dispatch<SetStateAction<UIMessage[]>>,
  assistantId: string,
  patch: Partial<UIMessage> | ((current: UIMessage) => UIMessage),
): void {
  setMessages((prev) => {
    const next = [...prev];
    const at = next.findIndex((item) => item.id === assistantId);
    if (at === -1) return prev;
    const current = next[at];
    next[at] =
      typeof patch === "function"
        ? patch(current)
        : { ...current, ...patch };
    return next;
  });
}

/** Shown as-is: these are about the folder, not about reaching the agent. */
class FolderAccessError extends Error {}

/** Must start inside the click that sends or approves, or the browser refuses the prompt. */
async function openBrowserFolder(workspaceId: string): Promise<FolderHandle> {
  let handle = await loadFolderHandle(workspaceId);
  if (!handle) {
    // Metadata is shared; the handle is per browser/origin. Rebind under the same workspace id.
    handle = (await pickBrowserFolder()) ?? undefined;
    if (!handle) {
      throw new FolderAccessError("Choose the project folder again in this browser.");
    }
    await saveFolderHandle(workspaceId, handle);
  }
  if (!(await ensureFolderAccess(handle))) {
    throw new FolderAccessError("Allow access to the folder so the agent can work in it.");
  }
  return handle;
}

/** Stamp thought end time outside render (event handlers / SSE). */
function thoughtClosed(current: UIMessage): Partial<UIMessage> {
  if (!current.startedAt || current.endedAt != null) return {};
  return { endedAt: Date.now() };
}

export const useChat = () => {
  const [messages, setMessages] = useState<UIMessage[]>([]);
  const [status, setStatus] = useState<ChatLiveStatus>("idle");
  const [threadId, setThreadId] = useState<string | null>(null);
  const [pinnedPhase, setPinnedPhase] = useState<string | undefined>();
  const { setLive, settleTurn } = useChatSession();
  const { sessionLoad, touchThread } = useChatHistory();
  const { activeId, connections, openDialog } = useProduct();
  /** One-line warning about browser connections, shown above the input. */
  const [connectionNotice, setConnectionNotice] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const turnRef = useRef(0);
  const assistantIdRef = useRef<string | null>(null);
  const threadRef = useRef<string | null>(null);
  const phaseRef = useRef<string | undefined>(undefined);
  const onSettledRef = useRef<(() => void) | undefined>(undefined);
  const titleRef = useRef<string | undefined>(undefined);
  /** The browser folder the current turn works in; answers its `workspace_request`s. */
  const folderRef = useRef<FolderHandle | null>(null);
  /** When true, later gated tools in this chat skip the approval prompt. */
  const approveSessionRef = useRef(false);

  const reset = useCallback(
    (nextThreadId: string | null, nextMessages: UIMessage[] = []) => {
      turnRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
      folderRef.current = null;
      assistantIdRef.current = null;
      threadRef.current = nextThreadId;
      phaseRef.current = undefined;
      onSettledRef.current = undefined;
      titleRef.current = undefined;
      approveSessionRef.current = readApproveSession(nextThreadId);
      setMessages(nextMessages);
      setThreadId(nextThreadId);
      setPinnedPhase(undefined);
      setStatus("idle");
      setLive({ status: "idle", threadId: nextThreadId, phase: null });
    },
    [setLive],
  );

  useEffect(() => {
    if (!sessionLoad) return;
    reset(sessionLoad.threadId, sessionLoad.messages);
  }, [reset, sessionLoad]);

  const rememberThread = useCallback(
    (id: string) => {
      touchThread({
        id,
        ...(titleRef.current ? { title: titleRef.current } : {}),
      });
    },
    [touchThread],
  );

  /**
   * Adds the active product's browser connections. Plain HTTP to another
   * machine would expose them, so they are left off with a warning instead.
   */
  const withConnections = useCallback(
    (headers: Headers): Headers => {
      const { state } = connections;
      if (state.status === "locked") {
        setConnectionNotice("Connections are locked. Unlock them to use this product's database and docs.");
        return headers;
      }
      const list: Connection[] = state.status === "ready" ? state.connections : [];
      if (list.length === 0) {
        setConnectionNotice(null);
        return headers;
      }
      if (!canSendConnections(AGENT_API)) {
        setConnectionNotice("Connections not sent: the backend is not on localhost or HTTPS.");
        return headers;
      }
      try {
        headers.set(CONNECTIONS_HEADER, encodeConnectionsHeader(list));
        setConnectionNotice(null);
      } catch (err: unknown) {
        setConnectionNotice(err instanceof Error ? err.message : "Connections not sent.");
      }
      return headers;
    },
    [connections],
  );

  const withGateway = useCallback(async (headers: Headers): Promise<Headers> => {
    const record = await loadGateway();
    if (record.status !== "ready") {
      throw new Error("Connect an AI provider key before chatting.");
    }
    if (!canSendGateway(AGENT_API)) {
      throw new Error("Provider key not sent: the backend is not on localhost or HTTPS.");
    }
    headers.set("X-SA-Gateway", encodeGatewayHeader(record.credential));
    return headers;
  }, []);

  const stop = useCallback(() => {
    turnRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    const assistantId = assistantIdRef.current;
    if (assistantId) {
      patchAssistant(setMessages, assistantId, (current) => ({
        ...current,
        ...thoughtClosed(current),
      }));
    }
    setStatus("idle");
    setLive({ status: "idle" });
  }, [setLive]);

  const consumeStream = useCallback(
      async (
      res: Response,
      assistantId: string,
      turn: number,
      requestedPhase?: string,
    ): Promise<"waiting" | "done" | "error"> => {
      if (turn !== turnRef.current) return "done";
      const ct = res.headers.get("content-type") ?? "";
      if (!ct.includes("text/event-stream")) {
        const json = (await res.json()) as {
          ok?: boolean;
          error?: string;
          threadId?: string;
          data?: ChatResponse;
          artifacts?: StoredArtifact[];
          usage?: ChatUsage;
          feedback?: { user_score?: string; runId?: string };
        };
        if (!res.ok || json?.ok === false) {
          const detail =
            typeof json?.error === "string" && json.error
              ? json.error
              : `Request failed (${res.status})`;
          patchAssistant(setMessages, assistantId, (current) => ({
            ...current,
            parts: [{ type: "text", text: detail }],
            usage: json.usage,
            ...thoughtClosed(current),
          }));
          setStatus("error");
          setLive({
            status: "error",
            phase: json.usage?.phase ?? requestedPhase ?? null,
          });
          return "error";
        }
        if (typeof json.threadId === "string" && json.threadId) {
          setThreadId(json.threadId);
          threadRef.current = json.threadId;
          rememberThread(json.threadId);
        }
        const part = responseToPart(json.data ?? {});
        const feedback = asFeedbackEvent(json.feedback);
        patchAssistant(setMessages, assistantId, (current) => ({
          ...current,
          parts: [part],
          usage: json.usage,
          artifacts: json.artifacts,
          ...(feedback ? { feedback } : {}),
          ...thoughtClosed(current),
        }));
        const nextPhase = phaseFromTurn(
          json.usage,
          (json.artifacts ?? []) as { phase?: string | null }[],
          requestedPhase,
        );
        setStatus("idle");
        settleTurn({
          ok: true,
          threadId: threadRef.current,
          phase: nextPhase,
        });
        if (threadRef.current) rememberThread(threadRef.current);
        return "done";
      }

      let outcome: "waiting" | "done" | "error" = "done";
      await readSse(res, (event, data) => {
        if (turn !== turnRef.current) return;
        if (event === "thread") {
          const id = (data as { threadId?: string }).threadId;
          if (id) {
            setThreadId(id);
            threadRef.current = id;
            rememberThread(id);
            setLive({
              status: "streaming",
              threadId: id,
              phase: requestedPhase ?? null,
            });
          }
          return;
        }
        if (event === "messages") {
          const text = (data as { text?: string }).text ?? "";
          setStatus("streaming");
          patchAssistant(setMessages, assistantId, (current) => ({
            ...current,
            parts: [{ type: "text", text }],
          }));
          return;
        }
        if (event === "step") {
          const step = data as ThoughtStep;
          setStatus((prev) => (prev === "waiting" ? prev : "streaming"));
          patchAssistant(setMessages, assistantId, (current) => ({
            ...current,
            startedAt: current.startedAt ?? Date.now(),
            steps: mergeStep(current.steps ?? [], step),
          }));
          return;
        }
        if (event === "interrupt") {
          const interrupt = data as InterruptPayload;
          setStatus("waiting");
          setLive({
            status: "waiting",
            threadId: threadRef.current,
            phase: requestedPhase ?? null,
          });
          patchAssistant(setMessages, assistantId, (current) => ({
            ...current,
            startedAt: current.startedAt ?? Date.now(),
            interrupt,
            steps: (interrupt.actionRequests ?? []).reduce(
              (steps, action, index) =>
                mergeStep(steps, {
                  id: `plan:${index}:${action.name}`,
                  name: action.name,
                  args: action.args,
                  status: "waiting",
                  ns: [],
                  permission: "interrupt",
                  costHint: action.costHint,
                }),
              current.steps ?? [],
            ),
          }));
          return;
        }
        if (event === "values") {
          const payload = data as ValuesPayload;
          const part = responseToPart(payload.data);
          patchAssistant(setMessages, assistantId, {
            parts: [part],
            artifacts: payload.artifacts,
            interrupt: undefined,
          });
          return;
        }
        if (event === "usage") {
          const usage = asUsage(data);
          if (usage) {
            patchAssistant(setMessages, assistantId, { usage });
          }
          return;
        }
        if (event === "workspace_request") {
          void answerFolderRequest(folderRef.current, data as FolderRequest);
          return;
        }
        if (event === "feedback") {
          const feedback = asFeedbackEvent(data);
          if (feedback) {
            patchAssistant(setMessages, assistantId, { feedback });
          }
          return;
        }
        if (event === "error") {
          const message =
            typeof (data as { error?: string }).error === "string"
              ? (data as { error: string }).error
              : "Agent failed.";
          patchAssistant(setMessages, assistantId, (current) => ({
            ...current,
            parts: [{ type: "text", text: message }],
            ...thoughtClosed(current),
          }));
          setStatus("error");
          setLive({ status: "error", phase: requestedPhase ?? null });
          outcome = "error";
          return;
        }
        if (event === "done") {
          const done = data as { status?: string };
          if (done.status === "waiting") {
            setStatus("waiting");
            setLive({
              status: "waiting",
              threadId: threadRef.current,
              phase: requestedPhase ?? null,
            });
            outcome = "waiting";
            return;
          }
          patchAssistant(setMessages, assistantId, (current) => ({
            ...current,
            ...thoughtClosed(current),
          }));
          setStatus("idle");
          settleTurn({
            ok: true,
            threadId: threadRef.current,
            phase: phaseFromTurn(undefined, [], requestedPhase),
          });
          if (threadRef.current) rememberThread(threadRef.current);
          outcome = "done";
        }
      });
      return outcome;
    },
    [rememberThread, setLive, settleTurn],
  );

  const sendMessage = async ({
    text,
    attachments = [],
    mentions = [],
    model,
    phase,
    style,
    skill,
    agentId,
    workspaceId,
    browserFolder = false,
    onSettled,
  }: {
    text: string;
    attachments?: Attachment[];
    mentions?: string[];
    model?: string | null;
    phase?: string;
    style?: string;
    skill?: string;
    agentId?: string;
    workspaceId?: string;
    /** The attached folder lives on this computer and is served from this tab. */
    browserFolder?: boolean;
    onSettled?: () => void;
  }) => {
    const folder = browserFolder && workspaceId ? openBrowserFolder(workspaceId) : null;
    const parts: UIPart[] = [];
    if (text) parts.push({ type: "text", text });
    attachments.forEach((att) => {
      if (att.isImage && att.preview) {
        parts.push({
          type: "image",
          src: att.preview,
          name: att.file.name,
          text: "",
        } as UIPart);
      } else {
        parts.push({ type: "file", name: att.file.name, text: "" } as UIPart);
      }
    });

    const userMessage: UIMessage = {
      id: crypto.randomUUID(),
      role: "user",
      parts,
    };
    const assistantId = crypto.randomUUID();
    assistantIdRef.current = assistantId;
    onSettledRef.current = onSettled;
    phaseRef.current = phase;
    setPinnedPhase(phase);
    titleRef.current = titleFromText(text);

    turnRef.current += 1;
    const turn = turnRef.current;

    setMessages((prev) => [
      ...prev,
      userMessage,
      {
        id: assistantId,
        role: "assistant",
        parts: [],
        steps: [],
        startedAt: Date.now(),
      },
    ]);
    setStatus("submitted");
    setLive({ status: "submitted", phase: phase ?? null, threadId });

    const abort = new AbortController();
    abortRef.current = abort;

    try {
      folderRef.current = folder ? await folder : null;
      const formData = new FormData();
      formData.append("message", text);
      attachments.forEach((att) => formData.append("files", att.file));
      mentions.forEach((token) => formData.append("mentions", token));
      if (threadId) formData.append("threadId", threadId);
      if (model) formData.append("model", model);
      if (phase) formData.append("phase", phase);
      formData.append("style", style ?? "off");
      if (skill) formData.append("skill", skill);
      if (agentId) formData.append("agentId", agentId);
      if (workspaceId) formData.append("workspaceId", workspaceId);
      formData.append("productId", activeId);
      if (threadId && readApproveSession(threadId)) {
        approveSessionRef.current = true;
      }
      if (approveSessionRef.current) formData.append("approveSession", "true");

      const headers = await withGateway(await authHeaders({ Accept: "text/event-stream" }));
      const res = await authorizedFetch(`${AGENT_API}/chat`, {
        method: "POST",
        headers: withConnections(headers),
        body: formData,
        signal: abort.signal,
      });

      const conflict = await conflictMessage(res);
      const outcome = await consumeStream(res, assistantId, turn, phase);
      if (conflict && THREAD_PRODUCT_CONFLICT.test(conflict)) {
        // The next message starts a new thread under the active product.
        threadRef.current = null;
        setThreadId(null);
        approveSessionRef.current = false;
      }
      if (outcome === "done") markFirstMessage();
      if (outcome !== "waiting") onSettled?.();
    } catch (err) {
      if (isAbortError(err)) return;
      console.error(err);
      if (turn === turnRef.current) {
        patchAssistant(setMessages, assistantId, (current) => ({
          ...current,
          parts: [
            {
              type: "text",
              text:
                err instanceof FolderAccessError
                  ? err.message
                  : userFacingApiError(err, "Could not reach the agent"),
            },
          ],
          ...thoughtClosed(current),
        }));
        setStatus("error");
        setLive({ status: "error", phase: phase ?? null });
      }
      onSettled?.();
    } finally {
      if (abortRef.current === abort) abortRef.current = null;
    }
  };

  const approvePlan = async (
    decisions: HitlDecision[],
    options?: HitlDecideOptions,
  ) => {
    const assistantId = assistantIdRef.current;
    const currentThread = threadRef.current ?? threadId;
    if (!assistantId || !currentThread) return;
    if (options?.approveSession) {
      approveSessionRef.current = true;
      writeApproveSession(currentThread);
    } else if (readApproveSession(currentThread)) {
      approveSessionRef.current = true;
    }
    const pending = messages.find((item) => item.id === assistantId)?.interrupt;
    const folder = folderRef.current;
    if (folder && !(await ensureFolderAccess(folder).catch(() => false))) {
      setConnectionNotice("Allow access to the folder, then approve again.");
      return;
    }

    turnRef.current += 1;
    const turn = turnRef.current;
    setStatus("streaming");
    setLive({
      status: "streaming",
      threadId: currentThread,
      phase: phaseRef.current ?? null,
    });
    patchAssistant(setMessages, assistantId, { interrupt: undefined });

    const abort = new AbortController();
    abortRef.current = abort;
    try {
      const headers = await withGateway(
        await authHeaders({
          Accept: "text/event-stream",
          "Content-Type": "application/json",
        }),
      );
      const res = await authorizedFetch(`${AGENT_API}/chat/resume`, {
        method: "POST",
        headers: withConnections(headers),
        body: JSON.stringify({
          threadId: currentThread,
          decisions,
          ...(approveSessionRef.current ? { approveSession: true } : {}),
        }),
        signal: abort.signal,
      });
      const conflict = await conflictMessage(res);
      if (conflict && RECONNECT_TO_RESUME.test(conflict)) {
        // The turn is still paused on the server: put the plan back and ask for the connections.
        patchAssistant(setMessages, assistantId, { interrupt: pending });
        setStatus("waiting");
        setLive({ status: "waiting", threadId: currentThread, phase: phaseRef.current ?? null });
        setConnectionNotice("This turn needs the product's connections. Unlock or reconnect, then approve again.");
        openDialog("connections");
        return;
      }
      const outcome = await consumeStream(res, assistantId, turn, phaseRef.current);
      if (outcome !== "waiting") onSettledRef.current?.();
    } catch (err) {
      if (isAbortError(err)) return;
      console.error(err);
      patchAssistant(setMessages, assistantId, (current) => ({
        ...current,
        parts: [
          {
            type: "text",
            text: userFacingApiError(err, "Could not resume"),
          },
        ],
        ...thoughtClosed(current),
      }));
      setStatus("error");
      setLive({ status: "error", phase: phaseRef.current ?? null });
      onSettledRef.current?.();
    } finally {
      if (abortRef.current === abort) abortRef.current = null;
    }
  };

  const submitFeedback = async (
    messageId: string,
    score: UserScore,
    comment?: string,
    runId?: string,
  ): Promise<void> => {
    const thread = threadRef.current;
    if (!thread) throw new Error("No active thread.");
    const res = await authorizedFetch(`${AGENT_API}/chat/feedback`, {
      method: "POST",
      headers: await authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        threadId: thread,
        ...(runId ? { runId } : {}),
        score,
        ...(comment ? { comment } : {}),
      }),
    });
    const json = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
    } | null;
    if (!res.ok && res.status !== 409) {
      throw new Error(
        typeof json?.error === "string" ? json.error : "Could not submit feedback.",
      );
    }
    patchAssistant(setMessages, messageId, (current) => ({
      ...current,
      feedback: current.feedback
        ? { ...current.feedback, score, ...(comment ? { comment } : {}) }
        : current.feedback,
    }));
  };

  return {
    messages,
    sendMessage,
    status,
    stop,
    approvePlan,
    submitFeedback,
    pinnedPhase,
    busy: isBusyStatus(status),
    threadId,
    reset,
    connectionNotice,
  };
};

