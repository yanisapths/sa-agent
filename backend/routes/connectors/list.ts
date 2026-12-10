import type { NextFunction, Request, Response } from "express";
import { queryNumber } from "../../internal/httpError";
import { listConnectors } from "../../internal/connector/service";

export const listConnectorsHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const limit = Math.min(Math.max(queryNumber(req.query.limit, 50), 1), 100);
    const offset = Math.max(queryNumber(req.query.offset, 0), 0);
    const result = await listConnectors(limit, offset);
    return res.json({
      ok: true,
      data: result.data,
      total: result.total,
    });
  } catch (err) {
    next(err);
  }
};
