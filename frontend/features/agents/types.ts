export type Agent = {
  id: string;
  userId: string;
  name: string;
  kind: "chat";
  createdAt: string;
};

export type AgentSkill = {
  agentId: string;
  skillId: string;
  skillName: string;
  assignedAt: string;
};

type Ok<T> = { ok: true; data: T };
type Err = { ok: false; error: string };
export type AgentApiResponse<T> = Ok<T> | Err;
