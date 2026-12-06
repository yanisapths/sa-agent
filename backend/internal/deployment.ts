import { config } from "../config";
import { isLocalDeployment } from "./product/connections";

/**
 * Frozen at first import. `load-env` later rewrites `NODE_ENV` from `.env`
 * (`override: true`), which would make a `NODE_ENV=production` process look
 * local. `express.ts` imports this module before the chat router, so the
 * snapshot is the environment the process was started with.
 */
const launchedLocally = isLocalDeployment();
const launchedDevToken = process.env.VAULT_DEV_TOKEN ?? "";
const launchedDefaultUserId = process.env.VAULT_DEFAULT_USER_ID ?? "";
const launchedCorsOrigins = config.corsOrigins.map((origin) => origin.trim());

/** Dev-token bypass is allowed only for the deployment this process started as. */
export function devTokenAllowed(): boolean {
  return launchedLocally;
}

/**
 * Hosted startup guard. Ingest scripts and MCP servers import `config.ts`
 * directly and must keep working with `VAULT_DEV_TOKEN` set, so this stays
 * out of config and runs only from `express.ts`.
 */
export function assertDeploymentSafe(): void {
  if (launchedLocally) return;

  if (launchedDevToken) {
    throw new Error(
      "VAULT_DEV_TOKEN is a development-only bypass and must not be set on a hosted deployment.",
    );
  }

  if (launchedDefaultUserId) {
    throw new Error(
      "VAULT_DEFAULT_USER_ID must not be set on a hosted deployment.",
    );
  }

  if (launchedCorsOrigins.includes("*")) {
    throw new Error("CORS_ORIGIN must not contain * on a hosted deployment.");
  }
}
