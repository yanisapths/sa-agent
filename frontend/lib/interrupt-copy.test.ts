import { describe, expect, test } from "bun:test";
import {
  interruptView,
  isLegacyInterruptDescription,
} from "./interrupt-copy";
import { type ActionRequest } from "./chat-stream";

function action(
  partial: Partial<ActionRequest> & Pick<ActionRequest, "name" | "args">,
): ActionRequest {
  return {
    allowedDecisions: ["approve", "edit", "reject"],
    costHint: "",
    permission: "interrupt",
    scope: partial.name,
    ...partial,
  };
}

describe("interruptView", () => {
  test("ignores legacy JSON dumps and derives a readable BLUF from args", () => {
    const view = interruptView(
      action({
        name: "task",
        description:
          'Tool execution requires approval\n\nTool: task\nArgs: {\n  "subagent_type": "plan"\n}',
        args: {
          subagent_type: "plan",
          description: "Turn discuss.md into an execute plan.",
        },
      }),
    );
    expect(isLegacyInterruptDescription(view.bluf)).toBe(false);
    expect(view.bluf).toBe("Approve running the plan specialist?");
    expect(view.detail?.text).toContain("Turn discuss.md");
  });

  test("uses the server BLUF headline when present", () => {
    const view = interruptView(
      action({
        name: "run_sql",
        description:
          "Approve running this read-only SQL?\n\nAction plan: execute one statement.\n\nSQL:\nSELECT 1",
        args: { sql: "SELECT 1" },
      }),
    );
    expect(view.bluf).toBe("Approve running this read-only SQL?");
    expect(view.detail?.text).toContain("SELECT 1");
  });

  test("run_shell shows commands for approval", () => {
    const view = interruptView(
      action({
        name: "run_shell",
        args: {
          commands: ["npm test"],
          cwd: "frontend",
        },
      }),
    );
    expect(view.bluf).toBe(
      "Approve running 1 shell command(s) in the project?",
    );
    expect(view.willDo[0]).toContain("cwd: frontend");
    expect(view.detail?.text).toContain("$ npm test");
    expect(view.detail?.mono).toBe(true);
  });
});
