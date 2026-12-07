import type { NextFunction, Request, Response } from "express";
import { settleFolderCall } from "../../internal/workspace/bridge";

/** The browser tab answering one folder request from its own chat stream. */
export const bridgeReplyHandler = (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    settleFolderCall(req.userId, String(req.params.bridgeId ?? ""), req.body);
    return res.json({ ok: true, data: null });
  } catch (err) {
    next(err);
  }
};
