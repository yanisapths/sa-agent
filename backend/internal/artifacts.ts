import {
  chatResponseSchema,
  type ChatResponse,
} from "../contract/chat-response";

export function lastAssistantContent(result: unknown): string {
  const messages = (result as { messages?: Array<{ content?: unknown }> })
    ?.messages;
  const content = messages?.[messages.length - 1]?.content;

  if (typeof content === "string") return content;
  if (content == null) return "";

  if (Array.isArray(content)) {
    return content
      .map((block) =>
        typeof block === "string" ? block : String((block as { text?: unknown })?.text ?? ""),
      )
      .join("");
  }

  return JSON.stringify(content);
}

export function stripThinking(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}

export function tryParseJsonObject(
  text: unknown,
): Record<string, unknown> | null {
  if (typeof text !== "string" || !text.trim()) return null;
  const trimmed = text.trim();

  const attempts = [trimmed, trimmed.match(/\{[\s\S]*\}/)?.[0]];
  for (const candidate of attempts) {
    if (!candidate) continue;
    try {
      const value = JSON.parse(candidate);
      if (value && typeof value === "object" && !Array.isArray(value)) {
        return value;
      }
    } catch {
      continue;
    }
  }

  return null;
}

export function normalizeResponse(
  parsed: Record<string, unknown> | null,
  rawText = "",
): ChatResponse {
  if (parsed) {
    const result = chatResponseSchema.safeParse(parsed);
    if (result.success) return result.data;

    // Tolerate content-only or mis-shaped objects from the model.
    if (typeof parsed.content === "string") {
      return {
        code: typeof parsed.code === "number" ? parsed.code : 200,
        status: typeof parsed.status === "string" ? parsed.status : "success",
        content: parsed.content,
      };
    }
    if (typeof parsed.text === "string") {
      return { code: 200, status: "success", content: parsed.text };
    }
  }

  return { code: 200, status: "success", content: rawText };
}
