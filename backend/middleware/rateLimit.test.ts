import { describe, expect, test } from "bun:test";
import type { NextFunction, Request, Response } from "express";
import { createRateLimit, type RateLimitHit } from "./rateLimit";

type Outcome = {
  nexted: boolean;
  statusCode: number;
  body?: unknown;
  retryAfter?: string;
};

function run(
  middleware: (req: Request, res: Response, next: NextFunction) => unknown,
  userId: string | undefined,
): Promise<Outcome> {
  const req = { userId } as Request;
  let outcome: Outcome = { nexted: false, statusCode: 200 };
  const res = {
    statusCode: 200,
    setHeader(name: string, value: string) {
      if (name === "Retry-After") outcome.retryAfter = value;
    },
    status(code: number) {
      outcome.statusCode = code;
      return this;
    },
    json(body: unknown) {
      outcome = { ...outcome, body, nexted: false };
    },
  };

  return Promise.resolve(
    middleware(req, res as unknown as Response, () => {
      outcome.nexted = true;
    }),
  ).then(() => outcome);
}

function memoryHit(): RateLimitHit {
  const counts = new Map<string, number>();
  return async (userId, limit) => {
    const hits = (counts.get(userId) ?? 0) + 1;
    counts.set(userId, hits);
    return { allowed: hits <= limit, retryAfter: 17 };
  };
}

describe("rateLimit", () => {
  test("the Nth request is allowed and the next is 429", async () => {
    const limit = createRateLimit({
      limit: 300,
      windowSeconds: 60,
      hit: memoryHit(),
    });

    for (let i = 0; i < 300; i++) {
      const ok = await run(limit, "user-a");
      expect(ok.nexted).toBe(true);
    }

    const blocked = await run(limit, "user-a");
    expect(blocked.nexted).toBe(false);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.body).toEqual({ ok: false, error: "Too many requests" });
    expect(blocked.retryAfter).toBe("17");
  });

  test("users have independent budgets", async () => {
    const limit = createRateLimit({
      limit: 1,
      windowSeconds: 60,
      hit: memoryHit(),
    });

    expect((await run(limit, "user-a")).nexted).toBe(true);
    expect((await run(limit, "user-a")).statusCode).toBe(429);
    expect((await run(limit, "user-b")).nexted).toBe(true);
  });

  test("a missing user id does not consume budget", async () => {
    let calls = 0;
    const limit = createRateLimit({
      limit: 1,
      windowSeconds: 60,
      hit: async () => {
        calls += 1;
        return { allowed: false, retryAfter: 1 };
      },
    });

    const skipped = await run(limit, undefined);
    expect(skipped.nexted).toBe(true);
    expect(calls).toBe(0);
  });

  test("an RPC failure allows the request and logs once per minute", async () => {
    const warnings: unknown[][] = [];
    const original = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args);
    };
    try {
      const limit = createRateLimit({
        limit: 50,
        windowSeconds: 60,
        hit: async () => {
          throw new Error("supabase down");
        },
      });

      expect((await run(limit, "user-a")).nexted).toBe(true);
      expect((await run(limit, "user-a")).nexted).toBe(true);
      expect(warnings).toHaveLength(1);
      expect(String(warnings[0]?.[0])).toContain("Rate limit check failed");
    } finally {
      console.warn = original;
    }
  });
});
