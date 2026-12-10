import { z } from "zod";
import { HttpError } from "../httpError";

export const SKILL_NAME_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

export const skillCreateSchema = z.object({
  name: z
    .string()
    .trim()
    .regex(SKILL_NAME_RE, "name must be alphanumeric with hyphens (e.g. jira-helper)"),
  description: z.string().trim().min(10, "description must be at least 10 characters"),
  prompt: z.string().trim().min(1, "prompt is required"),
  connectorIds: z.array(z.string().trim().min(1)).optional(),
});

export const skillUpdateSchema = z
  .object({
    name: z
      .string()
      .trim()
      .regex(SKILL_NAME_RE, "name must be alphanumeric with hyphens (e.g. jira-helper)")
      .optional(),
    description: z.string().trim().min(10, "description must be at least 10 characters").optional(),
    prompt: z.string().trim().min(1, "prompt is required").optional(),
    connectorIds: z.array(z.string().trim().min(1)).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "At least one field is required" });

export const skillDetectSchema = z.object({
  message: z.string(),
  agentId: z.string().trim().min(1),
  topK: z.number().int().min(1).max(10).optional().default(3),
});

export function parseOr422<T>(
  schema: z.ZodType<T>,
  body: unknown,
): T {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) {
    const where = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
      .slice(0, 3)
      .join("; ");
    throw new HttpError(422, where);
  }
  return parsed.data;
}
