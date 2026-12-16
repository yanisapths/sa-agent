import "dotenv/config";
import cors from "cors";
import express from "express";
import { rateLimit as expressRateLimit } from "express-rate-limit";
import { config } from "./config";
import { closePostgres } from "./database/postgres";
import { assertDeploymentSafe } from "./internal/deployment";
import { errorHandler } from "./middleware/errorHandler";
import { chat } from "./routes/chat";
import { chats } from "./routes/chats";
import { gateway } from "./routes/gateway";
import { artifacts } from "./routes/artifacts";
import { vault } from "./routes/vault";
import { workspaces } from "./routes/workspaces";
import { products } from "./routes/products";
import { sounds } from "./routes/sounds";
import { auth } from "./routes/auth";
import { skills } from "./routes/skills";
import { connectors } from "./routes/connectors";
import { agents } from "./routes/agents";
import { detectSkillsHandler } from "./routes/chat/detect-skills";
import { requireAuth } from "./middleware/requireAuth";
import { rateLimit } from "./middleware/rateLimit";

const app = express();
app.disable("x-powered-by");

app.use(
  cors({
    origin: config.corsOrigins,
    allowedHeaders: ["Content-Type", "Authorization", "X-SA-Connections", "X-SA-Gateway"],
    exposedHeaders: ["Retry-After", "X-Reauth-Required"],
  }),
);
app.use(express.json({ limit: "4mb" }));
app.use(
  expressRateLimit({
    windowMs: 60_000,
    limit: 600,
    standardHeaders: true,
    legacyHeaders: false,
  }),
);

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.use("/chat", chat);
app.post("/v1/chat/detect-skills", requireAuth, rateLimit, detectSkillsHandler);
app.use("/v1/chats", chats);
app.use("/v1/gateway", gateway);
app.use("/v1/vault", vault);
app.use("/v1/artifacts", artifacts);
app.use("/v1/workspaces", workspaces);
app.use("/v1/products", products);
app.use("/v1/skills", skills);
app.use("/v1/connectors", connectors);
app.use("/v1/agents", agents);
app.use("/v1/sounds", sounds);
app.use("/v1/auth", auth);
app.use(errorHandler);

try {
  assertDeploymentSafe();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

const onListen = () => {
  console.log(`REST API listening on http://${config.host || "localhost"}:${config.port}`);
};
const server = config.host
  ? app.listen(config.port, config.host, onListen)
  : app.listen(config.port, onListen);

let shuttingDown = false;
async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received; draining HTTP connections`);

  const forceExit = setTimeout(() => {
    console.error("Graceful shutdown timed out");
    process.exit(1);
  }, 80_000);
  forceExit.unref();

  server.close(async (error) => {
    await closePostgres();
    clearTimeout(forceExit);
    if (error) console.error("HTTP server shutdown failed", error);
    process.exit(error ? 1 : 0);
  });
}

process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));
