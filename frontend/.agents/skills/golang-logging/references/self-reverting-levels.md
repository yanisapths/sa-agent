# Self-Reverting Dynamic Debug Levels

Changing production log levels dynamically to `Debug` is invaluable for troubleshooting. However, engineers often forget to restore the baseline level back to `Info`, resulting in unexpected cloud log ingestion costs and disk/CPU strain. A **Self-Reverting Level Switcher** solves this by automatically reverting the logger to its baseline level after a specified safety timeout.

---

## ⚙️ Implementation: Self-Reverting Log Level Controller

```go
package logger

import (
    "log/slog"
    "sync"
    "time"
)

// RevertingLevelController manages a thread-safe slog.LevelVar with a self-reverting timer.
type RevertingLevelController struct {
    mu         sync.Mutex
    levelVar   *slog.LevelVar
    baseLevel  slog.Level
    revertTimer *time.Timer
}

// NewRevertingLevelController creates a controller initialized with a baseline log level.
func NewRevertingLevelController(base slog.Level) (*RevertingLevelController, *slog.LevelVar) {
    lvl := &slog.LevelVar{}
    lvl.Set(base)
    return &RevertingLevelController{
        levelVar:  lvl,
        baseLevel: base,
    }, lvl
}

// GetCurrentLevel returns the current active slog.Level.
func (c *RevertingLevelController) GetCurrentLevel() slog.Level {
    return c.levelVar.Level()
}

// SetLevelWithTimeout temporarily updates the log level. If duration > 0, 
// it schedules a background goroutine to revert back to baseline after the timeout.
func (c *RevertingLevelController) SetLevelWithTimeout(target slog.Level, duration time.Duration) {
    c.mu.Lock()
    defer c.mu.Unlock()

    // Cancel any existing pending revert timer
    if c.revertTimer != nil {
        c.revertTimer.Stop()
        c.revertTimer = nil
    }

    // Set the new target level
    c.levelVar.Set(target)

    // Only schedule a revert if we are changing to a more verbose level than baseline
    if duration > 0 && target < c.baseLevel {
        c.revertTimer = time.AfterFunc(duration, func() {
            c.mu.Lock()
            defer c.mu.Unlock()
            
            // Revert back to baseline level
            c.levelVar.Set(c.baseLevel)
            slog.Warn("log level has automatically reverted to baseline", 
                slog.String("baseline_level", c.baseLevel.String()),
            )
            c.revertTimer = nil
        })
    }
}
```

---

## 🌐 Dynamic HTTP Administration Example

Integrate the reverting controller into an administrative HTTP handler, allowing operators to trigger safe, temporary debugging sessions:

```go
package main

import (
    "log/slog"
    "net/http"
    "os"
    "time"
    "your-app/logger"
)

func main() {
    // 1. Initialize controller with baseline "Info"
    controller, lvlVar := logger.NewRevertingLevelController(slog.LevelInfo)

    // 2. Wire standard handler
    handler := slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: lvlVar})
    slog.SetDefault(slog.New(handler))

    // 3. Register endpoint
    http.HandleFunc("/admin/log-level", func(w http.ResponseWriter, r *http.Request) {
        levelStr := r.URL.Query().Get("level")
        
        var targetLevel slog.Level
        switch levelStr {
        case "debug":
            targetLevel = slog.LevelDebug
        case "info":
            targetLevel = slog.LevelInfo
        case "warn":
            targetLevel = slog.LevelWarn
        case "error":
            targetLevel = slog.LevelError
        default:
            http.Error(w, "invalid level", http.StatusBadRequest)
            return
        }

        // Parse optional safety duration (defaults to 10 minutes for debug)
        duration := 10 * time.Minute
        if durStr := r.URL.Query().Get("duration"); durStr != "" {
            if parsed, err := time.ParseDuration(durStr); err == nil {
                duration = parsed
            }
        }

        // Apply temporary level change
        controller.SetLevelWithTimeout(targetLevel, duration)

        slog.Warn("log level updated", 
            slog.String("new_level", targetLevel.String()),
            slog.String("auto_revert_after", duration.String()),
        )
        
        w.Write([]byte("log level successfully updated to " + levelStr + ". Auto-reverting in " + duration.String()))
    })

    _ = http.ListenAndServe(":8080", nil)
}
```

---

## 🛡️ Production Benefits

- **Zero Ingestion Overruns**: Prevents multi-gigabyte log cost overruns from troubleshooting sessions accidentally left active.
- **Non-Blocking Operation**: `time.AfterFunc` runs asynchronously in the background, adding zero lock contention or latency to incoming request processing loops.
