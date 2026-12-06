import "dotenv/config";
import cors from "cors";
import express from "express";
import { config } from "./config";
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

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.use("/chat", chat);
app.use("/v1/chats", chats);
app.use("/v1/gateway", gateway);
app.use("/v1/vault", vault);
app.use("/v1/artifacts", artifacts);
app.use("/v1/workspaces", workspaces);
app.use("/v1/products", products);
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
if (config.host) app.listen(config.port, config.host, onListen);
else app.listen(config.port, onListen);
