# Framework-Agnostic Logging with slog

Standardizing application codebase on Go's `log/slog` frontend (`slog.Logger`) keeps your business logic completely agnostic of third-party logging frameworks. Swapping or upgrading underlying backends (e.g., Zap, Zerolog) is done purely at the main entrypoint by registering their custom `slog.Handler` adapters.

---

## 🏗️ Architecture

```mermaid
graph TD
    subgraph "Application Code (Domain, Services)"
        Code["slog.Info()"] --> SLogger["slog.Logger"]
    end

    subgraph "Main Entrypoint (main.go)"
        SLogger --> SHandler["slog.Handler Interface"]
        SHandler -->|Option A: Standard| StdJSON["slog.JSONHandler"]
        SHandler -->|Option B: High Performance| Zap["Zap Core (via zapslog)"]
        SHandler -->|Option C: Micro-optimized| Zerolog["Zerolog (via slog-zerolog)"]
    end
```

---

## Key Benefits
- **Zero Vendor Lock-in**: Keep domain layers free of third-party APIs (like `zap.String`).
- **Unified Tracing**: Third-party packages implementing `slog` automatically route to your configured backend.
- **Environment Agnostic**: Use standard `TextHandler` locally and high-performance Zap/Zerolog in production.

---

## ⚙️ Example 1: Uber's Zap Backend

```go
package main

import (
    "log/slog"
    "go.uber.org/zap"
    "go.uber.org/zap/exp/zapslog"
)

func initAgnosticZapLogger() {
    zapLogger, _ := zap.NewProduction()
    defer zapLogger.Sync()

    handler := zapslog.NewHandler(zapLogger.Core(), nil)
    slog.SetDefault(slog.New(handler))
}
```

---

## ⚙️ Example 2: Zerolog Backend

```go
package main

import (
    "log/slog"
    "os"
    "github.com/rs/zerolog"
    slogzerolog "github.com/samber/slog-zerolog/v2"
)

func initAgnosticZerolog() {
    zl := zerolog.New(os.Stdout).With().Timestamp().Logger()
    handler := slogzerolog.Option{Logger: &zl}.NewZerologHandler()
    slog.SetDefault(slog.New(handler))
}
```

---

## Best Practices

1. **Strict Import Separation**: Domain/application layers must **ONLY** import standard library `"log/slog"`. Third-party frameworks and adapters are imported strictly in `main.go`.
2. **Standard slog Attributes**: Use `slog.Attr` (like `slog.String`) or key-value pairs rather than backend-specific helper structures.
3. **Avoid Global Logger Direct Calls**: Write context-aware logger calls (e.g. `slog.InfoContext(ctx, ...)`) instead of referencing framework-specific global variables.
