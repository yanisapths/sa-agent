import type { NextFunction, Request, Response } from "express";
import { listAgentSkills } from "../../internal/agent/service";

export const listAgentSkillsHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const data = await listAgentSkills(req.userId, String(req.params.agentId));
    return res.json({ ok: true, data });
  } catch (err) {
    next(err);
  }
};
