import type { NextFunction, Request, Response } from "express";
import { getConnector } from "../../internal/connector/service";

export const getConnectorHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const data = await getConnector(String(req.params.id));
    return res.json({ ok: true, data });
  } catch (err) {
    next(err);
  }
};
