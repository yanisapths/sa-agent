import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { HttpError } from "../httpError";

const CALL_TIMEOUT_MS = 60_000;
const MAX_PENDING = 32;

export type BridgeEntry = {
  path: string;
  kind: "file" | "dir";
  size: number;
  modifiedAt?: string;
};

export type BridgeRequest =
  | { op: "list"; path: string; depth: number; maxEntries: number; ignoreDirs: string[] }
  | { op: "read"; path: string; maxBytes: number }
  | { op: "write"; path: string; content: string }
  | {
      op: "grep";
      pattern: string;
      path: string;
      glob: string | null;
      maxHits: number;
      maxFileBytes: number;
      ignoreDirs: string[];
      /** `workspace_grep` semantics; Deep Agents `grep` is a case-sensitive literal. */
      ignoreCase: boolean;
      /** Also report files whose path contains the pattern, as line 0. */
      matchPaths: boolean;
    };

export type BridgeOp = BridgeRequest["op"];

/** What the browser sends back, before validation. */
export type BridgeReply =
  | { ok: true; result: unknown }
  | { ok: false; error: string };

/** Sent on the chat SSE stream; the tab answers with POST /v1/workspaces/bridge/:bridgeId. */
export type FolderBridgeEvent = { bridgeId: string; id: string } & BridgeRequest;

/** A failure the agent should read as tool output, not a crashed turn. */
export class FolderBridgeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FolderBridgeError";
  }
}

type Pending = {
  resolve: (result: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export class FolderBridge {
  readonly id = randomUUID();
  private seq = 0;
  private readonly pending = new Map<string, Pending>();
  private closedReason: string | undefined;
  /** Per-turn cache owned by callers (the `.sa-ignore` matcher). */
  readonly memo = new Map<string, unknown>();

  constructor(
    readonly userId: string,
    private readonly send: (event: FolderBridgeEvent) => void,
    private readonly onActivity?: () => void,
  ) {}

  call(request: BridgeRequest): Promise<unknown> {
    if (this.closedReason) {
      return Promise.reject(new FolderBridgeError(this.closedReason));
    }
    if (this.pending.size >= MAX_PENDING) {
      return Promise.reject(
        new FolderBridgeError("Too many folder requests in flight. Try fewer parallel reads."),
      );
    }
    const id = String(++this.seq);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(
          new FolderBridgeError(
            "The browser tab did not answer in time. Keep the chat tab open while the agent works in the folder.",
          ),
        );
      }, CALL_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ bridgeId: this.id, id, ...request });
    });
  }

  settle(id: string, reply: BridgeReply): boolean {
    const waiting = this.pending.get(id);
    if (!waiting) return false;
    this.pending.delete(id);
    clearTimeout(waiting.timer);
    this.onActivity?.();
    if (reply.ok) waiting.resolve(reply.result);
    else waiting.reject(new FolderBridgeError(reply.error));
    return true;
  }

  close(reason: string): void {
    if (this.closedReason) return;
    this.closedReason = reason;
    for (const [id, waiting] of this.pending) {
      clearTimeout(waiting.timer);
      waiting.reject(new FolderBridgeError(reason));
      this.pending.delete(id);
    }
  }
}

const open = new Map<string, FolderBridge>();
const store = new AsyncLocalStorage<FolderBridge>();

export function openFolderBridge(opts: {
  userId: string;
  send: (event: FolderBridgeEvent) => void;
  onActivity?: () => void;
}): FolderBridge {
  const bridge = new FolderBridge(opts.userId, opts.send, opts.onActivity);
  open.set(bridge.id, bridge);
  return bridge;
}

export function closeFolderBridge(bridge: FolderBridge, reason = "The chat turn ended."): void {
  bridge.close(reason);
  open.delete(bridge.id);
}

function parseReply(body: unknown): { id: string; reply: BridgeReply } {
  const rec = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const id = typeof rec.id === "string" ? rec.id : "";
  if (!id) throw new HttpError(400, "id is required.");
  if (rec.ok === true) return { id, reply: { ok: true, result: rec.result } };
  if (rec.ok === false) {
    const error =
      typeof rec.error === "string" && rec.error.trim()
        ? rec.error.trim().slice(0, 2000)
        : "The browser could not complete the request.";
    return { id, reply: { ok: false, error } };
  }
  throw new HttpError(400, "ok must be true or false.");
}

/** A reply for a bridge the user does not own is indistinguishable from an expired one. */
export function settleFolderCall(userId: string, bridgeId: string, body: unknown): void {
  const bridge = open.get(bridgeId);
  if (!bridge || bridge.userId !== userId) {
    throw new HttpError(404, "No open folder request. The turn may have ended.");
  }
  const { id, reply } = parseReply(body);
  if (!bridge.settle(id, reply)) {
    throw new HttpError(404, "That folder request already finished or timed out.");
  }
}

export function withFolderBridge<T>(
  bridge: FolderBridge | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  if (!bridge) return fn();
  return store.run(bridge, fn);
}

export function currentFolderBridge(): FolderBridge {
  const bridge = store.getStore();
  if (!bridge) {
    throw new FolderBridgeError(
      "This folder is on the human's computer and is only reachable while they chat from the browser tab. Ask them to resend the message there.",
    );
  }
  return bridge;
}
