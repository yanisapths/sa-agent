import { Router } from "express";
import { requireAuth } from "../../middleware/requireAuth";
import { rateLimit } from "../../middleware/rateLimit";
import { createSkillHandler } from "./create";
import { deleteSkillHandler } from "./delete";
import { getSkillHandler } from "./get";
import { listSkillsHandler } from "./list";
import { updateSkillHandler } from "./update";

const skills = Router();

skills.use(requireAuth);
skills.use(rateLimit);

skills.get("/", listSkillsHandler);
skills.post("/", createSkillHandler);
skills.get("/:id", getSkillHandler);
skills.put("/:id", updateSkillHandler);
skills.delete("/:id", deleteSkillHandler);

export { skills };
