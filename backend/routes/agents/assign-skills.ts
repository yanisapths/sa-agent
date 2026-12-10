import type { NextFunction, Request, Response } from "express";
import { assignSkillsToAgent, parseAssignSkills } from "../../internal/agent/service";

export const assignSkillsHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { skillIds } = parseAssignSkills(req.body);
    const data = await assignSkillsToAgent(req.userId, String(req.params.agentId), skillIds);
    return res.status(201).json({ ok: true, data });
  } catch (err) {
    next(err);
  }
};
