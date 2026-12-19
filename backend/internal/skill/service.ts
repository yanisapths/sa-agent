import { getSupabase } from "../../database/supabase";
import { HttpError, throwIfError } from "../httpError";
import { isBuiltinSkillId, isBuiltinSkillName, mergeWithBuiltinSkills } from "./builtin";
import { findHomeSkill, isHomeSkillId, mergeWithHomeSkills } from "./home";
import { parseOr422, skillCreateSchema, skillUpdateSchema } from "./schema";
import type {
  Skill,
  SkillCreateInput,
  SkillListQuery,
  SkillListResult,
  SkillRow,
  SkillUpdateInput,
} from "./types";

const TABLE = "skills";
const LINKS = "skill_connectors";

function newId(): string {
  return `skl_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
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
      "Skill tables are missing. Run backend/sql/skills.sql in the Supabase SQL editor.",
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

function toSkill(row: SkillRow, connectorIds: string[]): Skill {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    description: row.description,
    prompt: row.prompt,
    connectorIds,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    builtin: false,
  };
}

async function connectorIdsFor(skillIds: string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (skillIds.length === 0) return map;
  const { data, error } = await getSupabase()
    .from(LINKS)
    .select("skill_id, connector_id")
    .in("skill_id", skillIds);
  throwIfMissing(error);
  for (const row of (data ?? []) as { skill_id: string; connector_id: string }[]) {
    const list = map.get(row.skill_id) ?? [];
    list.push(row.connector_id);
    map.set(row.skill_id, list);
  }
  return map;
}

async function assertConnectorsExist(ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const unique = [...new Set(ids)];
  const { data, error } = await getSupabase()
    .from("connectors")
    .select("id")
    .in("id", unique);
  throwIfMissing(error);
  const found = new Set(((data ?? []) as { id: string }[]).map((row) => row.id));
  const missing = unique.filter((id) => !found.has(id));
  if (missing.length > 0) {
    throw new HttpError(422, `Unknown connectorIds: ${missing.join(", ")}`);
  }
}

async function replaceConnectorLinks(skillId: string, connectorIds: readonly string[]): Promise<void> {
  const supabase = getSupabase();
  const { error: delError } = await supabase.from(LINKS).delete().eq("skill_id", skillId);
  throwIfMissing(delError);
  if (connectorIds.length === 0) return;
  const rows = connectorIds.map((connectorId) => ({
    skill_id: skillId,
    connector_id: connectorId,
  }));
  const { error } = await supabase.from(LINKS).insert(rows);
  throwIfMissing(error);
}

export function parseSkillCreate(body: unknown): SkillCreateInput {
  return parseOr422(skillCreateSchema, body);
}

export function parseSkillUpdate(body: unknown): SkillUpdateInput {
  return parseOr422(skillUpdateSchema, body);
}

export async function createSkill(userId: string, input: SkillCreateInput): Promise<Skill> {
  if (isBuiltinSkillName(input.name)) {
    throw new HttpError(409, `Skill name "${input.name}" is reserved for a built-in skill`);
  }
  const connectorIds = input.connectorIds ?? [];
  await assertConnectorsExist(connectorIds);

  const now = new Date().toISOString();
  const row: SkillRow = {
    id: newId(),
    user_id: userId,
    name: input.name,
    description: input.description,
    prompt: input.prompt,
    created_at: now,
    updated_at: now,
  };

  const { data, error } = await getSupabase().from(TABLE).insert(row).select("*").single();
  if (isUniqueViolation(error)) {
    throw new HttpError(409, "Skill name already exists for this user");
  }
  throwIfMissing(error);
  const saved = data as SkillRow;
  await replaceConnectorLinks(saved.id, connectorIds);
  return toSkill(saved, connectorIds);
}

export async function listSkills(userId: string, query: SkillListQuery): Promise<SkillListResult> {
  const supabase = getSupabase();
  let skillIdsFilter: string[] | undefined;

  if (query.connectorId) {
    const { data: links, error: linkError } = await supabase
      .from(LINKS)
      .select("skill_id")
      .eq("connector_id", query.connectorId);
    throwIfMissing(linkError);
    skillIdsFilter = ((links ?? []) as { skill_id: string }[]).map((row) => row.skill_id);
    if (skillIdsFilter.length === 0) {
      return { data: [], total: 0, limit: query.limit, offset: query.offset };
    }
  }

  let countQuery = supabase
    .from(TABLE)
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId);
  let listQuery = supabase
    .from(TABLE)
    .select("*")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .range(query.offset, query.offset + query.limit - 1);

  if (skillIdsFilter) {
    countQuery = countQuery.in("id", skillIdsFilter);
    listQuery = listQuery.in("id", skillIdsFilter);
  }

  if (query.search?.trim()) {
    const q = `%${query.search.trim()}%`;
    countQuery = countQuery.or(`name.ilike.${q},description.ilike.${q}`);
    listQuery = listQuery.or(`name.ilike.${q},description.ilike.${q}`);
  }

  let count = 0;
  let userSkills: Skill[] = [];
  try {
    const [{ count: counted, error: countError }, { data, error }] = await Promise.all([
      countQuery,
      listQuery,
    ]);
    throwIfMissing(countError);
    throwIfMissing(error);
    count = counted ?? 0;
    const rows = (data ?? []) as SkillRow[];
    const links = await connectorIdsFor(rows.map((row) => row.id));
    userSkills = rows.map((row) => toSkill(row, links.get(row.id) ?? []));
  } catch (err) {
    // Home skills still list when the upload tables have not been migrated.
    if (!(err instanceof HttpError && err.status === 503)) throw err;
  }
  // Built-ins and home skills are always listed (offset 0 page). Search applies to the merge.
  if (query.offset > 0 || query.connectorId) {
    return {
      data: userSkills,
      total: count,
      limit: query.limit,
      offset: query.offset,
    };
  }
  let merged = mergeWithHomeSkills(userId, mergeWithBuiltinSkills(userId, userSkills));
  if (query.search?.trim()) {
    const q = query.search.trim().toLowerCase();
    merged = merged.filter(
      (skill) =>
        skill.name.toLowerCase().includes(q) ||
        skill.description.toLowerCase().includes(q),
    );
  }
  const extraCount = merged.filter((skill) => skill.builtin || skill.home).length;
  return {
    data: merged.slice(0, query.limit),
    total: count + extraCount,
    limit: query.limit,
    offset: query.offset,
  };
}

export async function getSkill(userId: string, skillId: string): Promise<Skill> {
  if (isBuiltinSkillId(skillId)) {
    const match = mergeWithBuiltinSkills(userId, []).find((skill) => skill.id === skillId);
    if (!match) throw new HttpError(404, "Skill not found");
    return match;
  }
  if (isHomeSkillId(skillId)) {
    const match = findHomeSkill(userId, skillId);
    if (!match) throw new HttpError(404, "Skill not found");
    return match;
  }
  const { data, error } = await getSupabase()
    .from(TABLE)
    .select("*")
    .eq("id", skillId)
    .eq("user_id", userId)
    .maybeSingle();
  throwIfMissing(error);
  if (!data) throw new HttpError(404, "Skill not found");
  const row = data as SkillRow;
  const links = await connectorIdsFor([row.id]);
  return toSkill(row, links.get(row.id) ?? []);
}

export async function getSkillByName(userId: string, name: string): Promise<Skill | undefined> {
  if (isBuiltinSkillName(name)) {
    return mergeWithBuiltinSkills(userId, []).find((skill) => skill.name === name);
  }
  try {
    const uploaded = await getUploadedSkillByName(userId, name);
    if (uploaded) return uploaded;
  } catch (err) {
    if (!(err instanceof HttpError && err.status === 503)) throw err;
  }
  return findHomeSkill(userId, name);
}

async function getUploadedSkillByName(userId: string, name: string): Promise<Skill | undefined> {
  const { data, error } = await getSupabase()
    .from(TABLE)
    .select("*")
    .eq("user_id", userId)
    .eq("name", name)
    .maybeSingle();
  throwIfMissing(error);
  if (!data) return undefined;
  const row = data as SkillRow;
  const links = await connectorIdsFor([row.id]);
  return toSkill(row, links.get(row.id) ?? []);
}

export async function updateSkill(
  userId: string,
  skillId: string,
  input: SkillUpdateInput,
): Promise<Skill> {
  if (isBuiltinSkillId(skillId)) {
    throw new HttpError(403, "Built-in skills cannot be edited");
  }
  if (isHomeSkillId(skillId)) {
    throw new HttpError(403, "Home skills cannot be edited");
  }
  await getSkill(userId, skillId);

  if (input.connectorIds) {
    await assertConnectorsExist(input.connectorIds);
  }

  const patch: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (input.name !== undefined) {
    if (isBuiltinSkillName(input.name)) {
      throw new HttpError(409, `Skill name "${input.name}" is reserved for a built-in skill`);
    }
    patch.name = input.name;
  }
  if (input.description !== undefined) patch.description = input.description;
  if (input.prompt !== undefined) patch.prompt = input.prompt;

  const { data, error } = await getSupabase()
    .from(TABLE)
    .update(patch)
    .eq("id", skillId)
    .eq("user_id", userId)
    .select("*")
    .single();
  if (isUniqueViolation(error)) {
    throw new HttpError(409, "Skill name already exists for this user");
  }
  throwIfMissing(error);

  if (input.connectorIds) {
    await replaceConnectorLinks(skillId, input.connectorIds);
  }

  const row = data as SkillRow;
  const links = await connectorIdsFor([row.id]);
  return toSkill(row, links.get(row.id) ?? []);
}

export async function deleteSkill(userId: string, skillId: string): Promise<void> {
  if (isBuiltinSkillId(skillId)) {
    throw new HttpError(403, "Built-in skills cannot be deleted");
  }
  if (isHomeSkillId(skillId)) {
    throw new HttpError(403, "Home skills cannot be deleted");
  }
  const { data, error } = await getSupabase()
    .from(TABLE)
    .delete()
    .eq("id", skillId)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();
  throwIfMissing(error);
  if (!data) throw new HttpError(404, "Skill not found");
}

/** Skills owned by the user with the given ids (partial ownership check). */
export async function skillsOwnedBy(
  userId: string,
  skillIds: readonly string[],
): Promise<Skill[]> {
  if (skillIds.length === 0) return [];
  const unique = [...new Set(skillIds)];
  const { data, error } = await getSupabase()
    .from(TABLE)
    .select("*")
    .eq("user_id", userId)
    .in("id", unique);
  throwIfMissing(error);
  const rows = (data ?? []) as SkillRow[];
  const links = await connectorIdsFor(rows.map((row) => row.id));
  return rows.map((row) => toSkill(row, links.get(row.id) ?? []));
}
