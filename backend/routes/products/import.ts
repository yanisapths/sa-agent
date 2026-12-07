import type { NextFunction, Request, Response } from "express";
import { HttpError } from "../../internal/httpError";
import { importProfile, importProfileText } from "../../internal/product/service";

const MAX_PROFILE_CHARS = 256 * 1024;

export const importProductHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const raw = (req.body ?? {}) as Record<string, unknown>;
    if (typeof raw.profile === "string") {
      if (raw.profile.length > MAX_PROFILE_CHARS) {
        throw new HttpError(400, "profile is too large.");
      }
      return res.json({ ok: true, data: importProfileText(raw.profile) });
    }
    const folder = typeof raw.path === "string" ? raw.path.trim() : "";
    if (!folder) throw new HttpError(400, "path or profile is required.");
    return res.json({ ok: true, data: importProfile(folder) });
  } catch (err) {
    next(err);
  }
};
