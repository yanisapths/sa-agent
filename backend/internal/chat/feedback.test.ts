import { describe, expect, test } from "bun:test";
import { pendingFeedback, stagePendingFeedback } from "./feedback";

const urls = { user_score: "https://example.test/feedback" };

describe("pending feedback ownership", () => {
  test("a different user cannot see another user's pending entry", () => {
    stagePendingFeedback({
      threadId: "thread-a",
      runId: "run-a",
      userId: "user-a",
      urls,
    });

    expect(pendingFeedback("thread-a", "user-b", "run-a")).toBeUndefined();
    expect(pendingFeedback("thread-a", "user-b")).toBeUndefined();

    const owned = pendingFeedback("thread-a", "user-a", "run-a");
    expect(owned?.runId).toBe("run-a");
    expect(owned?.userId).toBe("user-a");
  });

  test("a run id owned by someone else does not fall through to the thread", () => {
    stagePendingFeedback({
      threadId: "thread-shared",
      runId: "run-owner",
      userId: "user-a",
      urls,
    });

    expect(pendingFeedback("thread-shared", "user-b", "run-owner")).toBeUndefined();
    expect(pendingFeedback("thread-shared", "user-a")?.runId).toBe("run-owner");
  });
});
