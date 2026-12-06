import { AsyncLocalStorage } from "node:async_hooks";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { HttpError } from "../httpError";
import { isBlockedAddress } from "../product/connections";

export const GATEWAY_HEADER = "x-sa-gateway";
const MAX_HEADER_BYTES = 8 * 1024;
const MAX_KEY_LENGTH = 512;

export type GatewayProvider = "bifrost" | "anthropic" | "openai";

export type GatewayCredential = {
  provider: GatewayProvider;
  /** Origin only. Absent for a direct Anthropic key. */
  baseUrl?: string;
  apiKey: string;
};

const PROVIDERS = new Set<GatewayProvider>(["bifrost", "anthropic", "openai"]);

type Lookup = (hostname: string) => Promise<{ address: string; family: number }[]>;

const systemLookup: Lookup = (hostname) => lookup(hostname, { all: true, verbatim: true });

const sessions = new Map<string, GatewayCredential>();
const current = new AsyncLocalStorage<GatewayCredential>();

/** Holds the key for this turn. The route releases it after usage is priced. */
export function holdGateway(threadId: string, cred: GatewayCredential): void {
  const session = threadId.trim();
  if (session) sessions.set(session, cred);
}

export function releaseGateway(threadId: string): void {
  const session = threadId.trim();
  if (session) sessions.delete(session);
}

export function withGateway<T>(cred: GatewayCredential, fn: () => Promise<T>): Promise<T> {
  return current.run(cred, fn);
}

export function currentGateway(): GatewayCredential | undefined {
  return current.getStore();
}

function sessionIdFromBody(body: string | undefined): string | undefined {
  if (!body) return undefined;
  try {
    const json = JSON.parse(body) as {
      prompt_cache_key?: unknown;
      metadata?: { user_id?: unknown };
    };
    if (typeof json.prompt_cache_key === "string" && json.prompt_cache_key.trim()) {
      return json.prompt_cache_key.trim();
    }
    if (typeof json.metadata?.user_id === "string" && json.metadata.user_id.trim()) {
      return json.metadata.user_id.trim();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * The model client is cached and its fetch can run outside this turn's
 * async context. The request body still carries the thread id, and the
 * route registered the key under that id.
 */
export function credentialForFetch(body: string | undefined): GatewayCredential | undefined {
  const live = current.getStore();
  if (live) return live;
  const session = sessionIdFromBody(body);
  return session ? sessions.get(session) : undefined;
}

function isLoopback(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]" || /^127\./.test(host);
}

export async function assertGatewayUrl(raw: string, resolve: Lookup = systemLookup): Promise<string> {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new HttpError(400, "Gateway URL is not valid.");
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!hostname) throw new HttpError(400, "Gateway URL is missing a host.");
  const loopback = isLoopback(hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback && process.env.NODE_ENV !== "production")) {
    throw new HttpError(400, "Gateway URL must be https.");
  }
  const literal = isIP(hostname);
  const addresses = literal
    ? [{ address: hostname, family: literal }]
    : await resolve(hostname).catch(() => {
        throw new HttpError(400, "Gateway host does not resolve.");
      });
  if (addresses.length === 0) throw new HttpError(400, "Gateway host does not resolve.");
  if (addresses.some((entry) => isBlockedAddress(entry.address))) {
    throw new HttpError(400, "That gateway host is not allowed.");
  }
  return url.origin;
}

function apiKeyOf(value: unknown): string {
  if (typeof value !== "string") throw new HttpError(400, "Provider API key is required.");
  const key = value.trim();
  if (!key || key.length > MAX_KEY_LENGTH || /[\r\n]/.test(key)) {
    throw new HttpError(400, "Provider API key is required.");
  }
  return key;
}

export async function parseGateway(
  value: unknown,
  resolve: Lookup = systemLookup,
): Promise<GatewayCredential> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, "Provider credential must be an object.");
  }
  const rec = value as { provider?: unknown; baseUrl?: unknown; apiKey?: unknown };
  if (typeof rec.provider !== "string" || !PROVIDERS.has(rec.provider as GatewayProvider)) {
    throw new HttpError(400, "Provider must be bifrost, anthropic, or openai.");
  }
  const provider = rec.provider as GatewayProvider;
  const apiKey = apiKeyOf(rec.apiKey);
  if (provider === "anthropic") return { provider, apiKey };
  if (typeof rec.baseUrl !== "string" || !rec.baseUrl.trim()) {
    throw new HttpError(400, "Gateway URL is required.");
  }
  const baseUrl = await assertGatewayUrl(rec.baseUrl, resolve);
  return { provider, baseUrl, apiKey };
}

/** Missing header is a 403 the GUI can show without signing the user out. */
export async function parseGatewayHeader(
  header: string | string[] | undefined,
  resolve: Lookup = systemLookup,
): Promise<GatewayCredential> {
  if (header === undefined || header === "") {
    throw new HttpError(403, "Connect an AI provider key before chatting.");
  }
  if (Array.isArray(header)) throw new HttpError(400, "Send X-SA-Gateway once.");
  const raw = header.trim();
  if (!raw) throw new HttpError(403, "Connect an AI provider key before chatting.");
  if (Buffer.byteLength(raw, "utf8") > MAX_HEADER_BYTES) {
    throw new HttpError(400, "X-SA-Gateway is over 8 KB.");
  }
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(raw)) {
    throw new HttpError(400, "X-SA-Gateway must be base64url JSON.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    throw new HttpError(400, "X-SA-Gateway must be base64url JSON.");
  }
  return parseGateway(parsed, resolve);
}

/** Best-effort read for error scrubbing. Does not validate or resolve the host. */
export function peekGatewayKey(header: string | string[] | undefined): string | undefined {
  if (typeof header !== "string" || !header.trim()) return undefined;
  try {
    const json = JSON.parse(Buffer.from(header.trim(), "base64url").toString("utf8")) as {
      apiKey?: unknown;
    };
    return typeof json.apiKey === "string" && json.apiKey ? json.apiKey : undefined;
  } catch {
    return undefined;
  }
}

export function scrubGatewayKey(message: string, cred: GatewayCredential | undefined): string {
  if (!cred?.apiKey || cred.apiKey.length < 4) return message;
  return message.split(cred.apiKey).join("[gateway key]");
}

/** Headers for a hand-rolled request. OpenAI-compatible keys travel as a bearer. */
export function gatewayAuthHeaders(cred: GatewayCredential): Record<string, string> {
  if (cred.provider === "bifrost") return { "x-bf-vk": cred.apiKey };
  return { Authorization: `Bearer ${cred.apiKey.replace(/^Bearer\s+/i, "")}` };
}
