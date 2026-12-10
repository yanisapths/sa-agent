import type { NextFunction, Request, Response } from "express";
import { unassignSkill } from "../../internal/agent/service";

export const unassignSkillHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    await unassignSkill(req.userId, String(req.params.agentId), String(req.params.skillId));
    return res.status(204).send();
  } catch (err) {
    next(err);
  }
};
