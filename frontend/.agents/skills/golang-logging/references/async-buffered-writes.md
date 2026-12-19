# Asynchronous & Buffered Writes

Writing to `os.Stdout` is synchronous and unbuffered by default, causing blocking write system calls (syscalls) under heavy load. Wrapping standard output in a buffered writer (`bufio.WriterSize`) and periodically flushing it in a background goroutine optimizes logging to be non-blocking and highly performant.

---

## ⚙️ Implementation: Thread-Safe Buffered Writing

```go
package logger

import (
    "bufio"
    "context"
    "log/slog"
    "os"
    "sync"
    "time"
)

type safeBufferedWriter struct {
    mu     sync.Mutex
    writer *bufio.Writer
}

func (s *safeBufferedWriter) Write(p []byte) (n int, err error) {
    s.mu.Lock()
    defer s.mu.Unlock()
    return s.writer.Write(p)
}

func (s *safeBufferedWriter) Flush() error {
    s.mu.Lock()
    defer s.mu.Unlock()
    return s.writer.Flush()
}

// InitHighPerformanceLogger initializes a 64KB thread-safe buffered writer
// around Stdout and starts a background flusher daemon.
// It returns a cleanup/shutdown function to flush any remaining logs in the buffer.
func InitHighPerformanceLogger() func() {
    bufWriter := &safeBufferedWriter{
        writer: bufio.NewWriterSize(os.Stdout, 64*1024), // 64KB buffer
    }

    handler := slog.NewJSONHandler(bufWriter, nil)
    slog.SetDefault(slog.New(handler))

    stopFlusher := make(chan struct{})
    var wg sync.WaitGroup
    wg.Add(1)
    
    go func() {
        defer wg.Done()
        ticker := time.NewTicker(100 * time.Millisecond)
        defer ticker.Stop()
        for {
            select {
            case <-ticker.C:
                _ = bufWriter.Flush()
            case <-stopFlusher:
                _ = bufWriter.Flush()
                return
            }
        }
    }()

    return func() {
        close(stopFlusher)
        wg.Wait()
    }
}
```

---

## ⚠️ Key Considerations

1. **Lost Logs on Hard Crash**: Unflushed buffer logs will be lost on sudden crashes (`SIGKILL`, hardware failure, OOM).
2. **Always Call Cleanup**: Defer the returned cleanup function in `main.go` to ensure a graceful flush of pending logs before process exit:

   ```go
   func main() {
       cleanup := logger.InitHighPerformanceLogger()
       defer cleanup()
       // ... start application ...
   }
   ```
