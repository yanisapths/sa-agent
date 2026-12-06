import { AGENT_API, authorizedFetch } from "@/lib/api";
import { canSendGateway, encodeGatewayHeader, loadGateway } from "./credential-store";
import { type GatewayModel, type GatewayQuota } from "./types";

interface GatewayEnvelope {
  ok: boolean;
  error?: string;
  models?: GatewayModel[];
  quota?: GatewayQuota;
}

async function gatewayRequest(path: string): Promise<GatewayEnvelope> {
  const record = await loadGateway();
  if (record.status !== "ready") throw new Error("Connect an AI provider key before chatting.");
  if (!canSendGateway(AGENT_API)) {
    throw new Error("Provider key not sent: the backend is not on localhost or HTTPS.");
  }
  const headers = new Headers();
  headers.set("X-SA-Gateway", encodeGatewayHeader(record.credential));
  const res = await authorizedFetch(`${AGENT_API}/v1/gateway${path}`, { headers });

  let json: GatewayEnvelope;
  try {
    json = (await res.json()) as GatewayEnvelope;
  } catch {
    throw new Error(`Gateway request failed (${res.status})`);
  }
  if (!json.ok) {
    throw new Error(json.error || `Gateway request failed (${res.status})`);
  }
  return json;
}

export const gatewayService = {
  listModels: async (): Promise<GatewayModel[]> => {
    return (await gatewayRequest("/models")).models ?? [];
  },

  getQuota: async (): Promise<GatewayQuota | null> => {
    return (await gatewayRequest("/quota")).quota ?? null;
  },
};
