import type { ContentBlock } from "@langchain/core/messages";

/** Images are a fixed cost. Base64 length is not a token measure. */
const IMAGE_TOKENS = 2_000;

export const MAX_PROMPT_TOKENS = 3_000_000;

export const TOKEN_LIMIT_MESSAGE = "Request exceeds the 3,000,000 token limit.";

function textTokens(chars: number): number {
  return Math.ceil(chars / 4);
}

function blockText(block: ContentBlock): string {
  if (typeof block === "string") return block;
  if (!block || typeof block !== "object") return "";
  const text = "text" in block ? block.text : undefined;
  return typeof text === "string" ? text : "";
}

function isImageBlock(block: ContentBlock): boolean {
  if (typeof block !== "object" || block === null || !("type" in block)) return false;
  return block.type === "image" || block.type === "image_url";
}

/** Text is ceil(chars / 4). Each image block is 2,000 tokens. */
export function estimateTokens(blocks: ContentBlock[]): number {
  let total = 0;
  for (const block of blocks) {
    if (isImageBlock(block)) {
      total += IMAGE_TOKENS;
      continue;
    }
    total += textTokens(blockText(block).length);
  }
  return total;
}

export function overPromptTokenLimit(blocks: ContentBlock[]): boolean {
  return estimateTokens(blocks) > MAX_PROMPT_TOKENS;
}
