import type { NextFunction, Request, Response } from "express";
import { config } from "../../config";
import { getSupabase } from "../../database/supabase";
import { devTokenAllowed } from "../../internal/deployment";
import { HttpError } from "../../internal/httpError";
import { bearerToken } from "../../middleware/requireAuth";

export type SignOutToken = (token: string) => Promise<void>;

async function defaultSignOut(token: string): Promise<void> {
  const { error } = await getSupabase().auth.admin.signOut(token, "local");
  if (error) throw new HttpError(500, error.message);
}

/**
 * `getSupabase().auth.getUser(token)` calls GoTrue `GET /user`.
 * `admin.signOut(token, "local")` posts `/logout?scope=local`, which deletes
 * that session. The next `getUser` fails on every instance because the check
 * is the Auth server, not a local JWT decode. No deny-list.
 */
export function createRevokeHandler(signOut: SignOutToken = defaultSignOut) {
  return async function revokeHandler(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const token = bearerToken(req.headers.authorization);
      if (!token) {
        res.status(401).json({ ok: false, error: "Unauthorized" });
        return;
      }
      if (
        config.vault.devToken &&
        token === config.vault.devToken &&
        devTokenAllowed()
      ) {
        res.json({ ok: true });
        return;
      }
      await signOut(token);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  };
}

export const revokeHandler = createRevokeHandler();
