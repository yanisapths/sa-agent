---
name: golang-logging
description: >
  Best practices for structured logging in Go with log/slog.
  Emphasizes "Log Once", severity hygiene, context propagation, and middleware.
license: MIT
compatibility: "Requires Go 1.21+ (built-in log/slog). Supports third-party backend injection via slog.Handler."
metadata:
  author: Siwakorn Sittilerdpaisal
  version: "1.1"
  tags: [golang, logging, slog, clean-code, observability, tracing, middleware]
---
# Golang Logging Patterns

Structured logging best practices in Go using `log/slog` and the **"Log Once"** rule.

---

## When to Use & Prerequisites
- **Use when**: Designing log structures, writing/refactoring error-handling in HTTP/worker layers, or reducing log noise and alerts.
- **Go Version**: 1.21+ (standard `log/slog`).
- **Format**: JSON in production.

---

## Core Principles

### 1. The "Log Once" (Handle Once) Rule
- **Log or Return, Never Both**: Wrap errors with context in inner layers and return. Log exactly once at the application boundary (e.g., HTTP handler, queue worker) to prevent duplication.

### 2. Log Level Hygiene

Use the lowest level that still preserves operational signal. If the event is expected and the system can continue normally, prefer `Info` or `Debug` over `Warn` or `Error`.

| Level | Use for | Good examples | Do not use for |
|---|---|---|---|
| `Error` | Actionable failures that need operator attention | DB unavailable, unhandled dependency failure, write path broken | Client validation failures, expected 4xx responses, routine retries |
| `Warn` | Recoverable anomalies or degraded behavior | Temporary upstream timeout, fallback path used, partial dependency failure | Normal business events, noisy client input, every retry attempt |
| `Info` | Important lifecycle or business events | Service started, user signed up, job completed, order created | Per-request payload dumps, routine internal debug details |
| `Debug` | High-volume diagnostics for development or incident work | Parsed payload, branch decision, query parameters, trace breadcrumbs | Production alerts, high-level business events, anything you need on every request |

Practical rule:
- If the system is broken and a human should investigate, use `Error`.
- If the system recovered or can continue, use `Warn`.
- If it is a normal event worth recording, use `Info`.
- If it is only useful while debugging, use `Debug`.

### 3. Structured Context & Propagation
- **No String Concat**: Pass variables as structured attributes instead of dynamic message strings.
- **Pass Context**: Use context-aware methods (`slog.InfoContext`, `slog.ErrorContext`) to propagate W3C Trace/Span IDs. W3C `traceparent` is the primary standard for correlation.

👉 Schema: [references/log-schema.md](references/log-schema.md)

### 4. Golden Rule of Sensitive Data
- **Never Log Secrets/PII**: Do not pass passwords, keys, tokens, or PII (emails, IDs) to logs.
- **Defense-in-depth**: Configure runtime `ReplaceAttr` filters strictly as a backup safety net.

👉 Redaction: [references/privacy-redaction.md](references/privacy-redaction.md)

### 5. High-Performance Framework-Agnostic Logging
- **Keep slog Interface**: Business layers import standard `"log/slog"` only, keeping code free of third-party dependencies.
- **Plug-and-Play Backend**: Configure third-party loggers (Zap, Zerolog) in `main.go` using custom `slog.Handler` adapters.

---

## HTTP Middleware Logging (Boundary Logging)
- **Mute Successful Probes**: Exclude 2xx requests to health endpoints (`/healthz`, `/readyz`, etc.) from logs. Always log failures.
- **Sample Success Logs**: Sample successful requests (e.g., 10%) on high-traffic routes; keep error logs at 100%.

👉 Guides: [references/middleware.md](references/middleware.md) | [references/log-sampling.md](references/log-sampling.md)

---

## References & Specialized Guides
- **Error Propagation vs Logging**: [references/layered-logging.md](references/layered-logging.md)
- **Framework Integration**: [references/framework-agnostic.md](references/framework-agnostic.md)
- **High-Volume Tuning**:
  - Asynchronous writes: [references/async-buffered-writes.md](references/async-buffered-writes.md)
  - Zero-allocation attributes: [references/zero-allocation.md](references/zero-allocation.md)
  - Dynamic log levels: [references/dynamic-log-levels.md](references/dynamic-log-levels.md)
- **Advanced Production Patterns**:
  - Self-Reverting levels: [references/self-reverting-levels.md](references/self-reverting-levels.md)
  - Load-Shedding Handler: [references/load-shedding-logger.md](references/load-shedding-logger.md)
  - Optimized Redaction: [references/optimized-redaction.md](references/optimized-redaction.md)

---

## Verification Checklist
- [ ] No raw standard `log` library usage; use `slog` instead.
- [ ] Inner layers return wrapped errors (`%w`) instead of logging them.
- [ ] Dynamic parameters are passed as structured attributes (no string concatenation).
- [ ] HTTP 4xx errors are logged at `Debug`/`Info` levels, never `Error`.
- [ ] Business logic imports `"log/slog"` exclusively; wiring is isolated to `main.go`.
- [ ] W3C `traceparent` is the first choice for boundary tracing, falling back to prefix-free `request-id` only if missing.
