import { Router } from "express";
import { requireAuth } from "../../middleware/requireAuth";
import { rateLimit } from "../../middleware/rateLimit";
import { soundHandler } from "./get";

const sounds = Router();

sounds.use(requireAuth);
sounds.use(rateLimit);

sounds.get("/pending", soundHandler("PENDING"));
sounds.get("/ready", soundHandler("READY"));

export { sounds };
