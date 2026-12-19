# Log Sampling & Cost Optimization

Log Sampling reduces storage costs and improves throughput by logging a fraction of healthy read requests while keeping critical errors and auditing at 100%.

---

## 📋 Selective Sampling Strategy

Apply targeted sampling rates based on business impact and request volume:

| Event Type | Target Routes | Sample Rate | Operational Purpose |
| :--- | :--- | :---: | :--- |
| **Failures & Anomalies** | Errors, Warns, Panics | **100%** | Critical for system diagnostics and reliability. |
| **Audit & Business Events** | Payments, Orders, Registrations | **100%** | Mandatory for customer support and compliance. |
| **System Infrastructure** | Server Start, Migrations | **100%** | Low-frequency essential operational milestones. |
| **Noisy Read APIs** | Catalog lists, Search feeds, GET queries | **1% - 10%** | High-volume but low business impact per single log. |
| **Healthy Probes** | `/healthz`, `/livez`, `/readyz` | **0%** (Muted) | Zero value for healthy load-balancer checks. |

---

## ⚙️ Implementation Examples

### 1. Go `log/slog` (Thread-Safe Atomic Sampler)

```go
package logger

import (
    "context"
    "log/slog"
    "strings"
    "sync/atomic"
)

type AtomicSampler struct {
    counter uint64
    modulo  uint64
}

func NewAtomicSampler(modulo uint64) *AtomicSampler {
    return &AtomicSampler{modulo: modulo}
}

func (s *AtomicSampler) ShouldSample() bool {
    if s.modulo <= 1 { return true }
    return atomic.AddUint64(&s.counter, 1)%s.modulo == 0
}

// Global success sampler (10% sampling)
var successSampler = NewAtomicSampler(10)

func ShouldLogRequest(method, path string, statusCode int) bool {
    if statusCode >= 400 { return true } // Always log errors and client issues
    
    if method == "GET" {
        // 1. Completely mute successful health check probes
        if path == "/healthz" || path == "/readyz" || path == "/livez" {
            return false
        }
        // 2. Always log critical business read audits (e.g., invoice downloads or auth checks)
        if strings.HasSuffix(path, "/download") || strings.Contains(path, "/auth/") {
            return true
        }
        // 3. Sample all other successful GET requests (10% rate)
        return successSampler.ShouldSample()
    }
    return true // Always log state-changing transactions (POST, PUT, DELETE) at 100%
}
```

### 2. Native Sampling with Uber's Zap Backend

```go
package main

import (
    "os"
    "time"
    "go.uber.org/zap"
    "go.uber.org/zap/zapcore"
)

func BuildSampledZapCore() zapcore.Core {
    encoder := zapcore.NewJSONEncoder(zap.NewProductionEncoderConfig())
    writeSyncer := zapcore.AddSync(os.Stdout)
    levelEnabler := zap.LevelEnablerFunc(func(lvl zapcore.Level) bool { return lvl >= zapcore.InfoLevel })

    core := zapcore.NewCore(encoder, writeSyncer, levelEnabler)

    // Log the first 3 identical events per second, then sample 1-out-of-10 thereafter
    return zapcore.NewSamplerWithOptions(core, time.Second, 3, 10)
}
```

---

## 💡 The Hybrid Sampling Approach (Best Practice)

For microservices, combine boundary and global protection layer safeguards:

### 1. Selective Route-Based Sampling (HTTP Middleware Layer)
* **Scope**: HTTP request/response boundary.
* **Method**: Apply route filtering directly inside HTTP middleware.
* **Behavior**: Mute successful health checks (`/livez`, `/readyz`), retain transaction writes (`POST`/`PUT`/`DELETE`) and server/client errors (`status_code >= 400`) at 100%, and sample noisy GET endpoints at 10% rate.
* **Benefit**: Eliminates garbage collection and allocation overheads for successful reads *before* they are sent to standard output.

### 2. Rate-Limiting & Flood Protection (Logger Backend / Handler Layer)
* **Scope**: All application-wide logs (DB queries, background worker status, inner service logs).
* **Method**: Register a native sampler on your underlying `slog.Handler` (e.g., Zap's core sampler) during initialization.
* **Behavior**: Log the first $N$ identical logs within a time window, then sample subsequent identical logs at a 1-out-of-$M$ rate.
* **Benefit**: Operational safety net. If database connectivity fails, this prevents log floods from starving standard I/O, exhausting node CPU, or spiking ingestion costs.

---

### 3. Production Hybrid Sampling Code Example

```go
package main

import (
    "context"
    "log/slog"
    "net/http"
    "os"
    "strings"
    "sync/atomic"
    "time"

    "go.uber.org/zap"
    "go.uber.org/zap/zapcore"
    "go.uber.org/zap/exp/zapslog"
)

// =================================================================----
// LAYER 2: Logger Backend Configuration (Global Safety Net)
// =================================================================----

func InitLogger() {
    config := zap.NewProductionEncoderConfig()
    encoder := zapcore.NewJSONEncoder(config)
    writeSyncer := zapcore.AddSync(os.Stdout)
    levelEnabler := zap.LevelEnablerFunc(func(lvl zapcore.Level) bool { return lvl >= zapcore.InfoLevel })

    baseCore := zapcore.NewCore(encoder, writeSyncer, levelEnabler)

    // Operational Safety Net: Only log the first 5 identical messages per second,
    // then sample subsequent identical messages at 1-out-of-20 thereafter.
    sampledCore := zapcore.NewSamplerWithOptions(baseCore, time.Second, 5, 20)

    // Bridge standard slog frontend to zap backend
    logger := zap.New(sampledCore)
    slog.SetDefault(slog.New(zapslog.NewHandler(logger.Core(), nil)))
}

// =================================================================----
// LAYER 1: HTTP Middleware (Selective API Route-Based Sampler)
// =================================================--------------------

type AtomicSampler struct {
    counter uint64
    modulo  uint64
}

func (s *AtomicSampler) ShouldSample() bool {
    if s.modulo <= 1 { return true }
    return atomic.AddUint64(&s.counter, 1)%s.modulo == 0
}

// Success sampler to log 1-out-of-10 (10%) successful GET requests
var successSampler = &AtomicSampler{modulo: 10}

func HybridLoggingMiddleware(next http.Handler) http.Handler {
    return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
        start := time.Now()
        wrapped := &responseWriter{ResponseWriter: w, statusCode: http.StatusOK}

        next.ServeHTTP(wrapped, r)

        duration := time.Since(start)

        // RULE A: ALWAYS retain 100% of errors and client failures (regardless of HTTP method)
        if wrapped.statusCode >= 400 {
            slog.ErrorContext(r.Context(), "http request failed",
                slog.String("http.method", r.Method),
                slog.String("http.path", r.URL.Path),
                slog.Int("http.status_code", wrapped.statusCode),
                slog.Duration("http.latency", duration),
            )
            return
        }

        // RULE B: SAMPLING RULES FOR GET METHOD
        if r.Method == "GET" {
            // 1. COMPLETELY MUTE healthy load-balancer/k8s probes
            if r.URL.Path == "/healthz" || r.URL.Path == "/readyz" || r.URL.Path == "/livez" {
                return
            }

            // 2. Always log critical business read audits 100% (whitelist from sampling)
            if strings.HasSuffix(r.URL.Path, "/download") || strings.Contains(r.URL.Path, "/auth/") {
                // Bypass sampling and proceed to log
            } else if !successSampler.ShouldSample() {
                // 3. Sample all other successful GET requests at a 10% rate
                return // Dropped cleanly at the boundary
            }
        }

        // RULE C: Log normal successful actions (transactions, POST/PUT writes, or sampled GETs)
        slog.InfoContext(r.Context(), "http request success",
            slog.String("http.method", r.Method),
            slog.String("http.path", r.URL.Path),
            slog.Int("http.status_code", wrapped.statusCode),
            slog.Duration("http.latency", duration),
        )
    })
}

// Custom ResponseWriter wrapper to intercept status codes
type responseWriter struct {
    http.ResponseWriter
    statusCode int
}

func (rw *responseWriter) WriteHeader(code int) {
    rw.statusCode = code
    rw.ResponseWriter.WriteHeader(code)
}
