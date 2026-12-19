# HTTP Middleware Request/Response Logging

HTTP middleware serves as the application boundary logger. Standardizing request/response logs ensures uniform tracing, correlation, and metrics across all microservices.

---

## 📋 Boundary Attributes to Log

| Log Attribute | Source | Description / Example |
| :--- | :--- | :--- |
| `http.method` | `r.Method` | HTTP verb, e.g., `GET`, `POST` |
| `http.path` | `r.URL.Path` | Sanitized URL path (exclude query parameters containing PII/tokens) |
| `http.status_code` | Response | HTTP status returned, e.g., `200`, `404`, `500` |
| `http.latency` | Elapsed time | Request processing duration (standard `slog.Duration`) |
| `trace_id` | `traceparent` Header | W3C Trace ID extracted from `traceparent` (First Choice) |
| `span_id` | `traceparent` Header | W3C Span ID extracted from `traceparent` (First Choice) |
| `http.request_id` | Header / Context | Fallback correlation ID (use if `traceparent` is missing) |
| `http.client_ip` | `r.RemoteAddr` | Calling client IP address |

---

## 📋 Severity Hygiene (Dynamic Severity)

Determine log severity dynamically:
* **`Info` (Successful, 2xx / 3xx)**: Normal operations (e.g., `200 OK`).
* **`Debug` (Client Errors, 4xx)**: User errors (e.g., `400 Bad Request`). Using `Debug` avoids triggering critical system alerts or bloating logs with client issues.
* **`Error` (Server Errors, 5xx / Panics)**: Actionable failures requiring attention (e.g., `500 Internal Server Error`).

### Muting Successful Health Checks
- **DO NOT log successful health checks (2xx)**: Exclude paths `/health`, `/healthz`, `/livez`, `/readyz` to save storage costs and prevent noise.
- **DO log failing health checks (non-2xx)**: Log failing checks as `Warn` or `Error` to help diagnose pod termination.

### Log Sampling
Sample successful GET reads on high-volume routes to optimize ingestion cost, while preserving 100% of error/failure logs.

👉 Reference: [log-sampling.md](log-sampling.md)

---

## ⚙️ Go Middleware Example (`log/slog`)

This middleware intercepts standard handlers, intercepts status codes, and propagates W3C traces.

```go
package middleware

import (
    "context"
    "log/slog"
    "net/http"
    "strings"
    "sync/atomic"
    "time"
)

type responseWriter struct {
    http.ResponseWriter
    statusCode int
}

func (rw *responseWriter) WriteHeader(code int) {
    rw.statusCode = code
    rw.ResponseWriter.WriteHeader(code)
}

// Simple atomic sampler to log 1-out-of-N successful requests
type atomicSampler struct {
    counter uint64
    modulo  uint64
}

func (s *atomicSampler) ShouldSample() bool {
    if s.modulo <= 1 {
        return true
    }
    count := atomic.AddUint64(&s.counter, 1)
    return count%s.modulo == 0
}

// Global sampler for successful (2xx) HTTP logs (samples 10% of requests)
var successSampler = &atomicSampler{modulo: 10}

// ParseW3CTraceparent parses a standard W3C traceparent header: version-trace_id-parent_id-trace_flags
func parseW3CTraceparent(tp string) (traceID, spanID string, ok bool) {
    if len(tp) < 55 {
        return "", "", false
    }
    if tp[0:2] != "00" { // Only support version '00'
        return "", "", false
    }
    if tp[2] != '-' || tp[35] != '-' || tp[52] != '-' {
        return "", "", false
    }
    return tp[3:35], tp[36:52], true
}

func LoggingMiddleware(next http.Handler) http.Handler {
    return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
        start := time.Now()

        var traceID, spanID, requestID string

        // 1. Extract Trace/Request ID (W3C traceparent is the absolute first choice)
        traceparent := r.Header.Get("traceparent")
        if tpTraceID, tpSpanID, ok := parseW3CTraceparent(traceparent); ok {
            traceID = tpTraceID
            spanID = tpSpanID
            requestID = tpTraceID // Use trace_id as request correlation ID
        } else {
            // Fallback: Custom prefix-free request-id header (RFC 6648 compliant)
            requestID = r.Header.Get("request-id")
            if requestID == "" {
                requestID = "gen-" + time.Now().Format("20060102150405")
            }
        }

        // Attach tracing context
        ctx := r.Context()
        if traceID != "" {
            ctx = context.WithValue(ctx, "trace_id", traceID)
            ctx = context.WithValue(ctx, "span_id", spanID)
        }
        ctx = context.WithValue(ctx, "request_id", requestID)
        r = r.WithContext(ctx)

        // 2. Wrap ResponseWriter to capture status code
        wrapped := &responseWriter{ResponseWriter: w, statusCode: http.StatusOK}

        // 3. Execute request
        next.ServeHTTP(wrapped, r)

        // 4. Mute successful health check probes completely
        if (r.URL.Path == "/health" || r.URL.Path == "/healthz" || r.URL.Path == "/livez" || r.URL.Path == "/readyz") && wrapped.statusCode < 400 {
            return
        }

        // 5. Determine Level and Log once
        duration := time.Since(start)
        level := slog.LevelInfo
        if wrapped.statusCode >= 500 {
            level = slog.LevelError
        } else if wrapped.statusCode >= 400 {
            level = slog.LevelDebug
        }

        // 6. Apply 10% sampling to successful GET requests (bypass for critical whitelisted routes)
        if level == slog.LevelInfo && r.Method == "GET" {
            // Keep critical routes
            if r.URL.Path != "" && (strings.HasSuffix(r.URL.Path, "/download") || strings.Contains(r.URL.Path, "/auth/")) {
                // Keep 100%
            } else if !successSampler.ShouldSample() {
                return // Sample other GET requests
            }
        }

        // 7. Collect attributes and log
        attrs := []slog.Attr{
            slog.String("http.method", r.Method),
            slog.String("http.path", r.URL.Path),
            slog.Int("http.status_code", wrapped.statusCode),
            slog.Duration("http.latency", duration),
            slog.String("http.request_id", requestID),
            slog.String("http.client_ip", r.RemoteAddr),
        }
        if traceID != "" {
            attrs = append(attrs,
                slog.String("trace_id", traceID),
                slog.String("span_id", spanID),
            )
        }

        slog.LogAttrs(r.Context(), level, "http request processed", attrs...)
    })
}
```

👉 Privacy Guide: [privacy-redaction.md](privacy-redaction.md)
