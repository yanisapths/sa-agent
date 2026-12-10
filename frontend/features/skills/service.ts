import { AGENT_API, authorizedFetch } from "@/lib/api";

import type {
  Skill,
  SkillApiResponse,
  SkillCreateInput,
  SkillListResult,
  SkillMatch,
  SkillUpdateInput,
} from "./types";

async function skillRequest<T>(
  path: string,
  init?: RequestInit,
): Promise<Extract<SkillApiResponse<T>, { ok: true }>> {
  const headers = new Headers(init?.headers);
  if (!(init?.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await authorizedFetch(`${AGENT_API}/v1/skills${path}`, {
    ...init,
    headers,
  });

  if (res.status === 204) {
    return { ok: true, data: undefined as T };
  }

  let json: SkillApiResponse<T>;
  try {
    json = (await res.json()) as SkillApiResponse<T>;
  } catch {
    throw new Error(`Skill request failed (${res.status})`);
  }
  if (!json.ok) {
    throw new Error(json.error || `Skill request failed (${res.status})`);
  }
  return json;
}

export const skillService = {
  list: async (opts: {
    search?: string;
    connectorId?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<SkillListResult> => {
    const params = new URLSearchParams();
    if (opts.search?.trim()) params.set("search", opts.search.trim());
    if (opts.connectorId) params.set("connectorId", opts.connectorId);
    if (opts.limit != null) params.set("limit", String(opts.limit));
    if (opts.offset != null) params.set("offset", String(opts.offset));
    const qs = params.toString();
    const json = await skillRequest<Skill[]>(qs ? `/?${qs}` : "/");
    return {
      data: json.data,
      total: json.total ?? json.data.length,
      limit: json.limit ?? opts.limit ?? 20,
      offset: json.offset ?? opts.offset ?? 0,
    };
  },

  get: async (id: string): Promise<Skill> => {
    const json = await skillRequest<Skill>(`/${encodeURIComponent(id)}`);
    return json.data;
  },

  create: async (input: SkillCreateInput): Promise<Skill> => {
    const json = await skillRequest<Skill>("/", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return json.data;
  },

  update: async (id: string, input: SkillUpdateInput): Promise<Skill> => {
    const json = await skillRequest<Skill>(`/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(input),
    });
    return json.data;
  },

  delete: async (id: string): Promise<void> => {
    await skillRequest<undefined>(`/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  detect: async (input: {
    message: string;
    agentId: string;
    topK?: number;
  }): Promise<SkillMatch[]> => {
    const headers = new Headers({ "Content-Type": "application/json" });
    const res = await authorizedFetch(`${AGENT_API}/v1/chat/detect-skills`, {
      method: "POST",
      headers,
      body: JSON.stringify(input),
    });
    const json = (await res.json()) as SkillApiResponse<{ matches: SkillMatch[] }>;
    if (!json.ok) {
      throw new Error(json.error || `Detect failed (${res.status})`);
    }
    return json.data.matches;
  },
};
