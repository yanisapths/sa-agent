import type { NextFunction, Request, Response } from "express";
import { config } from "../config";
import { getSupabase } from "../database/supabase";
import { devTokenAllowed } from "../internal/deployment";

/** Ten hours. Supabase's free plan has no session time-box, so this is the only enforcement. */
export const REAUTH_AFTER_SECONDS = 10 * 60 * 60;

export const NOT_INVITED = "This email is not invited.";

export function bearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, token] = header.split(" ");
  if (!scheme || scheme.toLowerCase() !== "bearer" || !token) return null;
  return token;
}

/** Unix seconds of the newest `amr` entry, or null when the claim is missing or unusable. */
export function latestAmrTimestamp(token: string): number | null {
  const segment = token.split(".")[1];
  if (!segment) return null;
  try {
    const payload = JSON.parse(
      Buffer.from(segment, "base64url").toString("utf8"),
    ) as { amr?: unknown };
    if (!Array.isArray(payload.amr)) return null;
    let latest: number | null = null;
    for (const entry of payload.amr) {
      if (!entry || typeof entry !== "object") continue;
      const timestamp = (entry as { timestamp?: unknown }).timestamp;
      if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) continue;
      latest = latest === null ? timestamp : Math.max(latest, timestamp);
    }
    return latest;
  } catch {
    return null;
  }
}

export function reauthRequired(token: string, nowMs = Date.now()): boolean {
  const latest = latestAmrTimestamp(token);
  if (latest === null) return true;
  return Math.floor(nowMs / 1000) - latest > REAUTH_AFTER_SECONDS;
}

export type AuthUser = { id: string; email?: string | null };

export type GetAuthUser = (token: string) => Promise<AuthUser | null>;

/** True when the lowercased email has a row. Throw to fail closed. */
export type EmailAllowed = (email: string) => Promise<boolean>;

async function defaultGetAuthUser(token: string): Promise<AuthUser | null> {
  const { data, error } = await getSupabase().auth.getUser(token);
  if (error || !data.user) return null;
  return { id: data.user.id, email: data.user.email };
}

async function defaultEmailAllowed(email: string): Promise<boolean> {
  const { data, error } = await getSupabase()
    .from("allowed_emails")
    .select("email")
    .eq("email", email)
    .maybeSingle();
  if (error) throw error;
  return data != null;
}

function unauthorized(res: Response, reauth = false): void {
  if (reauth) res.setHeader("X-Reauth-Required", "true");
  res.status(401).json({ ok: false, error: "Unauthorized" });
}

function notInvited(res: Response): void {
  res.status(403).json({ ok: false, error: NOT_INVITED });
}

export function createRequireAuth(deps?: {
  getUser?: GetAuthUser;
  emailAllowed?: EmailAllowed;
  now?: () => number;
}) {
  const getUser = deps?.getUser ?? defaultGetAuthUser;
  const emailAllowed = deps?.emailAllowed ?? defaultEmailAllowed;
  const now = deps?.now ?? Date.now;

  return async function requireAuth(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const token = bearerToken(req.headers.authorization);
      if (!token) {
        unauthorized(res);
        return;
      }

      if (config.vault.devToken && token === config.vault.devToken) {
        if (!devTokenAllowed()) {
          unauthorized(res);
          return;
        }
        req.userId = config.vault.defaultUserId;
        next();
        return;
      }

      const user = await getUser(token);
      if (!user) {
        unauthorized(res);
        return;
      }

      if (reauthRequired(token, now())) {
        unauthorized(res, true);
        return;
      }

      const email = user.email?.trim().toLowerCase() ?? "";
      if (!email) {
        notInvited(res);
        return;
      }

      let allowed = false;
      try {
        allowed = await emailAllowed(email);
      } catch {
        notInvited(res);
        return;
      }
      if (!allowed) {
        notInvited(res);
        return;
      }

      req.userId = user.id;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export const requireAuth = createRequireAuth();
