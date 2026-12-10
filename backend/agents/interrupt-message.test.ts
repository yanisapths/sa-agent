import { describe, expect, test } from "bun:test";
import { interruptBlufMessage } from "./interrupt-message";

describe("interruptBlufMessage", () => {
  test("task leads with a BLUF ask and surfaces the specialist brief", () => {
    const text = interruptBlufMessage({
      name: "task",
      args: {
        subagent_type: "discuss",
        description: "Ground PROJ-12 and list gaps for the human.",
      },
    });
    expect(text.startsWith("Approve running the discuss specialist?")).toBe(true);
    expect(text).toContain("Action plan:");
    expect(text).toContain("Brief for the specialist:");
    expect(text).toContain("Ground PROJ-12");
    expect(text).not.toContain('"subagent_type"');
  });

  test("run_sql flags mutating statements", () => {
    const text = interruptBlufMessage({
      name: "run_sql",
      args: { sql: "DELETE FROM orders WHERE id = 1" },
    });
    expect(text.startsWith("Approve this SQL delete?")).toBe(true);
    expect(text).toContain("mutating");
    expect(text).toContain("DELETE FROM orders");
  });

  test("write_file shows path and content preview", () => {
    const text = interruptBlufMessage({
      name: "write_file",
      args: { file_path: "/artifacts/discuss.md", content: "# Discuss\n\nScope..." },
    });
    expect(text.startsWith("Approve writing /artifacts/discuss.md?")).toBe(true);
    expect(text).toContain("Content preview:");
    expect(text).toContain("# Discuss");
  });

  test("run_shell lists commands and cwd", () => {
    const text = interruptBlufMessage({
      name: "run_shell",
      args: {
        commands: ["npm test", "go test ./..."],
        cwd: "backend",
      },
    });
    expect(text.startsWith("Approve running 2 shell command(s) in the project?")).toBe(
      true,
    );
    expect(text).toContain("cwd: backend");
    expect(text).toContain("- npm test");
    expect(text).toContain("- go test ./...");
  });
});

