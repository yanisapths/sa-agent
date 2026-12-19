import { z } from "zod";
import { getSupabase } from "../../database/supabase";
import { HttpError, throwIfError } from "../httpError";
import {
  isBuiltinSkillId,
  listBuiltinSkills,
  mergeWithBuiltinSkills,
} from "../skill/builtin";
import { isHomeSkillId, listHomeSkills, mergeWithHomeSkills } from "../skill/home";
import { parseOr422 } from "../skill/schema";
import { getSkill, skillsOwnedBy } from "../skill/service";
import type { Skill } from "../skill/types";
import type { Agent, AgentRow, AgentSkill } from "./types";

const AGENTS = "agents";
const ASSIGN = "agent_skills";

function newId(): string {
  return `agt_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
}

function isMissingTable(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) return false;
  const code = (error as { code?: string }).code;
  return code === "PGRST205" || code === "42P01" || code === "PGRST204" || code === "42703";
}

function throwIfMissing(error: unknown): void {
  if (isMissingTable(error)) {
    throw new HttpError(
      503,
      "Agent tables are missing. Run backend/sql/skills.sql in the Supabase SQL editor.",
    );
  }
  throwIfError(error);
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: string }).code === "23505"
  );
}

function toAgent(row: AgentRow): Agent {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    kind: row.kind,
    createdAt: row.created_at,
  };
}

export const assignSkillsSchema = z.object({
  skillIds: z.array(z.string().trim().min(1)).min(1, "skillIds must be non-empty"),
});

export function parseAssignSkills(body: unknown): { skillIds: string[] } {
  return parseOr422(assignSkillsSchema, body);
}

/** Idempotent: one chat agent per user. */
export async function ensureDefaultChatAgent(userId: string): Promise<Agent> {
  const supabase = getSupabase();
  const { data: existing, error: readError } = await supabase
    .from(AGENTS)
    .select("*")
    .eq("user_id", userId)
    .eq("kind", "chat")
    .maybeSingle();
  throwIfMissing(readError);
  if (existing) return toAgent(existing as AgentRow);

  const row: AgentRow = {
    id: newId(),
    user_id: userId,
    name: "Chat Assistant",
    kind: "chat",
    created_at: new Date().toISOString(),
  };

  const { data, error } = await supabase.from(AGENTS).insert(row).select("*").single();
  if (isUniqueViolation(error)) {
    const { data: raced, error: racedError } = await supabase
      .from(AGENTS)
      .select("*")
      .eq("user_id", userId)
      .eq("kind", "chat")
      .single();
    throwIfMissing(racedError);
    return toAgent(raced as AgentRow);
  }
  throwIfMissing(error);
  return toAgent(data as AgentRow);
}

export async function getOwnedAgent(userId: string, agentId: string): Promise<Agent> {
  const { data, error } = await getSupabase()
    .from(AGENTS)
    .select("*")
    .eq("id", agentId)
    .eq("user_id", userId)
    .maybeSingle();
  throwIfMissing(error);
  if (!data) throw new HttpError(404, "Agent not found");
  return toAgent(data as AgentRow);
}

export async function assignSkillsToAgent(
  userId: string,
  agentId: string,
  skillIds: readonly string[],
): Promise<AgentSkill[]> {
  await getOwnedAgent(userId, agentId);

  const unique = [...new Set(skillIds)];
  const lockedIds = unique.filter((id) => isBuiltinSkillId(id) || isHomeSkillId(id));
  const userIds = unique.filter((id) => !isBuiltinSkillId(id) && !isHomeSkillId(id));
  // Built-ins and home skills are always assigned; ignore them in the upsert.
  if (userIds.length === 0) {
    if (lockedIds.length === 0) {
      throw new HttpError(422, "skillIds must be non-empty");
    }
    return listAgentSkills(userId, agentId);
  }
  const owned = await skillsOwnedBy(userId, userIds);
  if (owned.length !== userIds.length) {
    throw new HttpError(403, "User does not own one or more of the requested skills");
  }

  const now = new Date().toISOString();
  const rows = userIds.map((skillId) => ({
    agent_id: agentId,
    skill_id: skillId,
    assigned_at: now,
  }));

  const { error } = await getSupabase()
    .from(ASSIGN)
    .upsert(rows, { onConflict: "agent_id,skill_id" });
  throwIfMissing(error);

  return listAgentSkills(userId, agentId);
}

export async function listAgentSkills(userId: string, agentId: string): Promise<AgentSkill[]> {
  await getOwnedAgent(userId, agentId);

  let data: unknown[] | null = [];
  try {
    const listed = await getSupabase()
      .from(ASSIGN)
      .select("agent_id, skill_id, assigned_at, skills(name)")
      .eq("agent_id", agentId)
      .order("assigned_at", { ascending: false });
    throwIfMissing(listed.error);
    data = listed.data;
  } catch (err) {
    if (!(err instanceof HttpError && err.status === 503)) throw err;
  }

  const builtinNames = new Set(listBuiltinSkills(userId).map((skill) => skill.name));
  const userRows = ((data ?? []) as {
    agent_id: string;
    skill_id: string;
    assigned_at: string;
    skills: { name: string } | { name: string }[] | null;
  }[])
    .map((row) => {
      const skill = Array.isArray(row.skills) ? row.skills[0] : row.skills;
      return {
        agentId: row.agent_id,
        skillId: row.skill_id,
        skillName: skill?.name ?? "",
        assignedAt: row.assigned_at,
      };
    })
    .filter((row) => !builtinNames.has(row.skillName));

  const builtinRows: AgentSkill[] = listBuiltinSkills(userId).map((skill) => ({
    agentId,
    skillId: skill.id,
    skillName: skill.name,
    assignedAt: skill.createdAt,
  }));
  const homeRows: AgentSkill[] = listHomeSkills(userId)
    .filter((skill) => !userRows.some((row) => row.skillName === skill.name))
    .map((skill) => ({
      agentId,
      skillId: skill.id,
      skillName: skill.name,
      assignedAt: skill.createdAt,
    }));

  return [...builtinRows, ...homeRows, ...userRows];
}

export async function unassignSkill(
  userId: string,
  agentId: string,
  skillId: string,
): Promise<void> {
  if (isBuiltinSkillId(skillId)) {
    throw new HttpError(403, "Built-in skills cannot be unassigned");
  }
  if (isHomeSkillId(skillId)) {
    throw new HttpError(403, "Home skills cannot be unassigned");
  }
  await getOwnedAgent(userId, agentId);
  const { data, error } = await getSupabase()
    .from(ASSIGN)
    .delete()
    .eq("agent_id", agentId)
    .eq("skill_id", skillId)
    .select("skill_id")
    .maybeSingle();
  throwIfMissing(error);
  if (!data) throw new HttpError(404, "Assignment not found");
}

function lockedAssignedSkills(userId: string): Skill[] {
  return mergeWithHomeSkills(userId, listBuiltinSkills(userId));
}

/** Full skill records assigned to the agent (for chat + detect). Includes built-ins and home skills. */
export async function listAssignedSkills(userId: string, agentId: string): Promise<Skill[]> {
  try {
    const assignments = await listAgentSkills(userId, agentId);
    const userIds = assignments
      .map((row) => row.skillId)
      .filter((id) => !isBuiltinSkillId(id) && !isHomeSkillId(id));
    const owned = userIds.length === 0 ? [] : await skillsOwnedBy(userId, userIds);
    return mergeWithHomeSkills(userId, mergeWithBuiltinSkills(userId, owned));
  } catch (err) {
    if (!(err instanceof HttpError && err.status === 503)) throw err;
    return lockedAssignedSkills(userId);
  }
}

/**
 * Resolve a skill by name or id that is assigned to the agent.
 * Throws 400 when missing or not assigned.
 */
export async function resolveAssignedSkill(
  userId: string,
  agentId: string,
  skillRef: string,
): Promise<Skill> {
  const assigned = await listAssignedSkills(userId, agentId);
  const match =
    assigned.find((skill) => skill.id === skillRef || skill.name === skillRef) ??
    undefined;
  if (!match) {
    // Distinguish unknown vs unassigned for clearer errors.
    try {
      if (skillRef.startsWith("skl_")) {
        await getSkill(userId, skillRef);
      }
    } catch {
      /* fall through */
    }
    throw new HttpError(400, `Skill "${skillRef}" is not assigned to this agent.`);
  }
  return match;
}
