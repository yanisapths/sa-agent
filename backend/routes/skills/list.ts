import type { NextFunction, Request, Response } from "express";
import { queryNumber, queryString } from "../../internal/httpError";
import { listSkills } from "../../internal/skill/service";

export const listSkillsHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const search = queryString(req.query.search).trim() || undefined;
    const connectorId = queryString(req.query.connectorId).trim() || undefined;
    const limit = Math.min(Math.max(queryNumber(req.query.limit, 20), 1), 100);
    const offset = Math.max(queryNumber(req.query.offset, 0), 0);
    const result = await listSkills(req.userId, {
      search,
      connectorId,
      limit,
      offset,
    });
    return res.json({
      ok: true,
      data: result.data,
      total: result.total,
      limit: result.limit,
      offset: result.offset,
    });
  } catch (err) {
    next(err);
  }
};
