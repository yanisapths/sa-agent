import { describe, expect, test } from "bun:test";
import {
  hasSessionApproval,
  rememberSessionApproval,
  wantsApproveSession,
} from "./run-context";

describe("session approval", () => {
  test("accepts the boolean and form string flags", () => {
    expect(wantsApproveSession(true)).toBe(true);
    expect(wantsApproveSession("true")).toBe(true);
    expect(wantsApproveSession(false)).toBe(false);
    expect(wantsApproveSession("false")).toBe(false);
    expect(wantsApproveSession(undefined)).toBe(false);
  });

  test("remembers approval for the same user and thread", () => {
    rememberSessionApproval("user-1", "thread-a");
    expect(hasSessionApproval("user-1", "thread-a")).toBe(true);
    expect(hasSessionApproval("user-1", "thread-b")).toBe(false);
    expect(hasSessionApproval("user-2", "thread-a")).toBe(false);
  });
});
