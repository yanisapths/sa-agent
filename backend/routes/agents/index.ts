import { Router } from "express";
import { requireAuth } from "../../middleware/requireAuth";
import { rateLimit } from "../../middleware/rateLimit";
import { assignSkillsHandler } from "./assign-skills";
import { defaultAgentHandler } from "./default";
import { listAgentSkillsHandler } from "./list-skills";
import { unassignSkillHandler } from "./unassign-skill";

const agents = Router();

agents.use(requireAuth);
agents.use(rateLimit);

agents.get("/default", defaultAgentHandler);
agents.get("/:agentId/skills", listAgentSkillsHandler);
agents.post("/:agentId/skills", assignSkillsHandler);
agents.delete("/:agentId/skills/:skillId", unassignSkillHandler);

export { agents };
