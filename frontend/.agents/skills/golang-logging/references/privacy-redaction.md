# Privacy, Compliance & Log Redaction

To comply with CCPA, GDPR, and security standards (SOC2, PCI-DSS), we must implement strict logging safeguards to keep credentials, financial data, and PII out of persistent log databases.

---

## 📋 The Golden Rule of Sensitive Data

> [!IMPORTANT]
> **The Golden Rule**: If a piece of data is sensitive, **do not pass it to any log statement in your codebase in the first place.**
>
> 1. **Do Not Log**: Avoid adding sensitive fields to log arguments.
> 2. **Redaction is a Safety Net (Defense-in-Depth)**: Dynamic runtime redaction (e.g. standard `ReplaceAttr` filters) should serve strictly as a fail-safe (e.g. catching accidental leaks during OOM panics or database query dumps). It must not be relied upon as the primary filter.

---

## 📋 What Must Be Redacted / Excluded

1. **Credentials & Secrets**: Passwords, API keys, HTTP headers (`Authorization`, `Cookie`/`Set-Cookie`), TLS/SSH private keys.
2. **Personally Identifiable Information (PII)**: SSNs, Passports, Driver's Licenses, combined Names, Emails, Phone numbers, Home addresses.
3. **Financial & Health Data**: Card numbers (PANs), CVVs, Bank Routing numbers, Medical record IDs.

---

## ⚙️ Automatic Redaction in Go (`log/slog`)

Implement a simple `ReplaceAttr` callback inside your `slog.Handler` config to catch accidental leaks:

```go
package logger

import (
    "log/slog"
    "os"
    "strings"
)

var sensitiveKeys = map[string]bool{
    "password":      true,
    "secret":        true,
    "token":         true,
    "authorization": true,
    "cookie":        true,
    "national_id":   true,
    "credit_card":   true,
    "pan":           true,
    "cvv":           true,
}

func NewSecuredLogger() *slog.Logger {
    opts := &slog.HandlerOptions{
        ReplaceAttr: func(groups []string, a slog.Attr) slog.Attr {
            // Check if key matches sensitive list (case-insensitive)
            keyLower := strings.ToLower(a.Key)
            if sensitiveKeys[keyLower] {
                return slog.String(a.Key, "[REDACTED]")
            }
            return a
        },
    }
    
    handler := slog.NewJSONHandler(os.Stdout, opts)
    return slog.New(handler)
}
```

---

## 💡 Best Practices

1. **Sanitize Paths**: Do not log raw HTTP URIs that might contain query parameters with PII or auth tokens. Log only the clean URL path.
2. **Do Not Dump Payloads**: Avoid logging full HTTP request/response JSON bodies in production; they likely contain credentials or PII.
3. **Write Helper Maskers**: If a partial value is needed for diagnostics (e.g. checking card types), write an explicit masker (`user***@domain.com`) instead of relying on raw prints.
