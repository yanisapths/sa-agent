import { Router, type NextFunction, type Request, type Response } from "express";
import { requireAuth } from "../../middleware/requireAuth";
import { queryString } from "../../internal/httpError";
import {
  createFeature,
  getFeature,
  listFeatures,
  recordGate,
  updateFeature,
} from "../../internal/metrics/service";
import { assertProductOwner } from "../../internal/product/service";
import { parseFeatureInput, parseFeatureKey, parseGate } from "./parse";

type Handler = (req: Request, res: Response) => Promise<unknown>;

function handle(fn: Handler) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      await fn(req, res);
    } catch (err) {
      next(err);
    }
  };
}

function body(req: Request): Record<string, unknown> {
  return (req.body ?? {}) as Record<string, unknown>;
}

function productIdOf(value: unknown): string | undefined {
  const raw = typeof value === "string" ? value : queryString(value);
  return raw.trim() || undefined;
}

const features = Router();

features.use(requireAuth);

features.get(
  "/",
  handle(async (req, res) => {
    const productId = productIdOf(req.query.productId);
    await assertProductOwner(req.userId, productId);
    res.json({ ok: true, data: await listFeatures(req.userId as string, productId) });
  }),
);

features.post(
  "/",
  handle(async (req, res) => {
    const raw = body(req);
    const productId = productIdOf(raw.productId);
    await assertProductOwner(req.userId, productId);
    const data = await createFeature(req.userId as string, {
      ...parseFeatureInput(raw),
      featureKey: parseFeatureKey(raw),
      productId,
    });
    res.status(201).json({ ok: true, data });
  }),
);

features.get(
  "/:featureId",
  handle(async (req, res) => {
    const data = await getFeature(req.userId as string, queryString(req.params.featureId));
    res.json({ ok: true, data });
  }),
);

features.patch(
  "/:featureId",
  handle(async (req, res) => {
    const data = await updateFeature(
      req.userId as string,
      queryString(req.params.featureId),
      parseFeatureInput(body(req)),
    );
    res.json({ ok: true, data });
  }),
);

features.post(
  "/:featureId/gates",
  handle(async (req, res) => {
    const data = await recordGate(
      req.userId as string,
      queryString(req.params.featureId),
      parseGate(body(req)),
    );
    res.status(201).json({ ok: true, data });
  }),
);

export { features };
