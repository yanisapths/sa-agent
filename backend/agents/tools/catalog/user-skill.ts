import { z } from "zod";
import { loadUserSkill } from "../core/user-skill";
import { defineTool } from "./types";

export const userSkillTools = [
  defineTool({
    name: "load_user_skill",
    description:
      "Load the full instructions for a skill by name (built-in or user-uploaded, e.g. system-impact-analysis). " +
      "Call when a request matches a skill in the [User skills] catalog and the human did not already slash-select it. " +
      "Do not invent skill contents — only use what this tool returns.",
    schema: z.object({
      name: z
        .string()
        .describe("Skill name / slash token without the leading slash, e.g. jira-helper"),
    }),
    surfaces: ["langchain"],
    invoke: ({ name }) => Promise.resolve(loadUserSkill(name)),
  }),
] as const;
