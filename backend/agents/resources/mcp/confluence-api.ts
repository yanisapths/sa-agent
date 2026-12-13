import { convert } from "html-to-text";
import { config } from "../../../config";
import type { ConfluenceConnection } from "../../../contract/connection";
import { pinOutbound } from "../../../internal/product/connections";
import { requestText } from "../../../internal/product/outbound-http";

const SNIPPET_CHARS = 280;
const MAX_PAGE_CHARS = 80_000;

/**
 * Where a docs call goes and with which credentials. Built per call from one
 * product's connection, so a token is only ever sent to the `baseUrl` it
 * arrived with.
 */
export type ConfluenceTarget = {
  baseUrl: string;
  spaceKey?: string;
  username?: string;
  accessToken?: string;
  personalToken?: string;
  /** User-entered host: connect to the address `pinOutbound` checked. */
  pinned?: boolean;
};

export function defaultConfluenceTarget(): ConfluenceTarget {
  const docs = config.confluence;
  return {
    baseUrl: docs.baseUrl,
    spaceKey: docs.spaceKey,
    username: docs.username,
    accessToken: docs.accessToken,
    personalToken: docs.personalToken,
  };
}

/** `username + token` is Basic; a lone token is a PAT (Bearer, or Basic when pre-encoded). */
export function confluenceTarget(
  conn: Pick<ConfluenceConnection, "baseUrl" | "spaceKey" | "username" | "token">,
  pinned: boolean,
): ConfluenceTarget {
  return {
    baseUrl: conn.baseUrl,
    spaceKey: conn.spaceKey,
    ...(conn.username && conn.token
      ? { username: conn.username, accessToken: conn.token }
      : conn.token
        ? { personalToken: conn.token }
        : {}),
    pinned,
  };
}

function baseUrl(target: ConfluenceTarget): string {
  const base = target.baseUrl.replace(/\/+$/, "");
  if (!base) {
    throw new Error("CONFLUENCE_BASE_URL is not set");
  }
  return base;
}

const MISSING_AUTH =
  "Missing Confluence credentials. Set CONFLUENCE_USERNAME + CONFLUENCE_ACCESS_TOKEN, or CONFLUENCE_PAT.";

export type ConfluenceAuthInput = {
  baseUrl?: string;
  personalToken?: string;
  username?: string;
  accessToken?: string;
};

function isAtlassianCloud(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    return host === "atlassian.net" || host.endsWith(".atlassian.net");
  } catch {
    return false;
  }
}

/**
 * A value that is already `base64(email:token)` is a Basic credential.
 * Sending it as Bearer is what Cloud answers with 403
 * "Current user not permitted to use Confluence".
 */
function basicFromEncodedCredential(token: string): string {
  if (!token || token.includes(".")) return "";
  let decoded = "";
  try {
    decoded = Buffer.from(token, "base64").toString("utf8");
  } catch {
    return "";
  }
  const canonical = Buffer.from(decoded, "utf8").toString("base64").replace(/=+$/, "");
  if (canonical !== token.replace(/=+$/, "")) return "";
  const colon = decoded.indexOf(":");
  if (colon <= 0) return "";
  const user = decoded.slice(0, colon);
  const secret = decoded.slice(colon + 1);
  if (!user.includes("@") || !secret) return "";
  return `Basic ${token}`;
}

/**
 * Cloud API tokens authenticate with Basic `email:token`. A Server/DC
 * personal access token authenticates with Bearer. Cloud rejects the API
 * token — and a pre-encoded Basic blob stored in `CONFLUENCE_PAT` — when
 * they are sent as Bearer.
 */
export function confluenceAuthorization(input: ConfluenceAuthInput): string {
  const personalToken = input.personalToken?.trim() ?? "";
  const username = input.username?.trim() ?? "";
  const accessToken = input.accessToken?.trim() ?? "";
  const basicFromUser =
    username && accessToken
      ? `Basic ${Buffer.from(`${username}:${accessToken}`).toString("base64")}`
      : "";
  const basicFromPat = basicFromEncodedCredential(personalToken);
  const basic = basicFromUser || basicFromPat;
  const bearer =
    personalToken && !basicFromPat ? `Bearer ${personalToken}` : "";
  const cloud = isAtlassianCloud(input.baseUrl ?? "");

  if (cloud && basic) return basic;
  if (!cloud && bearer) return bearer;
  if (basic) return basic;
  if (bearer) return bearer;
  throw new Error(MISSING_AUTH);
}

/** No credentials is anonymous access, which some spaces allow. */
function authHeader(target: ConfluenceTarget): string | undefined {
  const any = target.personalToken || (target.username && target.accessToken);
  return any ? confluenceAuthorization(target) : undefined;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function escapeCql(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/** Wrap a plain query as page CQL. A query that is already CQL is left as-is. */
export function confluenceCql(query: string, spaceKey = ""): string {
  const trimmed = query.trim();
  if (!trimmed) throw new Error("search_docs needs a query");
  if (/\b(type|space|text|title|label|ancestor|parent)\s*(=|~|!=)/i.test(trimmed)) {
    return trimmed;
  }
  const space = spaceKey.trim();
  const spaceClause = space ? `space = "${escapeCql(space)}" AND ` : "";
  return `type = page AND ${spaceClause}text ~ "${escapeCql(trimmed)}"`;
}

/** Accept a page id, a Confluence URL, or a title from search_docs. */
export function parsePageRef(raw: string): { id?: string; title?: string; kind?: "folder" } {
  const value = raw.trim();
  if (!value) {
    throw new Error("get_doc_page needs a page id or URL from search_docs");
  }
  const folder = value.match(/\/folders?\/(\d+)/i);
  if (folder?.[1]) return { id: folder[1], kind: "folder" };
  const pages = value.match(/\/pages\/(\d+)/);
  if (pages?.[1]) return { id: pages[1] };
  const query = value.match(/[?&]pageId=(\d+)/i);
  if (query?.[1]) return { id: query[1] };
  if (/^\d+$/.test(value)) return { id: value };
  const title = value.replace(/^\/+|\/+$/g, "");
  if (!title) {
    throw new Error("get_doc_page needs a page id or URL from search_docs");
  }
  return { title };
}

export function confluencePageUrl(siteBase: string, webui: string): string {
  if (/^https?:\/\//i.test(webui)) return webui;
  const base = siteBase.replace(/\/+$/, "");
  const path = webui.startsWith("/") ? webui : `/${webui}`;
  if (path.startsWith("/wiki/") || path === "/wiki") {
    return `${new URL(base).origin}${path}`;
  }
  return `${base}${path}`;
}

export function htmlToDocText(html: string): string {
  const text = convert(html, {
    wordwrap: false,
    selectors: [
      { selector: "a", options: { ignoreHref: false } },
      { selector: "img", format: "skip" },
    ],
  })
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!text) return "";
  if (text.length <= MAX_PAGE_CHARS) return text;
  return `${text.slice(0, MAX_PAGE_CHARS).trimEnd()}\n\n…(truncated)`;
}

function snippet(html: string): string {
  const text = htmlToDocText(html).replace(/\s+/g, " ").trim();
  if (text.length <= SNIPPET_CHARS) return text;
  return `${text.slice(0, SNIPPET_CHARS).trimEnd()}…`;
}

async function confluenceFetch(target: ConfluenceTarget, path: string): Promise<unknown> {
  const url = `${baseUrl(target)}${path}`;
  const authorization = authHeader(target);
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(authorization ? { Authorization: authorization } : {}),
  };

  const parsedUrl = new URL(url);
  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    throw new Error("Confluence URL must be http(s).");
  }
  const pin = await pinOutbound(parsedUrl.href, "confluence");
  const response = await requestText(parsedUrl.href, { headers, pin });
  const status = response.status;
  const text = response.body;

  let parsed: unknown = text;
  if (text) {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      parsed = text;
    }
  }
  if (status < 200 || status >= 300) {
    const detail =
      typeof parsed === "string"
        ? parsed.slice(0, 300)
        : JSON.stringify(parsed).slice(0, 300);
    throw new Error(`Confluence request failed (${status}): ${detail}`);
  }
  return parsed;
}

type PageContent = {
  id: string;
  title: string;
  space: string;
  url: string;
  body: string;
  type: string;
};

function pageFromContent(
  target: ConfluenceTarget,
  content: Record<string, unknown>,
): PageContent {
  const links = asRecord(content._links);
  const space = asRecord(content.space);
  const body = asRecord(content.body);
  const html =
    asString(asRecord(body.export_view).value) ||
    asString(asRecord(body.storage).value);
  const id = asString(content.id);
  const webui = asString(links.webui);
  return {
    id,
    title: asString(content.title) || id || "(untitled)",
    space: asString(space.key),
    url: webui ? confluencePageUrl(baseUrl(target), webui) : "",
    body: htmlToDocText(html) || "(page has no body)",
    type: asString(content.type),
  };
}

function formatPage(page: PageContent): string {
  const source = page.url || (page.id ? `id: ${page.id}` : page.title);
  const space = page.space ? `\nSpace: ${page.space}` : "";
  const id = page.id ? `\nid: ${page.id}` : "";
  return `# ${page.title}\n\nSource: ${source}${space}${id}\n\n${page.body}`;
}

export async function searchConfluenceDocs(
  target: ConfluenceTarget,
  query: string,
  limit: number,
): Promise<string> {
  const size = Math.min(10, Math.max(1, limit));
  const cql = confluenceCql(query, target.spaceKey ?? "");
  const payload = await confluenceFetch(
    target,
    `/rest/api/search?cql=${encodeURIComponent(cql)}&limit=${size}`,
  );
  const rows = Array.isArray(asRecord(payload).results)
    ? (asRecord(payload).results as unknown[])
    : [];

  const hits: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const item = asRecord(row);
    const content = asRecord(item.content);
    const type = asString(content.type) || asString(item.entityType);
    if (type && type !== "page" && type !== "content") continue;
    const id = asString(content.id);
    const title = asString(item.title) || asString(content.title) || id;
    const webui = asString(item.url) || asString(asRecord(content._links).webui);
    const key = id || webui || title;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const url = webui ? confluencePageUrl(baseUrl(target), webui) : "";
    const space = asString(asRecord(content.space).key);
    const blurb = snippet(asString(item.excerpt)) || "(no snippet — read the page)";
    hits.push(
      `${hits.length + 1}. ${title}\n` +
        `   id: ${id || "(see url)"}\n` +
        (space ? `   space: ${space}\n` : "") +
        (url ? `   url: ${url}\n` : "") +
        `   snippet: ${blurb}`,
    );
    if (hits.length >= size) break;
  }

  if (hits.length === 0) {
    return (
      "No matching Confluence pages. Try a more specific query, or pass CQL " +
      '(for example type=page AND text~"voting"). Then get_doc_page on the printed ids.'
    );
  }

  return (
    "Pass `id` (or `url`) to get_doc_page exactly as printed. " +
    "Read the page before answering — snippets are not the contract.\n\n" +
    hits.join("\n\n")
  );
}

const FOLDER_CHILD_LIMIT = 200;

function childUrl(target: ConfluenceTarget, type: string, id: string): string {
  const space = target.spaceKey?.trim();
  const base = baseUrl(target);
  if (!space || !id) return "";
  if (type === "folder") return `${base}/spaces/${encodeURIComponent(space)}/folder/${encodeURIComponent(id)}`;
  if (type === "page") return `${base}/spaces/${encodeURIComponent(space)}/pages/${encodeURIComponent(id)}`;
  return "";
}

function nextCursor(payload: Record<string, unknown>): string | undefined {
  const next = asString(asRecord(payload._links).next);
  if (!next) return undefined;
  try {
    return new URL(next, "https://example.invalid").searchParams.get("cursor") ?? undefined;
  } catch {
    return undefined;
  }
}

/** A folder has no body. List its children so the agent can open the pages inside. */
async function loadFolder(target: ConfluenceTarget, id: string): Promise<string> {
  const folder = asRecord(
    await confluenceFetch(target, `/api/v2/folders/${encodeURIComponent(id)}`),
  );
  const children: Record<string, unknown>[] = [];
  let cursor: string | undefined;
  let truncated = false;
  for (let hop = 0; hop < 8; hop++) {
    const query = new URLSearchParams({ limit: "50" });
    if (cursor) query.set("cursor", cursor);
    const payload = asRecord(
      await confluenceFetch(
        target,
        `/api/v2/folders/${encodeURIComponent(id)}/direct-children?${query}`,
      ),
    );
    const rows = Array.isArray(payload.results) ? payload.results : [];
    for (const row of rows) {
      if (children.length >= FOLDER_CHILD_LIMIT) {
        truncated = true;
        break;
      }
      children.push(asRecord(row));
    }
    if (truncated || children.length >= FOLDER_CHILD_LIMIT) {
      truncated = truncated || Boolean(nextCursor(payload));
      break;
    }
    cursor = nextCursor(payload);
    if (!cursor) break;
    if (hop === 7 && cursor) truncated = true;
  }

  const title = asString(folder.title) || id;
  const space = target.spaceKey?.trim() ?? "";
  const url = childUrl(target, "folder", id);
  const lines = children.map((child, index) => {
    const childId = asString(child.id);
    const type = asString(child.type) || "content";
    const childTitle = asString(child.title) || childId || "(untitled)";
    const href = childUrl(target, type, childId);
    return (
      `${index + 1}. ${childTitle}\n` +
      `   type: ${type}\n` +
      (childId ? `   id: ${childId}\n` : "") +
      (href ? `   url: ${href}\n` : "")
    ).trimEnd();
  });

  return (
    `# ${title}\n\n` +
    `Source: ${url || `id: ${id}`}` +
    (space ? `\nSpace: ${space}` : "") +
    `\nid: ${asString(folder.id) || id}` +
    `\nType: folder\n\n` +
    (lines.length === 0
      ? "This folder has no visible children."
      : `Children (${children.length}${truncated ? ", truncated" : ""}). ` +
        "Pass a child `id` or `url` to get_doc_page to read it.\n\n" +
        lines.join("\n\n"))
  );
}

function missingContent(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /Confluence request failed \((404|400)\)/.test(message);
}

async function loadPage(target: ConfluenceTarget, ref: string): Promise<PageContent> {
  const parsed = parsePageRef(ref);
  if (parsed.id) {
    const payload = await confluenceFetch(
      target,
      `/rest/api/content/${encodeURIComponent(parsed.id)}?expand=body.export_view,body.storage,space,version`,
    );
    return pageFromContent(target, asRecord(payload));
  }

  const title = parsed.title ?? ref;
  const space = target.spaceKey?.trim();
  const cql =
    `type = page AND ${space ? `space = "${escapeCql(space)}" AND ` : ""}` +
    `title = "${escapeCql(title)}"`;
  const payload = await confluenceFetch(
    target,
    `/rest/api/content/search?cql=${encodeURIComponent(cql)}&limit=1&expand=body.export_view,body.storage,space,version`,
  );
  const rows = Array.isArray(asRecord(payload).results)
    ? (asRecord(payload).results as unknown[])
    : [];
  const first = asRecord(rows[0]);
  if (!asString(first.id)) {
    throw new Error(`No Confluence page titled "${title}"`);
  }
  return pageFromContent(target, first);
}

export async function readConfluenceDocs(
  target: ConfluenceTarget,
  refs: string[],
): Promise<string> {
  const unique = [...new Set(refs.map((ref) => ref.trim()).filter(Boolean))];
  if (unique.length === 0) {
    throw new Error("get_doc_page needs at least one page id or URL from search_docs");
  }
  const pages = await Promise.all(
    unique.slice(0, 8).map(async (ref) => {
      const parsed = parsePageRef(ref);
      if (parsed.kind === "folder" && parsed.id) return loadFolder(target, parsed.id);
      try {
        const page = await loadPage(target, ref);
        if (page.type === "folder" && page.id) return loadFolder(target, page.id);
        return formatPage(page);
      } catch (err) {
        if (!parsed.id || !missingContent(err)) throw err;
        try {
          return await loadFolder(target, parsed.id);
        } catch {
          throw err;
        }
      }
    }),
  );
  return pages.join("\n\n---\n\n");
}

/**
 * Connection test: one search with `limit: 1`. Reports anonymous access
 * rather than failing when no token was entered.
 */
export async function testConfluence(target: ConfluenceTarget): Promise<string> {
  const anonymous = !authHeader(target);
  const space = target.spaceKey?.trim();
  const cql = space ? `type = page AND space = "${escapeCql(space)}"` : "type = page";
  const payload = await confluenceFetch(
    target,
    `/rest/api/search?cql=${encodeURIComponent(cql)}&limit=1`,
  );
  const size = asRecord(payload).totalSize;
  const pages = typeof size === "number" ? `${size} page(s) in the space` : "space reachable";
  return anonymous ? `${pages}, anonymous access` : pages;
}
