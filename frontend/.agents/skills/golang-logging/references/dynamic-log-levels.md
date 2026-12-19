# Dynamic Log Level Controlling

Changing a microservice's log level normally requires a container restart or deployment update. Initializing your `slog.Handler` with a thread-safe `slog.LevelVar` lets you change logging levels programmatically at runtime without service interruption (e.g., via an admin HTTP endpoint or config watcher).

---

## ⚙️ Implementation: Thread-Safe `slog.LevelVar`

```go
package main

import (
    "log/slog"
    "net/http"
    "os"
)

func main() {
    // 1. Create a thread-safe LevelVar, initialized to Info level
    programLevel := &slog.LevelVar{}
    programLevel.Set(slog.LevelInfo)

    // 2. Build Handler using the LevelVar pointer as the Level option
    handler := slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{
        Level: programLevel,
    })
    slog.SetDefault(slog.New(handler))

    // 3. Expose a secure admin endpoint to dynamically change levels at runtime
    http.HandleFunc("/admin/log-level", func(w http.ResponseWriter, r *http.Request) {
        levelStr := r.URL.Query().Get("level")
        switch levelStr {
        case "debug":
            programLevel.Set(slog.LevelDebug)
        case "info":
            programLevel.Set(slog.LevelInfo)
        case "warn":
            programLevel.Set(slog.LevelWarn)
        case "error":
            programLevel.Set(slog.LevelError)
        default:
            http.Error(w, "invalid level, supported: debug, info, warn, error", http.StatusBadRequest)
            return
        }
        w.Write([]byte("log level successfully updated to " + levelStr))
    })

    _ = http.ListenAndServe(":8080", nil)
}
```

---

## 🛡️ Best Practices

1. **Secure Admin Routes**: Restrict dynamic level endpoints behind internal networks, gateways, or authentication.
2. **Centralized Configuration**: Integrate `slog.LevelVar` with Consul, Etcd, or Kubernetes ConfigMaps to sync log level updates across service replicas automatically.
3. **Default Fallbacks**: Initialize the log level to `Info` or `Warn` to avoid excessive disk/network write load on startup, only setting to `Debug` when actively troubleshooting.
