import type { NextFunction, Request, Response } from "express";
import { ensureDefaultChatAgent } from "../../internal/agent/service";

export const defaultAgentHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const data = await ensureDefaultChatAgent(req.userId);
    return res.json({ ok: true, data });
  } catch (err) {
    next(err);
  }
};
