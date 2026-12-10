import { getSupabase } from "../../database/supabase";
import { HttpError, throwIfError } from "../httpError";
import type { Connector, ConnectorListResult, ConnectorRow } from "./types";

const TABLE = "connectors";

function isMissingTable(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) return false;
  const code = (error as { code?: string }).code;
  return code === "PGRST205" || code === "42P01" || code === "PGRST204" || code === "42703";
}

function throwIfMissing(error: unknown): void {
  if (isMissingTable(error)) {
    throw new HttpError(
      503,
      "Connector tables are missing. Run backend/sql/skills.sql in the Supabase SQL editor.",
    );
  }
  throwIfError(error);
}

function toConnector(row: ConnectorRow): Connector {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    icon: row.icon,
    isUserAddable: row.is_user_addable,
    configSchema: row.config_schema ?? {},
    createdAt: row.created_at,
  };
}

export async function listConnectors(
  limit = 50,
  offset = 0,
): Promise<ConnectorListResult> {
  const supabase = getSupabase();
  const [{ count, error: countError }, { data, error }] = await Promise.all([
    supabase.from(TABLE).select("id", { count: "exact", head: true }),
    supabase
      .from(TABLE)
      .select("*")
      .order("name", { ascending: true })
      .range(offset, offset + limit - 1),
  ]);
  throwIfMissing(countError);
  throwIfMissing(error);
  return {
    data: ((data ?? []) as ConnectorRow[]).map(toConnector),
    total: count ?? 0,
  };
}

export async function getConnector(id: string): Promise<Connector> {
  const { data, error } = await getSupabase()
    .from(TABLE)
    .select("*")
    .eq("id", id)
    .maybeSingle();
  throwIfMissing(error);
  if (!data) throw new HttpError(404, "Connector not found");
  return toConnector(data as ConnectorRow);
}
