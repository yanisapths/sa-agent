import { describe, expect, test } from "bun:test";
import type { ContentBlock } from "@langchain/core/messages";
import {
  estimateTokens,
  MAX_PROMPT_TOKENS,
  overPromptTokenLimit,
} from "./token-budget";

function text(value: string): ContentBlock {
  return { type: "text", text: value };
}

describe("estimateTokens", () => {
  test("counts text as ceil(chars / 4)", () => {
    expect(estimateTokens([text("")])).toBe(0);
    expect(estimateTokens([text("abcd")])).toBe(1);
    expect(estimateTokens([text("abcde")])).toBe(2);
    expect(estimateTokens([text("ab"), text("cd")])).toBe(2);
  });

  test("counts each image as 2000 tokens and ignores base64 length", () => {
    const huge = "a".repeat(100_000);
    expect(
      estimateTokens([
        { type: "image_url", image_url: `data:image/png;base64,${huge}` },
        { type: "image", url: huge },
      ] as ContentBlock[]),
    ).toBe(4_000);
  });

  test("adds text and images together", () => {
    expect(
      estimateTokens([
        text("abcd"),
        { type: "image_url", image_url: "data:image/png;base64,aaaa" },
      ] as ContentBlock[]),
    ).toBe(2_001);
  });

  test("the ceiling is 3,000,000 tokens", () => {
    const exact = "a".repeat(MAX_PROMPT_TOKENS * 4);
    expect(estimateTokens([text(exact)])).toBe(MAX_PROMPT_TOKENS);
    expect(overPromptTokenLimit([text(exact)])).toBe(false);
    expect(overPromptTokenLimit([text(`${exact}b`)])).toBe(true);
  });
});
