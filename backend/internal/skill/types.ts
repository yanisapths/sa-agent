export type SkillRow = {
  id: string;
  user_id: string;
  name: string;
  description: string;
  prompt: string;
  created_at: string;
  updated_at: string;
};

export type Skill = {
  id: string;
  userId: string;
  name: string;
  description: string;
  prompt: string;
  connectorIds: string[];
  createdAt: string;
  updatedAt: string;
  /** Shipped with the agent — always assigned, not editable/deletable. */
  builtin?: boolean;
  /** Loaded from ~/.agents/skills or ~/.claude/skills — always assigned, not editable. */
  home?: boolean;
};

export type SkillCreateInput = {
  name: string;
  description: string;
  prompt: string;
  connectorIds?: string[];
};

export type SkillUpdateInput = {
  name?: string;
  description?: string;
  prompt?: string;
  connectorIds?: string[];
};

export type SkillListQuery = {
  search?: string;
  connectorId?: string;
  limit: number;
  offset: number;
};

export type SkillListResult = {
  data: Skill[];
  total: number;
  limit: number;
  offset: number;
};

export type SkillMatch = {
  skillId: string;
  skillName: string;
  score: number;
  reason: string;
};
