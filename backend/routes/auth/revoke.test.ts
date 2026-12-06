import { describe, expect, test } from "bun:test";
import type { NextFunction, Request, Response } from "express";
import { config } from "../../config";
import { devTokenAllowed } from "../../internal/deployment";
import { HttpError } from "../../internal/httpError";
import { createRevokeHandler } from "./revoke";

type Outcome = {
  nexted: unknown;
  statusCode: number;
  body?: unknown;
};

function run(
  handler: (req: Request, res: Response, next: NextFunction) => unknown,
  authorization?: string,
): Promise<Outcome> {
  const req = { headers: authorization ? { authorization } : {} } as Request;
  const outcome: Outcome = { nexted: undefined, statusCode: 200 };
  const res = {
    status(code: number) {
      outcome.statusCode = code;
      return this;
    },
    json(body: unknown) {
      outcome.body = body;
    },
  };
  return Promise.resolve(
    handler(req, res as unknown as Response, (err: unknown) => {
      outcome.nexted = err;
    }),
  ).then(() => outcome);
}

describe("POST /v1/auth/revoke", () => {
  test("a real token is signed out and returns ok", async () => {
    const seen: string[] = [];
    const handler = createRevokeHandler(async (token) => {
      seen.push(token);
    });
    const outcome = await run(handler, "Bearer access-token");
    expect(seen).toEqual(["access-token"]);
    expect(outcome.statusCode).toBe(200);
    expect(outcome.body).toEqual({ ok: true });
  });

  test("no token is 401", async () => {
    let called = false;
    const handler = createRevokeHandler(async () => {
      called = true;
    });
    const outcome = await run(handler);
    expect(called).toBe(false);
    expect(outcome.statusCode).toBe(401);
  });

  test("the local dev token does not call Supabase", async () => {
    if (!devTokenAllowed() || !config.vault.devToken) return;
    let called = false;
    const handler = createRevokeHandler(async () => {
      called = true;
    });
    const outcome = await run(handler, `Bearer ${config.vault.devToken}`);
    expect(called).toBe(false);
    expect(outcome.body).toEqual({ ok: true });
  });

  test("a Supabase error is passed to the error handler", async () => {
    const handler = createRevokeHandler(async () => {
      throw new HttpError(500, "sign-out failed");
    });
    const outcome = await run(handler, "Bearer access-token");
    expect(outcome.nexted).toBeInstanceOf(HttpError);
  });
});
