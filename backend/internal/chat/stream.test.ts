import { describe, expect, test } from "bun:test";
import {
  createStreamMapper,
  parseStreamChunk,
  reasoningText,
  type StreamPart,
} from "./stream";
import type { ChatSseEvent } from "./events";

function eventsOf(parts: StreamPart[]): ChatSseEvent[] {
  const out: ChatSseEvent[] = [];
  const mapper = createStreamMapper();
  for (const part of parts) {
    mapper.push(part, (event) => out.push(event));
  }
  return out;
}

describe("reasoningText", () => {
  test("reads OpenAI-compatible reasoning_content", () => {
    expect(
      reasoningText({
        type: "ai",
        content: "",
        additional_kwargs: { reasoning_content: "Check the schema first." },
      }),
    ).toBe("Check the schema first.");
  });

  test("reads reasoning content blocks", () => {
    expect(
      reasoningText({
        type: "ai",
        content: [
          { type: "reasoning", reasoning: "Plan: list tables." },
          { type: "text", text: "done" },
        ],
      }),
    ).toBe("Plan: list tables.");
  });
});

describe("createStreamMapper reasoning", () => {
  test("streams reasoning deltas as a model_request step", () => {
    const events = eventsOf([
      {
        namespace: [],
        mode: "messages",
        data: [
          {
            type: "ai",
            id: "chatcmpl-1",
            content: "",
            additional_kwargs: { reasoning_content: "Look at " },
          },
        ],
      },
      {
        namespace: [],
        mode: "messages",
        data: [
          {
            type: "ai",
            id: "chatcmpl-1",
            content: "",
            additional_kwargs: { reasoning_content: "docs next." },
          },
        ],
      },
    ]);

    const steps = events.filter((event) => event.event === "step");
    expect(steps).toHaveLength(2);
    expect(steps[0]).toMatchObject({
      event: "step",
      data: {
        id: "model:chatcmpl-1",
        name: "model_request",
        status: "running",
        evidence: "Look at ",
      },
    });
    expect(steps[1]).toMatchObject({
      event: "step",
      data: {
        id: "model:chatcmpl-1",
        name: "model_request",
        status: "running",
        evidence: "Look at docs next.",
      },
    });
  });

  test("completes reasoning when tool calls arrive", () => {
    const events = eventsOf([
      {
        namespace: ["agent"],
        mode: "messages",
        data: [
          {
            type: "ai",
            id: "chatcmpl-2",
            content: "",
            additional_kwargs: { reasoning_content: "Need tables." },
          },
        ],
      },
      {
        namespace: ["agent"],
        mode: "updates",
        data: {
          agent: {
            messages: [
              {
                type: "ai",
                id: "chatcmpl-2",
                content: "",
                additional_kwargs: { reasoning_content: "Need tables." },
                tool_calls: [
                  { id: "call-1", name: "list_tables", args: {} },
                ],
              },
            ],
          },
        },
      },
    ]);

    const steps = events.filter((event) => event.event === "step");
    const modelDone = steps.find(
      (event) =>
        event.event === "step" &&
        event.data.name === "model_request" &&
        event.data.status === "completed",
    );
    const tool = steps.find(
      (event) => event.event === "step" && event.data.name === "list_tables",
    );
    expect(modelDone).toMatchObject({
      data: {
        id: "model:chatcmpl-2",
        evidence: "Need tables.",
        status: "completed",
      },
    });
    expect(tool).toMatchObject({
      data: { id: "call-1", name: "list_tables", status: "running" },
    });
  });

  test("does not put reasoning into assistant text", () => {
    const mapper = createStreamMapper();
    const events: ChatSseEvent[] = [];
    mapper.push(
      {
        namespace: [],
        mode: "messages",
        data: [
          {
            type: "ai",
            id: "chatcmpl-3",
            content: [
              { type: "reasoning", reasoning: "silent plan" },
              { type: "text", text: '{"code":200}' },
            ],
          },
        ],
      },
      (event) => events.push(event),
    );
    expect(mapper.assistantText).toBe('{"code":200}');
    expect(events.some((event) => event.event === "messages")).toBe(true);
  });
});

describe("parseStreamChunk", () => {
  test("parses namespaced triples", () => {
    expect(parseStreamChunk([["agent"], "messages", { type: "ai" }])).toEqual({
      namespace: ["agent"],
      mode: "messages",
      data: { type: "ai" },
    });
  });
});
