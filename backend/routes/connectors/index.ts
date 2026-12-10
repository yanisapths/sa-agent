import { Router } from "express";
import { requireAuth } from "../../middleware/requireAuth";
import { rateLimit } from "../../middleware/rateLimit";
import { getConnectorHandler } from "./get";
import { listConnectorsHandler } from "./list";

const connectors = Router();

connectors.use(requireAuth);
connectors.use(rateLimit);

connectors.get("/", listConnectorsHandler);
connectors.get("/:id", getConnectorHandler);

export { connectors };
