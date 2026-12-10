import { AGENT_API, authorizedFetch } from "@/lib/api";

import type { Agent, AgentApiResponse, AgentSkill } from "./types";

async function agentRequest<T>(
  path: string,
  init?: RequestInit,
): Promise<Extract<AgentApiResponse<T>, { ok: true }>> {
  const headers = new Headers(init?.headers);
  if (!headers.has("Content-Type") && init?.body) {
    headers.set("Content-Type", "application/json");
  }

  const res = await authorizedFetch(`${AGENT_API}/v1/agents${path}`, {
    ...init,
    headers,
  });

  if (res.status === 204) {
    return { ok: true, data: undefined as T };
  }

  let json: AgentApiResponse<T>;
  try {
    json = (await res.json()) as AgentApiResponse<T>;
  } catch {
    throw new Error(`Agent request failed (${res.status})`);
  }
  if (!json.ok) {
    throw new Error(json.error || `Agent request failed (${res.status})`);
  }
  return json;
}

export const agentService = {
  getDefault: async (): Promise<Agent> => {
    const json = await agentRequest<Agent>("/default");
    return json.data;
  },

  listSkills: async (agentId: string): Promise<AgentSkill[]> => {
    const json = await agentRequest<AgentSkill[]>(
      `/${encodeURIComponent(agentId)}/skills`,
    );
    return json.data;
  },

  assignSkills: async (agentId: string, skillIds: string[]): Promise<AgentSkill[]> => {
    const json = await agentRequest<AgentSkill[]>(
      `/${encodeURIComponent(agentId)}/skills`,
      {
        method: "POST",
        body: JSON.stringify({ skillIds }),
      },
    );
    return json.data;
  },

  unassignSkill: async (agentId: string, skillId: string): Promise<void> => {
    await agentRequest<undefined>(
      `/${encodeURIComponent(agentId)}/skills/${encodeURIComponent(skillId)}`,
      { method: "DELETE" },
    );
  },
};
