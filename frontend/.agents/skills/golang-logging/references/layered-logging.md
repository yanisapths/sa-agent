# Layered Logging Patterns (Log Once Rule)

Follow the standard **"Log Once, Handle Once"** pattern across application layers (e.g., Repository -> Service -> Handler):

1. **Inner Layers (Repository/Service)**: Wrap errors with contextual information using `%w` and return them. **Never log the error here.**
2. **Application Boundary (Controller/Handler)**: Log the error exactly once with complete structured key-value attributes and return a sanitized, user-friendly message to the caller.

---

## Code Example

### ❌ Anti-Pattern: Logging in Multiple Layers
Logs are duplicated at every level, creating noise, bloating storage, and making diagnostics difficult.
```go
package anti_pattern

import (
    "log"
)

func Repository() error {
    err := db.Exec("...")
    if err != nil {
        log.Printf("ERROR: database query failed: %v", err) // Duplicate Log 1!
        return err
    }
    return nil
}

func Service() error {
    err := Repository()
    if err != nil {
        log.Printf("ERROR: service operation failed: %v", err) // Duplicate Log 2!
        return err
    }
    return nil
}

func HTTPHandler(w http.ResponseWriter, r *http.Request) {
    err := Service()
    if err != nil {
        log.Printf("ERROR: request failed: %v", err) // Duplicate Log 3!
        http.Error(w, "internal server error", 500)
        return
    }
}
```

### Best Practice: Wrap and Log Once at the Boundary
Inner layers wrap the error using `%w` to preserve context. Only the boundary HTTP handler writes a single, structured log.
```go
package best_practice

import (
    "fmt"
    "log/slog"
    "net/http"
)

// Inner Layer: Just return the error
func Repository() error {
    return db.Exec("...")
}

// Intermediate Layer: Wrap with context
func Service() error {
    err := Repository()
    if err != nil {
        return fmt.Errorf("failed to process database record: %w", err)
    }
    return nil
}

// Application Boundary: Log once structured
func HTTPHandler(w http.ResponseWriter, r *http.Request) {
    err := Service()
    if err != nil {
        slog.ErrorContext(r.Context(), "request failed", 
            slog.Any("err", err),
        )
        http.Error(w, "internal server error", http.StatusInternalServerError)
        return
    }
}
```
