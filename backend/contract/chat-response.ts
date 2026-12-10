import { z } from "zod";

export const chatResponseSchema = z.object({
  code: z.number().int(),
  status: z.string(),
  content: z.string(),
});

export type ChatResponse = z.infer<typeof chatResponseSchema>;

export const CHAT_JSON_CONTRACT = `Reply with one JSON object only:
{"code":200,"status":"success","content":"..."}
Put the full user-facing answer in content (markdown is fine for code, SQL, API docs, diagrams). Choose formatting yourself. On failure use a non-200 code and status "error".`;
