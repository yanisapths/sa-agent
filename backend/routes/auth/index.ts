import { Router } from "express";
import { rateLimit } from "../../middleware/rateLimit";
import { requireAuth } from "../../middleware/requireAuth";
import { revokeHandler } from "./revoke";

const auth = Router();

auth.use(requireAuth);
auth.use(rateLimit);
auth.post("/revoke", revokeHandler);

export { auth };
