import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { LLMResult } from "@langchain/core/outputs";
import { ChatAnthropic } from "@langchain/anthropic";
import { ChatOpenAI } from "@langchain/openai";
import { initChatModel } from "langchain";
import { config } from "../config";
import {
  credentialForFetch,
  currentGateway,
  type GatewayCredential,
} from "../internal/gateway/credential";
import { currentLlmSession } from "../internal/gateway/session";
import { isLocalDeployment } from "../internal/product/connections";

/**
 * Model ids carry their own routing.
 *
 *   `dashscope/qwen3.7-flash`  → the Bifrost gateway (OpenAI-compatible)
 *   `ollama:qwen3.5:9b`        → that provider directly, via LangChain
 *
 * A slash is the gateway's own `provider/model` shape, so nothing else needs a
 * flag: one phase can stay on a local coder while the rest go through Bifrost.
 */
export function resolveModel(id: string): string | BaseChatModel {
  if (id.startsWith("anthropic:")) return anthropicModel(id);
  if (!isGatewayModel(id)) return id;

  /**
   * Hosted users bring their own gateway URL and key on each request, and
   * `authorize` refuses a turn without one. Only a local run needs the env pair.
   */
  if (!currentGateway() && isLocalDeployment()) {
    if (!config.bifrost.enabled) {
      throw new Error(
        `Model "${id}" is a gateway id but BIFROST_BASE_URL is not set. ` +
          `Set it, or use a direct provider id like "anthropic:claude-haiku-4-5".`,
      );
    }
    if (!config.bifrost.apiKey) {
      throw new Error("BIFROST_BASE_URL is set but BIFROST_API_KEY is missing.");
    }
  }

  const cached = models.get(id);
  if (cached) return cached;

  const model = gatewayModel(id);
  models.set(id, model);
  return model;
}

/** Same as `resolveModel`, but always a chat-model instance (plain LLM path). */
export async function asChatModel(id: string): Promise<BaseChatModel> {
  const resolved = resolveModel(id);
  if (typeof resolved !== "string") return resolved;
  return (await initChatModel(resolved)) as BaseChatModel;
}

/** `provider/model` is the gateway shape; `provider:model` is LangChain's. */
export function isGatewayModel(id: string): boolean {
  return id.includes("/");
}

const models = new Map<string, BaseChatModel>();

export function gatewayModel(id: string): ChatOpenAI {
  const { apiKey, authHeader, userAgent, maxTokens, requestTimeoutMs, llmRetries } =
    config.bifrost;

  return new ChatOpenAI({
    model: id,
    maxTokens,
    timeout: requestTimeoutMs,
    maxRetries: llmRetries,
    /**
     * The gateway exposes Chat Completions only. Left to itself the client
     * would switch some model names over to the Responses API and 404.
     */
    useResponsesApi: false,
    /** The real key is applied in `gatewayFetch`. The client refuses to start without one. */
    apiKey: apiKey || "session",
    configuration: {
      baseURL: config.bifrost.baseUrl ? gatewayUrl() : "https://gateway.invalid/v1",
      /**
       * Headers go on in `gatewayFetch`, not `defaultHeaders`: LangChain
       * overwrites `User-Agent` there with its own, which is what Cloudflare
       * blocks.
       */
      fetch: gatewayFetch,
    },
    callbacks: [{ handleLLMEnd: warnOnTruncation }],
  });
}

export function gatewayUrl(): string {
  return `${config.bifrost.baseUrl}/v1`;
}

/** Headers the gateway needs on a hand-rolled request, e.g. `GET /v1/models`. */
export function gatewayHeaders(): Record<string, string> {
  return {
    [config.bifrost.authHeader]: config.bifrost.apiKey,
    "User-Agent": config.bifrost.userAgent,
  };
}

/**
 * The last hop before the wire, so nothing downstream can rewrite these.
 * The virtual key goes in its own header, and the User-Agent has to be one
 * Cloudflare does not recognise as an SDK.
 */
function wireCredential(cred: GatewayCredential): { header: string; value: string; baseUrl?: string } {
  if (cred.provider === "bifrost") {
    return { header: "x-bf-vk", value: cred.apiKey, baseUrl: cred.baseUrl };
  }
  return {
    header: "Authorization",
    value: `Bearer ${cred.apiKey.replace(/^Bearer\s+/i, "")}`,
    baseUrl: cred.baseUrl,
  };
}

function authorize(input: string | URL | Request, init?: RequestInit): Headers {
  const source =
    init?.headers ?? (input instanceof Request ? input.headers : undefined);
  const headers = new Headers(source);
  const cred = credentialForFetch(requestBodyText(init?.body));
  const user = cred && cred.provider !== "anthropic" ? wireCredential(cred) : null;
  const header = user?.header ?? config.bifrost.authHeader;
  const value = user?.value ?? config.bifrost.apiKey;
  if (!value) throw new Error("Connect an AI provider key before chatting.");

  headers.set(header, value);
  headers.set("User-Agent", config.bifrost.userAgent);
  /** The key already travelled in its own header; a bearer token is a wrong second one. */
  if (header.toLowerCase() !== "authorization") {
    headers.delete("Authorization");
  }

  return headers;
}

function retarget(input: string | URL | Request, baseUrl: string): string | URL | Request {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  const next = new URL(raw);
  const base = new URL(baseUrl);
  next.protocol = base.protocol;
  next.host = base.host;
  if (input instanceof Request) return new Request(next, input);
  return next.toString();
}

/**
 * A burst of traffic gets Cloudflare's interstitial instead of the API. It is
 * an HTML page under a 403, so the client would surface it as a hard auth
 * failure; back off and try again before letting it through.
 */
const BOT_CHALLENGE = /just a moment|error code: *1010|cf-browser-verification/i;

const BACKOFF_MS = 750;

/**
 * Pin this completion to the chat thread and mark cache breakpoints.
 *
 * Do not gate on AsyncLocalStorage. LangGraph can run the OpenAI fetch
 * outside the turn's ALS, which left `cache_control` off the wire and
 * kept every new user message on implicit cache (intra-turn hit, next
 * turn miss). `prompt_cache_key` is already on the JSON from invoke
 * config; that is enough to recover the session id.
 */
function withSessionCache(init?: RequestInit): RequestInit | undefined {
  if (!init) return init;

  const text = requestBodyText(init.body);
  if (text == null) return init;

  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return init;
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return init;
  }

  const rec = payload as Record<string, unknown>;
  const session =
    currentLlmSession() ||
    (typeof rec.prompt_cache_key === "string" ? rec.prompt_cache_key.trim() : "");

  let changed = false;
  if (session) {
    if (typeof rec.prompt_cache_key !== "string" || !rec.prompt_cache_key) {
      rec.prompt_cache_key = session;
      changed = true;
    }
    if (typeof rec.session_id !== "string" || !rec.session_id) {
      rec.session_id = session;
      changed = true;
    }
  }
  if (markCacheBreakpoints(rec.messages)) changed = true;
  if (markLastTool(rec.tools)) changed = true;
  if (!changed) return init;

  const headers = new Headers(init.headers);
  headers.delete("Content-Length");
  /**
   * Bifrost can strip client cache_control and re-inject from this header.
   * Harmless if the gateway ignores it.
   */
  headers.set("x-bf-prompt-cache-auto-inject", "true");
  return { ...init, body: JSON.stringify(payload), headers };
}

function requestBodyText(body: BodyInit | null | undefined): string | undefined {
  if (typeof body === "string") return body;
  if (body instanceof Uint8Array) return new TextDecoder().decode(body);
  if (body instanceof ArrayBuffer) return new TextDecoder().decode(body);
  return undefined;
}

const CACHE_CONTROL = { type: "ephemeral" } as const;

/**
 * Qwen allows four message-level markers. System pins the stable tools+prompt
 * prefix; the last message pins the conversation so the next turn can hit it.
 */
function markCacheBreakpoints(messages: unknown): boolean {
  if (!Array.isArray(messages) || messages.length === 0) return false;

  const system = messages.find(
    (item) =>
      item &&
      typeof item === "object" &&
      (item as { role?: unknown }).role === "system",
  );
  const last = messages[messages.length - 1];
  let changed = false;
  if (system && markCacheControl(system)) changed = true;
  if (last && last !== system && markCacheControl(last)) changed = true;
  return changed;
}

function markLastTool(tools: unknown): boolean {
  if (!Array.isArray(tools) || tools.length === 0) return false;
  const last = tools[tools.length - 1];
  if (!last || typeof last !== "object") return false;
  const rec = last as Record<string, unknown>;
  if (rec.cache_control) return false;
  rec.cache_control = CACHE_CONTROL;
  return true;
}

function markCacheControl(message: unknown): boolean {
  if (!message || typeof message !== "object") return false;
  const rec = message as Record<string, unknown>;
  const content = rec.content;

  if (typeof content === "string") {
    rec.content = [
      { type: "text", text: content, cache_control: CACHE_CONTROL },
    ];
    return true;
  }

  if (!Array.isArray(content) || content.length === 0) {
    if (Array.isArray(content) && content.length === 0) {
      rec.content = [
        { type: "text", text: "", cache_control: CACHE_CONTROL },
      ];
      return true;
    }
    return false;
  }
  const last = content[content.length - 1];
  if (!last || typeof last !== "object") return false;
  const block = last as Record<string, unknown>;
  if (block.cache_control) return false;
  block.cache_control = CACHE_CONTROL;
  return true;
}

const anthropicModels = new Map<string, ChatAnthropic>();

function anthropicModel(id: string): ChatAnthropic {
  const cached = anthropicModels.get(id);
  if (cached) return cached;
  const model = new ChatAnthropic({
    model: id.slice("anthropic:".length),
    apiKey: "session",
    clientOptions: { fetch: anthropicFetch },
  });
  const base = model.invocationParams.bind(model);
  model.invocationParams = ((options?: Parameters<ChatAnthropic["invocationParams"]>[0]) => {
    const params = base(options);
    const session = currentLlmSession();
    if (!session) return params;
    return { ...params, metadata: { user_id: session } };
  }) as ChatAnthropic["invocationParams"];
  anthropicModels.set(id, model);
  return model;
}

async function anthropicFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const body = requestBodyText(init?.body);
  const cred = credentialForFetch(body);
  const headers = new Headers(init?.headers);
  if (cred?.provider === "anthropic") headers.set("x-api-key", cred.apiKey);
  else if (!cred && process.env.ANTHROPIC_API_KEY) headers.set("x-api-key", process.env.ANTHROPIC_API_KEY);
  else throw new Error("Connect an Anthropic API key before chatting.");
  return fetch(input, { ...init, headers });
}

async function gatewayFetch(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  const prepared = withSessionCache(init);
  const cred = credentialForFetch(requestBodyText(prepared?.body));
  const target =
    cred && cred.provider !== "anthropic" && cred.baseUrl ? retarget(input, cred.baseUrl) : input;
  const authed: RequestInit = {
    ...prepared,
    headers: authorize(target, prepared),
  };

  for (let attempt = 0; ; attempt++) {
    const response = await fetch(target, authed);
    if (response.ok) return response;

    const body = await response.text();
    const challenged = response.status === 403 && BOT_CHALLENGE.test(body);

    if (challenged && attempt < config.bifrost.challengeRetries) {
      await sleep(BACKOFF_MS * 2 ** attempt);
      continue;
    }

    console.error(`[bifrost] ${explain(response.status, body, challenged)}`);

    /** The body is already drained, so hand the client an identical copy. */
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  }
}

/** Every one of these reads as something other than what it is. */
function explain(status: number, body: string, challenged: boolean): string {
  if (challenged) {
    return `Cloudflare bot challenge after ${config.bifrost.challengeRetries} retries. Slow down and retry.`;
  }
  if (/could not auto resolve a provider|unknown provider/i.test(body)) {
    return `Model id needs a provider prefix, e.g. "dashscope/qwen3.7-flash". This gateway routes: ${config.bifrost.providers.join(", ")}.`;
  }
  if (status === 401 || status === 403) {
    return `Gateway rejected the key. Check BIFROST_API_KEY, and that BIFROST_AUTH_HEADER ("${config.bifrost.authHeader}") is the header it wants.`;
  }
  if (status === 404) {
    return `No such endpoint or model. We POST to ${gatewayUrl()}/chat/completions — check BIFROST_BASE_URL, then \`bun run check:bifrost -- --models\`.`;
  }
  if (status === 429) {
    return "Rate limited by the gateway.";
  }
  return `Gateway returned ${status}: ${body.slice(0, 300)}`;
}

/**
 * Reasoning tokens come out of `max_tokens`, so a model can spend the whole
 * budget thinking and return empty content. The agent loop sees a turn that
 * did nothing rather than an error, so say so.
 */
function warnOnTruncation(output: LLMResult): void {
  for (const batch of output.generations) {
    for (const generation of batch) {
      if (generation.generationInfo?.finish_reason !== "length") continue;
      const empty = !generation.text;
      console.error(
        `[bifrost] Reply truncated at max_tokens=${config.bifrost.maxTokens}` +
          `${empty ? " with empty content" : ""}. Raise BIFROST_MAX_TOKENS.`,
      );
      /**
       * Empty truncated turns look like "do nothing" to the agent loop, which
       * then retries until recursionLimit. Fail the completion instead.
       */
      if (empty) {
        throw new Error(
          `Model returned empty content after hitting max_tokens=${config.bifrost.maxTokens}.`,
        );
      }
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
