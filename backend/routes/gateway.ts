import { Router, type NextFunction, type Request, type Response } from "express";
import { chatModels } from "../internal/gateway/models";
import { fetchQuota } from "../internal/gateway/quota";
import { GATEWAY_HEADER, parseGatewayHeader } from "../internal/gateway/credential";
import { requireAuth } from "../middleware/requireAuth";
import { rateLimit } from "../middleware/rateLimit";

/**
 * What the GUI needs to know about the gateway itself: which models this
 * virtual key can reach, and what it has spent against its budget.
 *
 * Both require a bearer token. Quota exposes the key's budget and spend, and
 * the model list is the same surface the chat GUI uses after sign-in.
 */

async function modelsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const cred = await parseGatewayHeader(req.headers[GATEWAY_HEADER]);
    res.json({ ok: true, models: await chatModels(cred) });
  } catch (err) {
    next(err);
  }
}

async function quotaHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const cred = await parseGatewayHeader(req.headers[GATEWAY_HEADER]);
    if (cred.provider !== "bifrost") {
      res.json({ ok: true, quota: null });
      return;
    }
    res.json({ ok: true, quota: await fetchQuota(cred) });
  } catch (err) {
    next(err);
  }
}

const gateway = Router();
gateway.get("/models", requireAuth, rateLimit, modelsHandler);
gateway.get("/quota", requireAuth, rateLimit, quotaHandler);

export { gateway };
