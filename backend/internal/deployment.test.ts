import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, test } from "bun:test";

const backendRoot = path.resolve(import.meta.dir, "..");

const DEV_TOKEN_ERROR = "VAULT_DEV_TOKEN is a development-only bypass";

function runBun(script: string, extra: Record<string, string>): { status: number | null; output: string } {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extra };
  const result = spawnSync(
    "bun",
    [
      "-e",
      script,
    ],
    { cwd: backendRoot, env, encoding: "utf8" },
  );
  return {
    status: result.status,
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`,
  };
}

/** Bun loads `.env` without overriding variables that are already set. */
const LOCAL = {
  NODE_ENV: "development",
  HOST: "127.0.0.1",
  VAULT_DEV_TOKEN: "",
  VAULT_DEFAULT_USER_ID: "",
  CORS_ORIGIN: "http://localhost:3000",
};

const ASSERT_SCRIPT = `import { assertDeploymentSafe } from "./internal/deployment.ts";
try {
  assertDeploymentSafe();
  console.log("STARTED");
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}`;

function runAssert(extra: Record<string, string>): { status: number | null; output: string } {
  return runBun(ASSERT_SCRIPT, extra);
}

describe("assertDeploymentSafe", () => {
  test("production with VAULT_DEV_TOKEN refuses to start", () => {
    const result = runAssert({ ...LOCAL, NODE_ENV: "production", VAULT_DEV_TOKEN: "xxx" });
    expect(result.status).toBe(1);
    expect(result.output).toContain(DEV_TOKEN_ERROR);
  });

  test("non-loopback HOST with VAULT_DEV_TOKEN refuses to start", () => {
    const result = runAssert({ ...LOCAL, HOST: "0.0.0.0", VAULT_DEV_TOKEN: "xxx" });
    expect(result.status).toBe(1);
    expect(result.output).toContain(DEV_TOKEN_ERROR);
  });

  test("production with VAULT_DEFAULT_USER_ID names that variable", () => {
    const result = runAssert({
      ...LOCAL,
      NODE_ENV: "production",
      VAULT_DEFAULT_USER_ID: "x",
    });
    expect(result.status).toBe(1);
    expect(result.output).toContain("VAULT_DEFAULT_USER_ID");
  });

  test("production with CORS_ORIGIN=* refuses to start", () => {
    const result = runAssert({ ...LOCAL, NODE_ENV: "production", CORS_ORIGIN: "*" });
    expect(result.status).toBe(1);
    expect(result.output).toContain("CORS_ORIGIN");
  });

  test("production with none of the hosted bypasses starts", () => {
    const result = runAssert({ ...LOCAL, NODE_ENV: "production" });
    expect(result.status).toBe(0);
    expect(result.output).toContain("STARTED");
  });

  test("local development with VAULT_DEV_TOKEN starts", () => {
    const result = runAssert({ ...LOCAL, VAULT_DEV_TOKEN: "xxx" });
    expect(result.status).toBe(0);
    expect(result.output).toContain("STARTED");
  });
});

const AUTH_SCRIPT = `import { requireAuth } from "./middleware/requireAuth.ts";
const req = { headers: { authorization: "Bearer xxx" }, userId: undefined };
const res = {
  statusCode: 200,
  body: undefined,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
};
let nexted = false;
await requireAuth(req, res, () => { nexted = true; });
console.log(JSON.stringify({ statusCode: res.statusCode, nexted, userId: req.userId ?? null }));
`;

describe("dev token on requireAuth", () => {
  test("a hosted request bearing the dev token gets 401", () => {
    const result = runBun(AUTH_SCRIPT, {
      ...LOCAL,
      NODE_ENV: "production",
      VAULT_DEV_TOKEN: "xxx",
    });
    expect(result.status).toBe(0);
    const body = JSON.parse(result.output.trim()) as {
      statusCode: number;
      nexted: boolean;
    };
    expect(body.statusCode).toBe(401);
    expect(body.nexted).toBe(false);
  });

  test("local development accepts the dev token", () => {
    const result = runBun(AUTH_SCRIPT, {
      ...LOCAL,
      VAULT_DEV_TOKEN: "xxx",
      VAULT_DEFAULT_USER_ID: "user_dev",
    });
    expect(result.status).toBe(0);
    const body = JSON.parse(result.output.trim()) as {
      nexted: boolean;
      userId: string | null;
    };
    expect(body.nexted).toBe(true);
    expect(body.userId).toBe("user_dev");
  });
});
