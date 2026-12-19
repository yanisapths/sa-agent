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

type Ok<T> = { ok: true; data: T; total?: number; limit?: number; offset?: number };
type Err = { ok: false; error: string };
export type SkillApiResponse<T> = Ok<T> | Err;
