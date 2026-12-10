import type { NextFunction, Request, Response } from "express";
import { listAssignedSkills } from "../../internal/agent/service";
import { detectSkills } from "../../internal/skill/detect";
import { parseOr422, skillDetectSchema } from "../../internal/skill/schema";

export const detectSkillsHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const input = parseOr422(skillDetectSchema, req.body);
    const skills = await listAssignedSkills(req.userId, input.agentId);
    const matches = detectSkills(input.message, skills, input.topK);
    return res.json({ ok: true, data: { matches } });
  } catch (err) {
    next(err);
  }
};
