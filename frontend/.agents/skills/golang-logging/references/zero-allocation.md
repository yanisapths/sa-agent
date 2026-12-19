# Zero-Allocation Structured Logging

In high-traffic Go services, heap allocations trigger garbage collection (GC) pressure, degrading throughput. Passing log arguments as loose variadic key-values (e.g. `slog.Info("msg", "key", val)`) forces the Go compiler to allocate a new slice on the heap and wrap every parameter in an `interface{}` box.

Using strongly-typed attributes with `slog.LogAttrs` and type-specific constructors (`slog.String`, `slog.Int`, etc.) avoids interface boxing entirely, achieving zero heap allocations.

---

## 📊 Performance & Allocation Comparison

| Pattern | API Call | Heap Allocations | Performance |
| :--- | :--- | :--- | :--- |
| ❌ **Loose Variadic** | `slog.Info("msg", "key", val)` | High (Heap alloc per arg) | Slower |
| **Strong Attributes** | `slog.LogAttrs(ctx, slog.LevelInfo, "msg", slog.String("key", val))` | **Zero Allocations** | Extremely Fast |

---

## ⚙️ Code Example

```go
package main

import (
    "context"
    "log/slog"
)

func ProcessPayment(ctx context.Context, accID string, amount float64) {
    // ❌ ANTI-PATTERN: Forces interface heap allocations (avoid on hot paths)
    slog.InfoContext(ctx, "payment processed", "account_id", accID, "amount", amount)

    // BEST PRACTICE: Zero heap allocations via direct value assignment (use on hot paths)
    slog.LogAttrs(ctx, slog.LevelInfo, "payment processed",
        slog.String("account_id", accID),
        slog.Float64("amount", amount),
    )
}
```

---

## 💡 Best Practices

1. **Pre-compile Global Attributes**: Pre-compile unchanging fields (like `service.name`) into a logger instance using `.With()` during setup:

   ```go
   logger := slog.Default().With(
       slog.String("service.name", "payment-service"),
       slog.String("service.env", "production"),
   )
   ```

2. **Contextual Tracing Over Duplication**: Avoid appending identical attributes manually across multiple log statements in the same flow; rely on trace context integration to carry request-specific data.
3. **Continuous Hot-Path Benchmarking**: Write Go benchmark tests (`testing.B`) using `-benchmem` to ensure critical execution paths remain free of heap logging allocations.
