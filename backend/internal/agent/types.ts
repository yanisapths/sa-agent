export type AgentRow = {
  id: string;
  user_id: string;
  name: string;
  kind: "chat";
  created_at: string;
};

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
