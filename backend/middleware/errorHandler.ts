import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import { errorMessageOf, HttpError } from "../internal/httpError";
import {
  GATEWAY_HEADER,
  peekGatewayKey,
  scrubGatewayKey,
} from "../internal/gateway/credential";
import {
  CONNECTIONS_HEADER,
  parseConnections,
  scrubSecrets,
} from "../internal/product/connections";

/** A driver error can echo the user's connection string; scrub with the request's own connections. */
function scrubbed(req: Request, message: string): string {
  let text: string;
  try {
    text = scrubSecrets(message, parseConnections(req.headers[CONNECTIONS_HEADER]));
  } catch {
    text = scrubSecrets(message, []);
  }
  const key = peekGatewayKey(req.headers[GATEWAY_HEADER]);
  return key ? scrubGatewayKey(text, { provider: "anthropic", apiKey: key }) : text;
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (res.headersSent) {
    next(err);
    return;
  }

  if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
    const onChat = req.originalUrl.startsWith("/chat");
    res.status(400).json({
      ok: false,
      error: onChat
        ? "File exceeds the 10 MB upload limit."
        : "File exceeds the 20 MB upload limit.",
    });
    return;
  }

  if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_COUNT") {
    res.status(400).json({
      ok: false,
      error: "Too many files. A request can include at most 20.",
    });
    return;
  }

  if (err instanceof HttpError) {
    res.status(err.status).json({ ok: false, error: scrubbed(req, err.message) });
    return;
  }

  res.status(500).json({ ok: false, error: scrubbed(req, errorMessageOf(err)) });
}
