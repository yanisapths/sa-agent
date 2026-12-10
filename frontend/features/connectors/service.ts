import { AGENT_API, authorizedFetch } from "@/lib/api";

import type { Connector, ConnectorApiResponse } from "./types";

async function connectorRequest<T>(
  path: string,
): Promise<Extract<ConnectorApiResponse<T>, { ok: true }>> {
  const res = await authorizedFetch(`${AGENT_API}/v1/connectors${path}`);
  let json: ConnectorApiResponse<T>;
  try {
    json = (await res.json()) as ConnectorApiResponse<T>;
  } catch {
    throw new Error(`Connector request failed (${res.status})`);
  }
  if (!json.ok) {
    throw new Error(json.error || `Connector request failed (${res.status})`);
  }
  return json;
}

export const connectorService = {
  list: async (opts: { limit?: number; offset?: number } = {}): Promise<{
    data: Connector[];
    total: number;
  }> => {
    const params = new URLSearchParams();
    if (opts.limit != null) params.set("limit", String(opts.limit));
    if (opts.offset != null) params.set("offset", String(opts.offset));
    const qs = params.toString();
    const json = await connectorRequest<Connector[]>(qs ? `/?${qs}` : "/");
    return { data: json.data, total: json.total ?? json.data.length };
  },

  get: async (id: string): Promise<Connector> => {
    const json = await connectorRequest<Connector>(`/${encodeURIComponent(id)}`);
    return json.data;
  },
};
