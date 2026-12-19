# JSON Structured Log Schema (Unified Log Pattern)

Every microservice must output JSON logs adhering to a standardized schema to ensure centralized log aggregators (Elasticsearch, Splunk, Datadog) can parse, index, and query cross-service log data uniformly.

---

## 📋 Standard Key Schema

### 1. Standard Metadata (System-Generated)
| JSON Key | Go Type | Example | Description |
| :--- | :--- | :--- | :--- |
| `time` | `time.Time` | `2026-06-08T16:53:27.123Z` | ISO-8601 UTC timestamp (RFC3339 Nano). |
| `level` | `slog.Level` | `INFO`, `ERROR` | Capitalized, unified severity level. |
| `msg` | `string` | `"db connection failed"` | **Static, constant string** (no dynamic variables) representing the event. |
| `source` | `slog.Source` | `{"file": "repo.go", "line": 42}`| Source code filename, function, and line number. |

### 2. Service & Infrastructure Context
These must be registered globally on startup using `.With()`.
| JSON Key | Go Type | Example | Description |
| :--- | :--- | :--- | :--- |
| `service.name` | `string` | `"payment-gateway"` | Name of the microservice. |
| `service.version` | `string` | `"v1.2.4"` | Semantic version of the service. |
| `service.env` | `string` | `"production"`, `"staging"` | Active deployment environment. |

### 3. Tracing & Correlation Context
W3C `traceparent` is the absolute **first-choice** standard.
| JSON Key | Go Type | Example | Description |
| :--- | :--- | :--- | :--- |
| `trace_id` | `string` | `"4bf92f3577b34da6a3ce929d0e0e4736"` | Standard 32-character hex string (W3C traceparent - First Choice). |
| `span_id` | `string` | `"00f067aa0ba902b7"` | Standard 16-character hex string (W3C traceparent - First Choice). |
| `request_id` | `string` | `"req-89a1c12"` | Custom, prefix-free correlation request ID (Fallback if traceparent missing). |

### 4. Structured Error Schema
Nest error details under a standardized `error` group instead of loose variables.
| JSON Key | Go Type | Example | Description |
| :--- | :--- | :--- | :--- |
| `error.type` | `string` | `"*mysql.MySQLError"` | Concrete Go type or code of the error. |
| `error.message` | `string` | `"connection refused"` | Error text returned by `err.Error()`. |
| `error.stack_trace` | `string` | `"goroutine 1 [running]:\n..."` | Optional stack trace for severe system failures or panics. |

---

## ⚙️ Standard Go Configuration (`slog` Setup)

```go
package logger

import (
    "context"
    "log/slog"
    "os"
)

// InitStandardLogger configures slog to output our unified schema keys
func InitStandardLogger(serviceName, version, env string) {
    opts := &slog.HandlerOptions{
        AddSource: true, // Auto-populate source location
        ReplaceAttr: func(groups []string, a slog.Attr) slog.Attr {
            // Rename default standard keys to align with our schema
            switch a.Key {
            case slog.TimeKey:
                // Force UTC RFC3339 Nano format
                return slog.Attr{
                    Key:   "time",
                    Value: slog.TimeValue(a.Value.Time().UTC()),
                }
            case slog.LevelKey:
                return slog.Attr{
                    Key:   "level",
                    Value: slog.StringValue(a.Value.String()), // "INFO", "ERROR" etc.
                }
            case slog.MessageKey:
                return slog.Attr{
                    Key:   "msg",
                    Value: a.Value,
                }
            }
            return a
        },
    }

    // 1. Build standard production JSON handler
    baseHandler := slog.NewJSONHandler(os.Stdout, opts)

    // 2. Pre-populate global service metadata context
    globalHandler := baseHandler.WithAttrs([]slog.Attr{
        slog.String("service.name", serviceName),
        slog.String("service.version", version),
        slog.String("service.env", env),
    })

    // 3. Register as system default logger
    slog.SetDefault(slog.New(globalHandler))
}
```

---

## 💡 Best Practices

1. **Keep Messages (`msg`) Constant**: Never format dynamic strings into `msg`. Use static identifiers (e.g., `"user login success"`) to allow instantaneous log aggregation. Pass variables as key-value attributes.
2. **Use Lowercase snake_case**: Custom attribute keys should be lowercase snake_case (e.g., `slog.Int("account_balance", bal)`) for unified Centralized indexing.
3. **Always Log Errors under `error` Keys**: Standardize on passing `"error"`, permitting handlers to organize fields within the nested `error` group.
