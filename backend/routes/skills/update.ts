import type { NextFunction, Request, Response } from "express";
import { parseSkillUpdate, updateSkill } from "../../internal/skill/service";

export const updateSkillHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const input = parseSkillUpdate(req.body);
    const data = await updateSkill(req.userId, String(req.params.id), input);
    return res.json({ ok: true, data });
  } catch (err) {
    next(err);
  }
};
