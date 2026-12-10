import type { NextFunction, Request, Response } from "express";
import { deleteSkill } from "../../internal/skill/service";

export const deleteSkillHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    await deleteSkill(req.userId, String(req.params.id));
    return res.status(204).send();
  } catch (err) {
    next(err);
  }
};
