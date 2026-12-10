import type { NextFunction, Request, Response } from "express";
import { createSkill, parseSkillCreate } from "../../internal/skill/service";

export const createSkillHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const input = parseSkillCreate(req.body);
    const data = await createSkill(req.userId, input);
    return res.status(201).json({ ok: true, data });
  } catch (err) {
    next(err);
  }
};
