# Load-Shedding Asynchronous Logger

Under sudden traffic spikes or downstream infrastructure bottlenecks (such as slow disk IO or locked stdout buffers), synchronous logs can block main threads and trigger application failure. Implementing a **Load-Shedding Asynchronous Logger** wraps a buffered channel queue around your logger to drop non-critical logs (Debug, Info) if saturated, guaranteeing that critical Errors and Warnings are always written.

---

## ⚙️ Implementation: Non-Blocking Load-Shedding Handler

```go
package logger

import (
    "context"
    "log/slog"
    "sync/atomic"
)

type logEntry struct {
    ctx    context.Context
    record slog.Record
}

// LoadSheddingHandler drops non-critical logs (Debug, Info) when its internal channel is full.
type LoadSheddingHandler struct {
    next         slog.Handler
    queue        chan logEntry
    droppedCount uint64
}

// NewLoadSheddingHandler creates a new asynchronous load-shedding logger wrapper.
func NewLoadSheddingHandler(next slog.Handler, queueSize int) *LoadSheddingHandler {
    h := &LoadSheddingHandler{
        next:  next,
        queue: make(chan logEntry, queueSize),
    }
    go h.processQueue()
    return h
}

func (h *LoadSheddingHandler) Enabled(ctx context.Context, level slog.Level) bool {
    return h.next.Enabled(ctx, level)
}

func (h *LoadSheddingHandler) Handle(ctx context.Context, r slog.Record) error {
    entry := logEntry{ctx: ctx, record: r.Clone()}

    // 1. Critical Safeguard: Always preserve Errors & Warnings (blocks if needed)
    if r.Level >= slog.LevelWarn {
        h.queue <- entry
        return nil
    }

    // 2. Non-Critical Load-Shedding (Info, Debug)
    select {
    case h.queue <- entry:
        // Safely queued
    default:
        // Shed the load instantly
        dropped := atomic.AddUint64(&h.droppedCount, 1)
        if dropped%1000 == 1 {
            h.next.Handle(ctx, slog.NewRecord(
                r.Time, 
                slog.LevelWarn, 
                "log queue saturated, shedding load (dropping non-critical logs)", 
                0,
            ))
        }
    }
    return nil
}

func (h *LoadSheddingHandler) WithAttrs(attrs []slog.Attr) slog.Handler {
    return &LoadSheddingHandler{
        next:  h.next.WithAttrs(attrs),
        queue: h.queue,
    }
}

func (h *LoadSheddingHandler) WithGroup(name string) slog.Handler {
    return &LoadSheddingHandler{
        next:  h.next.WithGroup(name),
        queue: h.queue,
    }
}

func (h *LoadSheddingHandler) processQueue() {
    for entry := range h.queue {
        _ = h.next.Handle(entry.ctx, entry.record)
    }
}
```

---

## 🏗️ Architectural Overview

```mermaid
graph TD
    AppCode["slog.Info() / slog.Error()"] --> Handler["LoadSheddingHandler.Handle()"]
    Handler --> IsCritical{"Is Level >= Warn?"}
    IsCritical -->|Yes| QueueBlock["Blocking Write to Queue"]
    IsCritical -->|No| QueueTry{"Is Queue Full?"}
    QueueBlock --> ChannelBuffer["Buffered Channel (Queue)"]
    QueueTry -->|No| ChannelBuffer
    QueueTry -->|Yes| DropLog["Drop Log (Increment counter)"]
    ChannelBuffer --> BackgroundDaemon["Background Worker (processQueue)"]
    BackgroundDaemon --> NextHandler["slog.JSONHandler (Stdout)"]
```

---

## 🛡️ Production Best Practices

1. **Queue Sizing**: A buffer of `1000` to `5000` is typical. It provides enough absorption capacity for high-volume spikes while preserving memory.
2. **Periodic Metrics Reporting**: Push the `droppedCount` counter to Prometheus or your metrics stack to notify teams when the logger is shedding logs.
3. **Graceful Shutdown**: Ensure your application gracefully drains and closes the `queue` channel during shutdown so pending background logs are written before termination.
