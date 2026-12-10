import type { NextFunction, Request, Response } from "express";
import { getSkill } from "../../internal/skill/service";

export const getSkillHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const data = await getSkill(req.userId, String(req.params.id));
    return res.json({ ok: true, data });
  } catch (err) {
    next(err);
  }
};
