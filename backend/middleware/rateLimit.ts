import type { NextFunction, Request, Response } from "express";
import { getSupabase } from "../database/supabase";

export type RateLimitResult = {
  allowed: boolean;
  retryAfter: number;
};

export type RateLimitHit = (
  userId: string,
  limit: number,
  windowSeconds: number,
) => Promise<RateLimitResult>;

const LOG_INTERVAL_MS = 60_000;
let lastFailureLog = 0;

function logFailure(err: unknown): void {
  const now = Date.now();
  if (now - lastFailureLog < LOG_INTERVAL_MS) return;
  lastFailureLog = now;
  console.warn("Rate limit check failed; allowing the request.", err);
}

async function supabaseHit(
  userId: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  const { data, error } = await getSupabase().rpc("rate_limit_hit", {
    p_user_id: userId,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });
  if (error) throw error;

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row.allowed !== "boolean") {
    throw new Error("rate_limit_hit returned no row");
  }
  const retryAfter = Number(row.retry_after);
  return {
    allowed: row.allowed,
    retryAfter: Number.isFinite(retryAfter) && retryAfter > 0 ? Math.ceil(retryAfter) : 1,
  };
}

/**
 * Shared budget, checked after `requireAuth`. A missing user id does not
 * count and does not throw: the limiter must never run before auth. An RPC
 * failure is allowed through so a database blip does not take the API down.
 */
export function createRateLimit(opts: {
  limit: number;
  windowSeconds: number;
  hit?: RateLimitHit;
}) {
  const hit = opts.hit ?? supabaseHit;

  return async function rateLimit(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    if (!req.userId) {
      next();
      return;
    }

    try {
      const result = await hit(req.userId, opts.limit, opts.windowSeconds);
      if (!result.allowed) {
        res.setHeader("Retry-After", String(result.retryAfter));
        res.status(429).json({ ok: false, error: "Too many requests" });
        return;
      }
      next();
    } catch (err) {
      logFailure(err);
      next();
    }
  };
}

/**
 * One shared budget per user across authenticated routes.
 * 50/min was too tight: mount loads plus typing (`detect-skills` every
 * ~350ms) burned the window during normal chat use.
 */
export const rateLimit = createRateLimit({ limit: 300, windowSeconds: 60 });
