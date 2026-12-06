import { describe, expect, test } from "bun:test";
import type { NextFunction, Request, Response } from "express";
import { config } from "../config";
import { devTokenAllowed } from "../internal/deployment";
import {
  NOT_INVITED,
  REAUTH_AFTER_SECONDS,
  createRequireAuth,
  latestAmrTimestamp,
  type AuthUser,
} from "./requireAuth";

const NOW_MS = 1_700_000_000_000;
const NOW_SEC = Math.floor(NOW_MS / 1000);

function jwt(payload: Record<string, unknown>): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `eyJhbGciOiJub25lIn0.${body}.sig`;
}

type Outcome = {
  nexted: boolean;
  statusCode: number;
  body?: unknown;
  reauth?: string;
  userId?: string;
};

function run(
  middleware: (req: Request, res: Response, next: NextFunction) => unknown,
  authorization?: string,
): Promise<Outcome> {
  const req = { headers: authorization ? { authorization } : {} } as Request;
  const outcome: Outcome = { nexted: false, statusCode: 200 };
  const res = {
    setHeader(name: string, value: string) {
      if (name === "X-Reauth-Required") outcome.reauth = value;
    },
    status(code: number) {
      outcome.statusCode = code;
      return this;
    },
    json(body: unknown) {
      outcome.body = body;
    },
  };
  return Promise.resolve(
    middleware(req, res as unknown as Response, () => {
      outcome.nexted = true;
      outcome.userId = req.userId;
    }),
  ).then(() => outcome);
}

function auth(opts: {
  user?: AuthUser | null;
  allowed?: boolean;
  lookupThrows?: boolean;
}) {
  return createRequireAuth({
    now: () => NOW_MS,
    getUser: async () => (opts.user === undefined ? { id: "user-1", email: "a@example.com" } : opts.user),
    emailAllowed: async () => {
      if (opts.lookupThrows) throw new Error("db down");
      return opts.allowed ?? true;
    },
  });
}

describe("latestAmrTimestamp", () => {
  test("uses the newest amr timestamp", () => {
    const token = jwt({
      amr: [
        { method: "oauth", timestamp: 10 },
        { method: "oauth", timestamp: 40 },
      ],
    });
    expect(latestAmrTimestamp(token)).toBe(40);
  });

  test("is null when amr is missing", () => {
    expect(latestAmrTimestamp(jwt({ sub: "user-1" }))).toBeNull();
    expect(latestAmrTimestamp("not-a-jwt")).toBeNull();
  });
});

describe("requireAuth", () => {
  test("a fresh amr timestamp for an allowlisted email proceeds", async () => {
    const token = jwt({ amr: [{ method: "oauth", timestamp: NOW_SEC - 60 }] });
    const outcome = await run(auth({}), `Bearer ${token}`);
    expect(outcome.nexted).toBe(true);
    expect(outcome.userId).toBe("user-1");
    expect(outcome.reauth).toBeUndefined();
  });

  test("an amr timestamp older than 10 hours requires re-auth", async () => {
    const token = jwt({
      amr: [{ method: "oauth", timestamp: NOW_SEC - REAUTH_AFTER_SECONDS - 1 }],
    });
    const outcome = await run(auth({}), `Bearer ${token}`);
    expect(outcome.nexted).toBe(false);
    expect(outcome.statusCode).toBe(401);
    expect(outcome.reauth).toBe("true");
  });

  test("a token with no amr fails closed", async () => {
    const outcome = await run(auth({}), `Bearer ${jwt({ sub: "user-1" })}`);
    expect(outcome.statusCode).toBe(401);
    expect(outcome.reauth).toBe("true");
  });

  test("a token rejected by getUser is 401 without the reauth header", async () => {
    const outcome = await run(auth({ user: null }), `Bearer ${jwt({ sub: "nope" })}`);
    expect(outcome.statusCode).toBe(401);
    expect(outcome.reauth).toBeUndefined();
    expect(outcome.nexted).toBe(false);
  });

  test("an email that is not allowlisted is 403 and does not call next", async () => {
    const token = jwt({ amr: [{ method: "oauth", timestamp: NOW_SEC }] });
    let nexted = false;
    const outcome = await run(auth({ allowed: false }), `Bearer ${token}`);
    nexted = outcome.nexted;
    expect(nexted).toBe(false);
    expect(outcome.statusCode).toBe(403);
    expect(outcome.body).toEqual({ ok: false, error: NOT_INVITED });
  });

  test("a JWT with no email is 403", async () => {
    const token = jwt({ amr: [{ method: "oauth", timestamp: NOW_SEC }] });
    const outcome = await run(auth({ user: { id: "user-1", email: null } }), `Bearer ${token}`);
    expect(outcome.statusCode).toBe(403);
    expect(outcome.body).toEqual({ ok: false, error: NOT_INVITED });
  });

  test("an allowlist query error fails closed", async () => {
    const token = jwt({ amr: [{ method: "oauth", timestamp: NOW_SEC }] });
    const outcome = await run(auth({ lookupThrows: true }), `Bearer ${token}`);
    expect(outcome.statusCode).toBe(403);
    expect(outcome.nexted).toBe(false);
  });

  test("the local dev token skips reauth and the allowlist", async () => {
    if (!devTokenAllowed() || !config.vault.devToken) return;
    const outcome = await run(
      createRequireAuth({
        now: () => NOW_MS,
        getUser: async () => {
          throw new Error("dev token must not call getUser");
        },
        emailAllowed: async () => {
          throw new Error("dev token must not check the allowlist");
        },
      }),
      `Bearer ${config.vault.devToken}`,
    );
    expect(outcome.nexted).toBe(true);
    expect(outcome.userId).toBe(config.vault.defaultUserId);
  });
});
