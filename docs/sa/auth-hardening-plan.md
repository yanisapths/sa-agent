# Implementation Plan: Auth & Security Hardening

**Source:** `/artifacts/discuss.md` — Auth & Security Hardening Specification

## Overview

The discuss calls for hardening the backend's auth posture: enforcing auth on
all endpoints except `/health`, adding rate and size limits, session
re-authentication, a self-revocation endpoint, `.sa-ignore` deny-listing for
workspaces, CORS hardening, and a guard against the dev-token bypass outside
local development.

This plan delivers the backend hardening in four phases, then a fifth phase
that adds real sign-in and sign-out to the frontend with the Supabase JS SDK,
so a hosted deployment is usable. The `VAULT_DEV_TOKEN` bypass stays for local
development so the existing flow (`NEXT_PUBLIC_VAULT_TOKEN` →
`VAULT_DEV_TOKEN` match) keeps working, but it stops working on any hosted
deployment. The backend may run as several instances, so per-user state (rate
limits, revoked sessions) lives in Supabase Postgres, not process memory.

## Design decisions

- **Dev token only works on a local deployment.** "Hosted" is already defined in
  this codebase by `isLocalDeployment()` (`internal/product/connections.ts`):
  `NODE_ENV=production` or a non-loopback `HOST`. Two layers use it: the server
  refuses to start with `VAULT_DEV_TOKEN` set when not local, and
  `requireAuth` ignores the dev token when not local. The guard lives in
  `express.ts`, not `config.ts`, because ingest scripts and MCP servers import
  `config.ts` too.
- **RLS does not protect backend requests.** All five user-data SQL files enable
  RLS with `_owner` policies, but `getSupabase()` uses
  `SUPABASE_SERVICE_ROLE_KEY`, which bypasses RLS. The policies only guard
  direct anon/authenticated client access. Backend isolation depends entirely on
  the `user_id` filters in each service. No new migration is needed, but nothing
  in this plan may assume RLS as a backstop.
- **Requiring auth is not the same as authorizing.** `/chat/resume` loads a
  paused run by `threadId` alone, and `/chat/feedback` looks up a pending
  feedback token by `threadId`/`runId` alone. Both get an ownership check in
  Phase 1.
- **Rate limiter uses a shared store, attached after auth.** The backend may run
  as several instances, so counters live in Supabase Postgres: one table and an
  atomic `rate_limit_hit` SQL function called over `getSupabase().rpc(...)`. No
  new infrastructure; one extra round-trip per request. Fixed 60-second windows
  (a burst can reach 2× at a window boundary, which is acceptable for abuse
  control). If the RPC fails, the request is allowed and the failure logged:
  auth is still enforced, and a database blip should not take the API down.
  Auth is attached per route, so the limiter is chained after `requireAuth` on
  each router rather than mounted app-wide. 50 req/min per user, one shared
  budget (the frontend does no polling).
- **Size limits are enforced where the bytes actually come from.** `express.json`
  already caps JSON at 4 MB and multer caps each file at 10 MB, but multer has no
  `files` count limit, and mentioned vault/artifact/workspace files (up to
  20 MB each) are added after parsing. The 3M-token check runs on the assembled
  content blocks, after mentions resolve.
- **Re-auth uses the `amr` claim, not `auth_time`.** Supabase access tokens carry
  `iat`, `exp`, `session_id`, and `amr: [{ method, timestamp }]`. There is no
  `auth_time`, and `iat` resets on every hourly refresh. The most recent `amr`
  timestamp is when the user last actually authenticated. A valid JWT with no
  usable `amr` fails closed (re-auth required). The Supabase project is on the
  free plan, which has no session time-box setting, so this check is the only
  enforcement (see Task 7).
- **Revocation uses the admin API.** `auth.signOut()` takes no token and, on a
  service-role client with `persistSession: false`, signs out nothing. The
  endpoint calls `getSupabase().auth.admin.signOut(token, "local")`.
- **`.sa-ignore` uses the `ignore` package.** It implements gitignore semantics
  (negation, directory patterns, anchoring) which `micromatch` does not. It must
  be wired into every path the agent reads the repo through, not only `fs.ts`:
  the Deep Agent filesystem (`AttachedProjectBackend` → deepagents
  `FilesystemBackend`), the `workspace_*` tools, and `@workspace` mentions.
  `.sa-ignore` itself is read-only to the agent.
- **No `credentials: true` on CORS.** It loosens CORS (lets browsers expose
  cookie-bearing cross-origin responses) rather than hardening it, and the
  backend uses bearer tokens only. Instead, the hosted startup guard rejects a
  wildcard `CORS_ORIGIN`.
- **Frontend holds the Supabase session in the browser.** The backend wants a
  bearer token, so the browser needs the access token in JavaScript anyway.
  `@supabase/supabase-js` keeps the session in `localStorage` and refreshes it.
  The existing nonce-only CSP in `proxy.ts` is what stops injected scripts from
  reading it, the same protection browser-held connections already rely on. No
  cookies, no `@supabase/ssr`.
- **One place builds the `Authorization` header.** Today eight frontend services
  each read `VAULT_TOKEN`, and `lib/api.ts` falls back to the literal `"xxx"`,
  which ships in the bundle. All of them move to one async `authHeaders()` that
  returns the current Supabase access token. `NEXT_PUBLIC_VAULT_TOKEN` is honoured
  only in `next dev`, with no default.
- **SSO only, no passwords, email allowlist.** Sign-in is Google OAuth
  (`signInWithOAuth({ provider: "google" })`), hardcoded because it is the only
  provider. The email/password provider is disabled in the dashboard, so there
  is no password anywhere. Supabase
  creates an `auth.users` row for anyone who completes OAuth and the free plan
  has no Auth Hook to stop that, so the allowlist is enforced by us: a
  service-role-only `allowed_emails` table that `requireAuth` checks on every
  real JWT, failing closed. The dev token skips it. Adding a person is an
  insert in the Supabase SQL editor; there is no admin UI.
- **Sign-out clears browser-held credentials.** Product connections (database
  URLs, tokens) live in this browser's IndexedDB/local/session storage. Sign-out
  wipes them so the next person on a shared machine does not inherit them.
- **Evaluators are local-only tooling.** `agents/evaluators/` and its isolated
  sandbox exist for developing this project. Nothing under `routes/` or the
  runtime agents may import them.

## Diagram

```mermaid
flowchart LR
    A["Browser / Frontend"] -->|"Authorization: Bearer <jwt-or-dev-token>"| B["Express"]
    B --> C["requireAuth (per route)"]
    C --> D{"dev token AND\nisLocalDeployment()?"}
    D -->|"yes"| E["req.userId = VAULT_DEFAULT_USER_ID"]
    D -->|"no"| F["getSupabase().auth.getUser(token)"]
    F -->|"invalid / revoked"| H["401"]
    F -->|"valid"| I{"latest amr timestamp\nolder than 10h or missing?"}
    I -->|"yes"| J["401 + X-Reauth-Required: true"]
    I -->|"no"| G["req.userId = user UUID"]
    E --> K["rateLimit (per route)\n50 req/min/user"]
    G --> K
    K -->|"exceeded"| M["429 + Retry-After"]
    K -->|"ok"| L["Route handler"]
    L --> N{"/chat?"}
    N -->|"yes"| O["Resolve mentions, build content"]
    O --> P{"estimated tokens > 3M?"}
    P -->|"yes"| Q["400"]
    P -->|"no"| R["Agent invocation"]
```

```mermaid
graph TD
    A["Agent / tools / mentions"] --> B{"path matches .sa-ignore?"}
    B -->|"yes"| C["Hidden from ls/glob/grep;\nread/write rejected"]
    B -->|"no"| D["Normal access"]
    subgraph Entry points
      E["AttachedProjectBackend\nls, read_file, glob, grep, edit_file, write_file"]
      F["workspace_ls / workspace_read / workspace_grep"]
      G["@workspace mentions"]
    end
    E --> A
    F --> A
    G --> A
```

## Task list

### Phase 1: Dev-token guard and route hardening

#### Task 1: Restrict `VAULT_DEV_TOKEN` to local deployments

**What:**
- In `backend/express.ts`, before `app.listen`, call a new
  `assertDeploymentSafe()` (in `backend/internal/deployment.ts`). When
  `isLocalDeployment()` is false it throws if `process.env.VAULT_DEV_TOKEN` is
  set, if `process.env.VAULT_DEFAULT_USER_ID` is set (check the env var, not
  `config.vault.defaultUserId`, which defaults to `"user_1"`), or if
  `config.corsOrigins` contains `*`.
- In `backend/middleware/requireAuth.ts`, `userIdFromToken` only honours the dev
  token when `isLocalDeployment()` is true.

**Acceptance criteria:**
- [ ] `NODE_ENV=production VAULT_DEV_TOKEN=xxx` → process exits with an error containing `"VAULT_DEV_TOKEN is a development-only bypass"`
- [ ] `HOST=0.0.0.0 VAULT_DEV_TOKEN=xxx` (non-loopback) → same error
- [ ] `NODE_ENV=production VAULT_DEFAULT_USER_ID=x` → exits with an error naming the variable
- [ ] `NODE_ENV=production CORS_ORIGIN=*` → exits with an error
- [ ] `NODE_ENV=production` with none of the above → starts normally
- [ ] `NODE_ENV=development VAULT_DEV_TOKEN=xxx` → starts, dev token accepted (existing behaviour)
- [ ] When not local, a request bearing the dev token value gets 401
- [ ] Ingest scripts and MCP servers still start with `VAULT_DEV_TOKEN` set (guard is not in `config.ts`)

**Verification:**
- [ ] Tests: `backend/internal/deployment.test.ts` (new) — env combinations above
- [ ] Build: `bun run typecheck`
- [ ] Manual: `NODE_ENV=production VAULT_DEV_TOKEN=test bun run express.ts` → exits with error

**Depends on:** None

**Files:**
- `backend/internal/deployment.ts` (new)
- `backend/internal/deployment.test.ts` (new)
- `backend/middleware/requireAuth.ts`
- `backend/express.ts`

**Scope:** S

---

#### Task 2: Remove the chat sandbox

**What:** The `sandbox_exec` tool is retired. Without `LANGSMITH_API_KEY` it
runs shell commands in a local temp directory as the backend's user, so removing
it also removes the largest unauthenticated-code-execution surface before
`/chat` is opened to more users.

- Delete `agents/tools/catalog/sandbox.ts` and `sandbox.test.ts`; drop
  `sandboxTools` from `agents/tools/catalog/index.ts`.
- Remove `"sandbox_exec"` from the tool list and doc comment in
  `agents/chat-agent.ts`, the `sandbox_exec` line in `agents/prompt.ts`, and the
  `sandbox_exec` bullet in `agents/resources/skills/chat/SKILL.md`.
- Delete `internal/sandbox/manager.ts` and `manager.test.ts`, and the three
  `getChatSandboxManager().reap(...)` calls plus the import in
  `routes/chat.ts` (`runStreamSegment` `finally`, and both branches of
  `resumeHandler`).
- Delete `internal/chat/tool-context.ts` (its only member is `sandboxRun`) and
  the `toolEmitter` / `withToolEventEmitter` wrapper in
  `internal/chat/execute.ts`.
- Remove `SandboxRunData` and the `sandbox-run` event from
  `internal/chat/events.ts`.
- Frontend: remove `SandboxRun` and `"sandbox-run"` from `lib/chat-stream.ts`,
  `SandboxRunPart` / `SandboxRunDisplay` / `sandboxRuns` from
  `components/chat-message.tsx`, and the `sandbox_exec` label from
  `components/thought-panel.tsx`. Unknown part types in older browser-held
  threads must render as nothing, not throw.
- Move `internal/sandbox/base.ts` to `agents/evaluators/sandbox-base.ts` and
  update the imports in `agents/evaluators/sandbox.ts`, so the eval harness keeps
  its isolated runs and `internal/sandbox/` is gone. The evaluators are
  local-development tooling for this project; add a one-line note to that effect
  at the top of `agents/evaluators/sandbox.ts`, and confirm nothing under
  `routes/`, `internal/`, or the runtime agents imports from `agents/evaluators/`.
- `.env.example`: drop the `sandbox_exec` lines from the LangSmith section (keep
  tracing). `scripts/doctor.ts`: the LangSmith warning no longer mentions the
  cloud sandbox.

**Acceptance criteria:**
- [ ] `backend/internal/sandbox/` no longer exists
- [ ] `rg -i "sandbox_exec|sandbox-run|getChatSandboxManager|SandboxRun" backend frontend` returns nothing
- [ ] The chat agent's bound tools no longer include `sandbox_exec`
- [ ] Streaming and non-streaming `/chat`, and `/chat/resume`, still complete a turn
- [ ] `bun run eval` still runs the isolated-sandbox evaluator
- [ ] Frontend builds and an existing thread opens without errors

**Verification:**
- [ ] Tests: `bun test` (removed tests gone, nothing else references them)
- [ ] Build: `bun run typecheck` (backend) and the frontend typecheck/build
- [ ] Manual: one streamed chat turn and one HITL resume in the GUI

**Depends on:** None

**Files:**
- `backend/agents/tools/catalog/sandbox.ts` (delete)
- `backend/agents/tools/catalog/sandbox.test.ts` (delete)
- `backend/agents/tools/catalog/index.ts`
- `backend/agents/chat-agent.ts`
- `backend/agents/prompt.ts`
- `backend/agents/resources/skills/chat/SKILL.md`
- `backend/internal/sandbox/manager.ts` (delete)
- `backend/internal/sandbox/manager.test.ts` (delete)
- `backend/internal/sandbox/base.ts` → `backend/agents/evaluators/sandbox-base.ts`
- `backend/agents/evaluators/sandbox.ts`
- `backend/internal/chat/tool-context.ts` (delete)
- `backend/internal/chat/execute.ts`
- `backend/internal/chat/events.ts`
- `backend/routes/chat.ts`
- `backend/.env.example`
- `backend/scripts/doctor.ts`
- `frontend/lib/chat-stream.ts`
- `frontend/components/chat-message.tsx`
- `frontend/components/thought-panel.tsx`

**Scope:** M

---

#### Task 3: `/chat/*` to `requireAuth` with ownership checks

**What:**
- Switch `POST /chat`, `/chat/resume`, `/chat/feedback` from `optionalAuth` to
  `requireAuth`.
- `resumeHandler`: after `getChatRun(threadId)`, reject with 404 (same message
  as "no paused turn") when `run.userId !== req.userId`, so the response does
  not reveal that another user's thread exists.
- `feedbackHandler`: record `userId` on pending feedback entries in
  `internal/chat/feedback.ts` and ignore entries whose `userId` differs from
  `req.userId`.
- Now that `req.userId` is always set, remove the `!userId` branches in
  `chatMentions`, `attachedWorkspace`, and `assertThreadProduct` that only
  existed for anonymous chat.
- Delete `optionalAuth` and its doc comment once nothing imports it (Task 4
  removes the last users).

**Acceptance criteria:**
- [ ] All three chat routes return 401 with no `Authorization` header
- [ ] Requests with `VAULT_DEV_TOKEN` still succeed in local dev
- [ ] User B calling `/chat/resume` with user A's `threadId` gets 404, and A's paused run is still resumable by A
- [ ] User B calling `/chat/feedback` for A's turn gets 404
- [ ] `bun run typecheck` passes with `req.userId` treated as defined after `requireAuth`

**Verification:**
- [ ] Tests: `backend/internal/chat/feedback.test.ts` (new or extended) for the pending-entry owner check
- [ ] Build: `bun run typecheck`
- [ ] Manual: `curl -X POST http://localhost:5001/chat -H 'Content-Type: application/json' -d '{}'` → 401

**Depends on:** Task 1 (so the dev-token path is already restricted), Task 2 (both edit `resumeHandler`)

**Files:**
- `backend/routes/chat.ts`
- `backend/internal/chat/feedback.ts`
- `backend/internal/chat/feedback.test.ts`
- `backend/middleware/requireAuth.ts`

**Scope:** M

---

#### Task 4: `/v1/gateway/*` to `requireAuth`

**What:** Switch `/models` and `/quota` in `backend/routes/gateway.ts` to
`requireAuth` and update the file comment, which currently explains why they are
optional.

**Acceptance criteria:**
- [ ] `GET /v1/gateway/models` and `GET /v1/gateway/quota` return 401 with no `Authorization` header
- [ ] Both succeed with `VAULT_DEV_TOKEN` in local dev
- [ ] No remaining imports of `optionalAuth` (`rg optionalAuth backend` is empty)

**Verification:**
- [ ] Build: `bun run typecheck`
- [ ] Manual: `curl http://localhost:5001/v1/gateway/models` → 401

**Depends on:** None

**Files:**
- `backend/routes/gateway.ts`

**Scope:** S

---

### Checkpoint: After Tasks 1–4
- [ ] `bun test` and `bun run typecheck` pass
- [ ] `rg -i sandbox backend frontend` only matches the eval harness
- [ ] A streaming chat turn in the GUI works end to end with no sandbox events
- [ ] Frontend chat and model picker still work locally with `NEXT_PUBLIC_VAULT_TOKEN` set; with it unset they show 401 (expected, documented in `backend/README.md`)
- [ ] Hosted-mode startup refuses the dev token, default user id, and wildcard CORS
- [ ] Cross-user resume and feedback are rejected
- [ ] Stop for the human before Phase 2

---

### Phase 2: Rate and size limits

#### Task 5: Per-user rate limiter (50 req/min)

**What:**
- New `backend/sql/rate-limit.sql`:
  - Table `public.rate_limit_hits (user_id text, window_start timestamptz, hits int, primary key (user_id, window_start))`
    with RLS enabled and no policies (service role only).
  - Function `public.rate_limit_hit(p_user_id text, p_limit int, p_window_seconds int)`
    returning `(allowed boolean, retry_after int)`. It truncates `now()` to the
    window, does `insert … on conflict do update set hits = hits + 1 returning hits`,
    deletes that user's rows from older windows (keeps the table bounded without
    a cron job), and returns `allowed = hits <= p_limit` with seconds left in
    the window.
  - Rollback block at the bottom, matching the other SQL files.
- New `backend/middleware/rateLimit.ts`:
  - `createRateLimit({ limit, windowSeconds, hit })` where `hit` defaults to the
    Supabase RPC; tests inject a fake. Export a default `rateLimit` (50 / 60 s).
  - Not allowed → `429 { ok: false, error: "Too many requests" }` with
    `Retry-After`.
  - RPC error → log once per minute and call `next()` (fail open).
  - Missing `req.userId` → `next()`; the limiter must never run before auth, and
    this keeps a mis-ordered route from crashing.
- Expose `Retry-After` in CORS `exposedHeaders` so the frontend can read it.

Chain it after `requireAuth` on every authenticated route: `chat`, `chats`,
`gateway`, `vault`, `artifacts`, `workspaces`, `products`, `sounds`, and the
new `auth` router. Where a router applies `requireAuth` via `router.use`, add
`rateLimit` right after it.

**Acceptance criteria:**
- [ ] 50th request in 60 s succeeds; 51st returns 429 with `Retry-After`
- [ ] Different users have independent budgets
- [ ] Two backend processes on different ports share one user's budget (e.g. 30 + 21 requests → 429 on the 51st overall)
- [ ] `/health` is not limited
- [ ] 401 responses do not consume budget
- [ ] A streaming `/chat` counts as one request regardless of duration
- [ ] With the RPC failing, requests still succeed and a warning is logged
- [ ] `rate_limit_hits` holds at most two windows per active user

**Verification:**
- [ ] Tests: `backend/middleware/rateLimit.test.ts` (new) with an injected `hit`
- [ ] Build: `bun run typecheck`
- [ ] Manual: run `rate-limit.sql` in Supabase; 51 rapid `GET /v1/gateway/models` with the dev token → 429 on the 51st; repeat split across two processes

**Depends on:** Tasks 3–4

**Files:**
- `backend/sql/rate-limit.sql` (new)
- `backend/middleware/rateLimit.ts` (new)
- `backend/middleware/rateLimit.test.ts` (new)
- `backend/express.ts` (`exposedHeaders`)
- `backend/routes/chat.ts`, `backend/routes/gateway.ts`, and the `index.ts` of `chats`, `vault`, `artifacts`, `workspaces`, `products`, `sounds`

**Scope:** M

---

#### Task 6: Upload count cap and 3M-token ceiling on `/chat`

**What:**
- Add `files: 20` to the multer `limits` in `routes/chat.ts`, and map multer's
  `LIMIT_FILE_COUNT` / `LIMIT_FILE_SIZE` errors to 400 with a clear message
  (check `middleware/errorHandler.ts`; today they may surface as 500).
- Add `estimateTokens(blocks: ContentBlock[])` in
  `backend/internal/chat/token-budget.ts`: text blocks count as
  `ceil(chars / 4)`; image blocks count a fixed 2,000 tokens each (base64 length
  is not a token measure).
- In `chatHandler`, after `toContentBlocks(...)` and before
  `seedCheckpointIfEmpty`, throw `HttpError(400, "Request exceeds the 3,000,000 token limit.")`
  when the estimate exceeds 3,000,000. This covers uploads and resolved
  mentions together. Parked PVT CSVs and vault mounts go to the agent
  filesystem, not the prompt, so they are not counted.

**Acceptance criteria:**
- [ ] 21 files in one request → 400
- [ ] Oversized single file → 400, not 500
- [ ] Content (message + uploads + mentions) estimated over 3M tokens → 400 with the message above, before any agent or DB work
- [ ] Normal requests are unaffected
- [ ] No network call is added

**Verification:**
- [ ] Tests: `backend/internal/chat/token-budget.test.ts` (new)
- [ ] Build: `bun run typecheck`
- [ ] Manual: send 20 × 10 MB text files via multipart (~50M estimated tokens, under the per-file and count caps) → 400 token-limit error. A large JSON body is not a valid test: `express.json` returns 413 above 4 MB.

**Depends on:** Task 3

**Files:**
- `backend/routes/chat.ts`
- `backend/internal/chat/token-budget.ts` (new)
- `backend/internal/chat/token-budget.test.ts` (new)
- `backend/middleware/errorHandler.ts` (only if multer errors are not already mapped)

**Scope:** S

---

### Checkpoint: After Tasks 5–6
- [ ] `bun test` and `bun run typecheck` pass
- [ ] Rate limit returns 429 after 50 requests in 60 s
- [ ] File-count and token limits reject with 400
- [ ] A normal chat session in the GUI never hits 429
- [ ] Stop for the human before Phase 3

---

### Phase 3: Session hardening

#### Task 7: 10-hour re-auth via `amr`

**What:** In `requireAuth.ts`, after `getUser(token)` succeeds, decode the JWT
payload (base64url of the middle segment; signature already checked by
Supabase) and take the maximum `amr[].timestamp`. If it is missing or older
than `REAUTH_AFTER_SECONDS = 10 * 60 * 60` (a constant, not an env var), respond
`401` with `X-Reauth-Required: true`. The dev-token path skips this check.
Expose `X-Reauth-Required` via CORS `exposedHeaders` so the browser can read it.

The Supabase free plan has neither "Time-box user sessions" nor "Inactivity
timeout" (both are paid), and a refresh token there lives until it is revoked.
The `amr` check is therefore the only thing that ends a session at 10 hours:
Supabase will still hand out fresh access tokens, and our 401 is what makes the
frontend send the user back to SSO. Say so in `backend/README.md` so nobody goes
looking for the dashboard setting.

**Acceptance criteria:**
- [ ] Valid JWT, latest `amr` timestamp < 10 h ago → proceeds
- [ ] Valid JWT, latest `amr` timestamp > 10 h ago → 401 + `X-Reauth-Required: true`
- [ ] Valid JWT with no `amr` → 401 + `X-Reauth-Required: true` (fail closed)
- [ ] Token rejected by `getUser` → 401 without `X-Reauth-Required`
- [ ] Dev token in local dev → proceeds
- [ ] Cross-origin fetch can read `X-Reauth-Required`

**Verification:**
- [ ] Tests: `backend/middleware/requireAuth.test.ts` (new), mocking `getSupabase` and building unsigned JWTs with chosen `amr`
- [ ] Build: `bun run typecheck`
- [ ] Manual: inspect a real Supabase access token (jwt.io) to confirm `amr` shape before merging

**Depends on:** Task 1 (same file; do after it)

**Files:**
- `backend/middleware/requireAuth.ts`
- `backend/middleware/requireAuth.test.ts` (new)
- `backend/express.ts` (`exposedHeaders`)

**Scope:** M

---

#### Task 8: `POST /v1/auth/revoke`

**What:** New `backend/routes/auth/` (`index.ts`, `revoke.ts`) following the
`routes/chats/` layout, mounted at `/v1/auth` in `express.ts` behind
`requireAuth` and `rateLimit`. The handler:
1. Re-reads the bearer token.
2. Dev token → `200 { ok: true }` without calling Supabase.
3. Otherwise `getSupabase().auth.admin.signOut(token, "local")`.
4. Success → `200 { ok: true }`; Supabase error → `500 { ok: false, error }` via `errorHandler`.

Export `bearerToken` from `requireAuth.ts` rather than duplicating it.

**Acceptance criteria:**
- [ ] Valid token → 200 `{ ok: true }`
- [ ] No token → 401
- [ ] Dev token → 200, no Supabase call
- [ ] After revoke, the same access token is rejected by `requireAuth` on every backend instance.

**First step — prove how Supabase behaves.** Against a real project: sign in, call
`admin.signOut(token, "local")`, then call `getUser(token)` with the same token.
- If `getUser` now fails (expected: the session row is gone), no extra code is
  needed; record the result in `backend/README.md`.
- If `getUser` still succeeds until the token's `exp` (up to an hour), add a
  shared deny-list: `backend/sql/revoked-sessions.sql` with
  `public.revoked_sessions (session_id uuid primary key, expires_at timestamptz)`
  (RLS on, no policies). Revoke inserts the token's `session_id` and `exp`;
  `requireAuth` rejects tokens whose `session_id` is listed and deletes expired
  rows opportunistically. This adds one query per request, which is why it is
  conditional.

**Verification:**
- [ ] Tests: `backend/routes/auth/revoke.test.ts` (new), mocking `admin.signOut`
- [ ] Build: `bun run typecheck`
- [ ] Manual: sign in, revoke, reuse token → 401

**Depends on:** Tasks 5, 7

**Files:**
- `backend/routes/auth/index.ts` (new)
- `backend/routes/auth/revoke.ts` (new)
- `backend/routes/auth/revoke.test.ts` (new)
- `backend/middleware/requireAuth.ts` (export `bearerToken`; deny-list check only if needed)
- `backend/express.ts`
- `backend/sql/revoked-sessions.sql` (new, only if needed)

**Scope:** M

---

### Checkpoint: After Tasks 7–8
- [ ] `bun test` and `bun run typecheck` pass
- [ ] Old sessions get 401 + `X-Reauth-Required`
- [ ] Revoked tokens are rejected on the next request
- [ ] Stop for the human before Phase 4

---

### Phase 4: Workspace deny-list and CORS

#### Task 9: `.sa-ignore` across every workspace entry point

**What:** Add the `ignore` dependency and create
`backend/internal/workspace/sa-ignore.ts`:
- `saIgnoreFor(root): (relPosix: string) => boolean` — reads `<root>/.sa-ignore`
  (blank lines and `#` comments handled by `ignore`), caches by root + file
  mtime, and always treats `.sa-ignore` itself as protected from writes.
- Missing file → matcher that ignores nothing.

Wire it into:
- `agents/backends/attached-project.ts` — filter `ls`, `glob`, `grep` results;
  reject `read`, `edit`, `write` on ignored paths with
  `"<path> is excluded by .sa-ignore"`. Reject writes and edits to
  `.sa-ignore` itself.
- `internal/workspace/fs.ts` — `listWorkspace`, `searchWorkspaceFiles`,
  `grepWorkspace` skip ignored paths; `readWorkspaceFile` and
  `writeWorkspaceFile` throw `WorkspacePathError`; `writeWorkspaceFile` also
  refuses `.sa-ignore`.
- `internal/workspace/service.ts` — `resolveMentions` reports ignored files as
  unresolved; `listMentions` does not suggest them.

**Acceptance criteria:**
- [ ] With `*.secret` in `.sa-ignore`: `ls`/`workspace_ls`/`glob` omit `a.secret`
- [ ] `read_file`/`workspace_read` on `a.secret` → "excluded by .sa-ignore"
- [ ] `grep`/`workspace_grep` never return hits from `a.secret`
- [ ] `write_file`/`edit_file` on `a.secret` or on `.sa-ignore` → rejected
- [ ] `@project/a.secret` mention → unresolved with the same reason, and not suggested
- [ ] `!keep.secret` re-includes that file
- [ ] Editing `.sa-ignore` on disk takes effect on the next call (mtime cache)
- [ ] No `.sa-ignore` → identical behaviour to today

**Verification:**
- [ ] Tests: `backend/internal/workspace/sa-ignore.test.ts` (new) for matching; `backend/agents/backends/attached-project.test.ts` (new or extended) for the backend filter
- [ ] Build: `bun run typecheck`
- [ ] Manual: attach a folder with `.sa-ignore` = `*.secret`, ask the agent to list and read it

**Depends on:** None

**Files:**
- `backend/package.json` (`ignore`)
- `backend/internal/workspace/sa-ignore.ts` (new)
- `backend/internal/workspace/sa-ignore.test.ts` (new)
- `backend/agents/backends/attached-project.ts`
- `backend/agents/backends/attached-project.test.ts`
- `backend/internal/workspace/fs.ts`
- `backend/internal/workspace/service.ts`

**Scope:** M

---

#### Task 10: CORS stays credential-free

**What:** No `credentials: true`. The wildcard-origin rejection ships in Task 1
and `exposedHeaders` in Task 7. This task is only to document the CORS posture in
`backend/README.md` (bearer-only, no cookies, explicit origins, why
`credentials` is off) so it is not "fixed" later.

**Acceptance criteria:**
- [ ] Preflight responses do not include `Access-Control-Allow-Credentials`
- [ ] README states the CORS policy and the reason

**Depends on:** Tasks 1, 7

**Files:**
- `backend/README.md`

**Scope:** XS

---

### Checkpoint: After Tasks 9–10
- [ ] `bun test` and `bun run typecheck` pass
- [ ] `.sa-ignore` blocks every agent, tool, and mention path
- [ ] README documents auth, dev-token rules, rate limits, re-auth, revoke, `.sa-ignore`, CORS
- [ ] Stop for the human before Phase 5

---

### Phase 5: Allowlist, SSO sign-in, and sign-out

The frontend is Next.js 16 (App Router, `proxy.ts`). Its `AGENTS.md` says this
version differs from older Next.js; read the relevant guide under
`node_modules/next/dist/docs/` before adding routes. `FRONTEND_CONVETIONS.md`
still describes an older stack (static export, HeroUI, Axios); follow the code as
it is today (Radix, `fetch`). Sign-in is one button, so there is no form. The frontend has no test
runner, so verification is `bun run lint`, `bun run build`, and manual checks.

#### Task 11: Email allowlist enforced in `requireAuth`

**What:** New `backend/sql/allowed-emails.sql`:
- `public.allowed_emails (email text primary key, created_at timestamptz not null default now())`,
  emails stored lowercase.
- RLS enabled, no policies (service role only), plus a rollback block.

In `requireAuth.ts`, after a real JWT passes `getUser` and the `amr` check, look
up `data.user.email` (lowercased) in `allowed_emails`. No row, or a missing
email, → `403 { ok: false, error: "This email is not invited." }`. A query
error fails closed (403), unlike the rate limiter, because this is
authorization. The dev-token path skips the lookup. No caching: removing an
email takes effect on the next request, on every instance.

**Acceptance criteria:**
- [ ] JWT for an email in `allowed_emails` proceeds
- [ ] JWT for any other email → 403 with that message, and no route handler runs
- [ ] JWT with no email claim → 403
- [ ] Dev token in local dev proceeds without a lookup
- [ ] With the table unreachable, real JWTs get 403

**Verification:**
- [ ] Tests: extend `backend/middleware/requireAuth.test.ts` with an injected lookup
- [ ] Manual: insert one email in the Supabase SQL editor; sign in as that user and as a second account

**Depends on:** Task 7 (same function; the `amr` check lands first)

**Files:**
- `backend/sql/allowed-emails.sql` (new)
- `backend/middleware/requireAuth.ts`
- `backend/middleware/requireAuth.test.ts`

**Scope:** S

---

#### Task 12: Supabase client and a single auth header

**What:**
- Add `@supabase/supabase-js`. New env `NEXT_PUBLIC_SUPABASE_URL` and
  `NEXT_PUBLIC_SUPABASE_ANON_KEY` (the public anon/publishable key, never the
  service-role key) in `environment.d.ts` and the frontend `.env.example`.
- `frontend/lib/supabase.ts`: one browser client
  (`persistSession: true`, `autoRefreshToken: true`).
- `frontend/lib/api.ts`: replace the `VAULT_TOKEN` export with
  `async authHeaders(init?: HeadersInit): Promise<Headers>`, which sets
  `Authorization: Bearer <access_token>` from `supabase.auth.getSession()`.
  When there is no session and `process.env.NODE_ENV === "development"`, fall
  back to `NEXT_PUBLIC_VAULT_TOKEN` if set. Remove the `"xxx"` default.
- Switch every caller to `authHeaders()`: `hooks/use-chat.ts` (three places) and
  `features/{vault,chats,product,workflow,artifacts,gateway,workspace}/service.ts`.
- `proxy.ts`: add the Supabase origin to CSP `connect-src`.

**Acceptance criteria:**
- [ ] `rg "VAULT_TOKEN" frontend --glob '!node_modules'` only matches `lib/api.ts` and `environment.d.ts`
- [ ] A production build contains neither `"xxx"` nor the value of `NEXT_PUBLIC_VAULT_TOKEN` (`rg` over `.next/static`)
- [ ] Signed in, every backend request carries the Supabase access token
- [ ] `next dev` with no session and `NEXT_PUBLIC_VAULT_TOKEN` set still works against a local backend
- [ ] The browser can reach Supabase without CSP violations

**Verification:**
- [ ] `bun run lint`, `bun run build`
- [ ] Manual: DevTools network tab shows `Authorization: Bearer eyJ…` on backend calls

**Depends on:** Tasks 3–4

**Files:**
- `frontend/package.json`
- `frontend/environment.d.ts`
- `frontend/.env.example`
- `frontend/lib/supabase.ts` (new)
- `frontend/lib/api.ts`
- `frontend/hooks/use-chat.ts`
- `frontend/features/{vault,chats,product,workflow,artifacts,gateway,workspace}/service.ts`
- `frontend/proxy.ts`

**Scope:** M

---

#### Task 13: SSO sign-in page and route gate

**What:**
- `frontend/features/auth/AuthProvider.tsx`: holds the session
  (`getSession()` on mount, `onAuthStateChange` after), exposes
  `{ session, status: "loading" | "signed-in" | "signed-out", signOut }`. Wrap
  it outermost in `app/providers.tsx`, so the other providers (which fetch on
  mount) only render once signed in.
- `frontend/app/login/page.tsx` (thin route) + `features/auth/SignInButton.tsx`:
  one button, "Sign in with Google", calling
  `supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo } })`.
  No email field, no password field, no sign-up link. While the redirect is in
  flight the button shows a loading state and is disabled.
- `redirectTo` is the current origin plus `/login`, and that exact URL is added
  to the Supabase dashboard's redirect allowlist. On return, the client picks
  the session out of the URL (`detectSessionInUrl`, the default).
- Gate: while `status === "loading"` show a full-page spinner; when
  `signed-out`, redirect to `/login?next=<path>`; after sign-in, return to
  `next` (same-origin paths only). The gate is client-side because the session
  lives in `localStorage`, which `proxy.ts` cannot see. `requireAuth` plus the
  allowlist are the real enforcement.
- A `403` "not invited" (Task 11) signs the session out locally and stays on
  `/login` with "Your email is not on the invite list." The `auth.users` row
  Supabase created is left in place; access is denied regardless, and removing
  stray rows is a manual SQL cleanup noted in the README.
- Dev bypass: in `next dev` with `NEXT_PUBLIC_VAULT_TOKEN` set and no session,
  skip the gate so the current local flow is unchanged.
- Google Cloud Console (no code): OAuth consent screen, then an OAuth client ID
  of type Web application. Its authorized redirect URI is Supabase's callback,
  `https://<project-ref>.supabase.co/auth/v1/callback`, not the app's `/login`.
  While that client stays in Testing, Google itself only allows the test users
  listed on the consent screen; that is a convenience, and `allowed_emails`
  remains the check that holds after the app is published.
- Supabase dashboard (no code): disable the email provider; enable only Google
  and paste that client ID and secret; add the app's `/login` URL to the
  redirect allowlist. No hosted-domain (`hd`) hint: any Google account may be
  invited, and the table decides.

**Acceptance criteria:**
- [ ] The sign-in page has no password field and no way to register
- [ ] Signed out, any page redirects to `/login`; after SSO the user lands on the page they asked for
- [ ] `next=https://evil.example` is ignored (redirects to `/`)
- [ ] An allowlisted Google account signs in and stays signed in across reload
- [ ] A Google account that passes OAuth but is not in `allowed_emails` sees the not-invited message and has no session afterwards
- [ ] That same account's token gets 403 from the backend directly (curl), not only in the UI
- [ ] No backend call is made before sign-in (no 401 bursts in the network tab)
- [ ] Local dev with `NEXT_PUBLIC_VAULT_TOKEN` and no session works as today

**Verification:**
- [ ] `bun run lint`, `bun run build`
- [ ] Manual: two Google accounts, one inserted into `allowed_emails`; sign in as each; open `/vault` directly while signed out

**Depends on:** Tasks 11, 12

**Files:**
- `frontend/features/auth/AuthProvider.tsx` (new)
- `frontend/features/auth/SignInButton.tsx` (new)
- `frontend/app/login/page.tsx` (new)
- `frontend/app/providers.tsx`

**Scope:** M

---

#### Task 14: Sign-out, expired sessions, and rate-limit feedback

**What:**
- Sign-out control in `components/layout/AppSideBar.tsx` (user email + "Sign
  out"). `AuthProvider.signOut()`:
  1. `POST /v1/auth/revoke` (best effort; continue on failure),
  2. `supabase.auth.signOut({ scope: "local" })`,
  3. clear browser-held connections: add `clearAllConnections()` to
     `features/connections/store.ts` (IndexedDB database plus the local and
     session storage keys it writes),
  4. redirect to `/login`.
- One response handler in `lib/api.ts`, used by every service and
  `use-chat.ts`:
  - `403` "not invited" → local sign-out, connections kept, stay on `/login`
    with "Your email is not on the invite list." No refresh, no retry.
  - `401` with `X-Reauth-Required: true` → local sign-out, connections kept,
    redirect to `/login?reason=expired` with "Your session expired. Sign in
    again."
  - Other `401` while signed in → `supabase.auth.refreshSession()` once and
    retry; if it fails again, treat as expired.
  - `429` → show "Too many requests, try again in N s" using `Retry-After`,
    no retry loop.

**Acceptance criteria:**
- [ ] Sign-out revokes the session: the old access token gets 401 from the backend
- [ ] After sign-out, product connections are gone from all three browser stores
- [ ] A 403 "not invited" lands on `/login` with the invite message and no session
- [ ] A backend `X-Reauth-Required` response lands the user on `/login` with the expired message
- [ ] A 429 shows the wait time and does not retry automatically
- [ ] A streaming chat in progress that hits 401 ends with the expired message, not a raw error

**Verification:**
- [ ] `bun run lint`, `bun run build`
- [ ] Manual: sign out and replay a copied request with curl → 401; force `X-Reauth-Required` with a test JWT whose `amr` is old; fire 51 requests → 429 message

**Depends on:** Tasks 5, 7, 8, 13

**Files:**
- `frontend/features/auth/AuthProvider.tsx`
- `frontend/components/layout/AppSideBar.tsx`
- `frontend/features/connections/store.ts`
- `frontend/lib/api.ts`
- `frontend/hooks/use-chat.ts`
- `frontend/features/{vault,chats,product,workflow,artifacts,gateway,workspace}/service.ts`

**Scope:** M

---

#### Task 15: Docs and env

**What:** Update `frontend/README.md` and `backend/README.md` with:
- the Google Cloud OAuth client (Web application, redirect URI pointing at
  Supabase's `/auth/v1/callback`) and the Supabase settings (email provider off,
  Google provider on, app `/login` in the redirect allowlist), plus the two paid
  settings this deliberately does not use (session time-box, Auth Hooks),
- how to add and remove an email (`insert into allowed_emails …`), and that a
  rejected Google login still leaves an `auth.users` row,
- the env vars (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`),
- the local dev bypass and why it only works in `next dev`.

Fix the stale stack section of `FRONTEND_CONVETIONS.md` only where it now
misleads about auth or data fetching.

**Acceptance criteria:**
- [ ] A new developer can run the app locally with the dev token, or with a real Supabase user, from the READMEs alone

**Depends on:** Tasks 12–14

**Files:**
- `frontend/README.md`
- `backend/README.md`
- `frontend/FRONTEND_CONVETIONS.md`

**Scope:** S

---

### Checkpoint: After Tasks 11–15
- [ ] Backend `bun test`, `bun run typecheck`; frontend `bun run lint`, `bun run build`
- [ ] Hosted-style run (`NODE_ENV=production` backend, `bun run build && bun start` frontend): an allowlisted account signs in with SSO, chats, signs out, and is rejected afterwards; a second account that passes SSO but is not allowlisted is refused
- [ ] `allowed_emails` contains only lowercase addresses and a newly removed email loses access on the next request
- [ ] Stop for the human before handoff

---

## Impact and risk

| Area | Risk |
| --- | --- |
| API | **High** |
| Authorization | **High** |
| Frontend | **High** |
| Database | **Medium** |
| Services | **Medium** |
| Workspace | **Medium** |
| Tests | **Medium** |

- **API:** five routes move to required auth, a revoke endpoint is added, and every authenticated route gets 429s. Every route goes through `requireAuth`, so a bug there (dev-token gating, `amr` parsing, the allowlist lookup) breaks all of them. Fail-closed handling is deliberate: a token with no `amr`, or an allowlist query that errors, locks users out, so confirm the `amr` shape on a real SSO token first.
- **Sandbox removal:** the agent loses `sandbox_exec`. Prompts that relied on running shell commands now get a plain answer instead. This touches the streaming path (`execute.ts`) and the frontend message renderer, so it gets a GUI smoke test.
- **Authorization:** ownership checks are added to resume and feedback. This closes existing cross-user access; regressions would re-open it silently, so both are covered by tests.
- **Frontend:** every backend call changes how it gets its token, and the whole app now sits behind a sign-in gate. A bug in `authHeaders()` or the gate locks everyone out, so Task 11 lands before the gate and is checked on its own. Existing local data was written under `VAULT_DEFAULT_USER_ID` (`user_1`), so a real account starts empty. Moving that data is not in this plan.
- **Database:** new `rate_limit_hits` and `allowed_emails` tables, plus `revoked_sessions` only if Task 8 needs it. All service-role only (RLS on, no policies). User-data RLS is bypassed by the service-role client; this is documented, not changed.
- **Services:** `getUser` already runs per request, and the allowlist adds one primary-key lookup per real JWT, failing closed. The limiter adds one Supabase RPC per authenticated request and fails open. `admin.signOut` adds one call per revoke.
- **Workspace:** a missed entry point leaves ignored files readable, so the task lists all three and tests the backend filter directly.
- **Tests:** new backend suites are `deployment`, `feedback`, `rateLimit`, `token-budget`, `requireAuth`, `revoke`, `sa-ignore`, and `attached-project`. `chat.ts` and `express.ts` remain without route-level tests. The frontend has no test runner, so Phase 5 relies on lint, build, and manual checks.

**Files this plan touches with no direct test (manual verification):**
- `backend/routes/chat.ts` — curl (Tasks 2, 3, 6)
- `backend/internal/chat/execute.ts` — streaming chat turn in the GUI (Task 2)
- `frontend/components/chat-message.tsx`, `frontend/components/thought-panel.tsx` — GUI smoke test (Task 2)
- `backend/routes/gateway.ts` — curl (Task 4)
- `backend/express.ts` — startup with env combinations, CORS preflight (Tasks 1, 7)
- `backend/internal/workspace/service.ts` — mention resolution with `.sa-ignore` (Task 9)
- `backend/sql/rate-limit.sql` — run against Supabase, two-process check (Task 5)
- `backend/sql/allowed-emails.sql` — two-account sign-in check (Task 11)
- Everything under Phase 5 (`frontend/lib`, `features/auth`, `features/connections/store.ts`, services, `use-chat.ts`) — manual SSO sign-in, rejection, sign-out, expiry, and 429 checks (Tasks 13–14)

## Cut

| Item | Why |
| --- | --- |
| New RLS migration | Policies exist. They do not protect service-role traffic, but changing the backend to per-user clients is a separate project. |
| `credentials: true` on CORS | Loosens CORS; replaced by Task 10. |
| MCP server JWT auth | MCP transport is stdio-only; no network surface yet. |
| Remove `VAULT_DEV_TOKEN` entirely | Still useful for local development without a Supabase user. Task 1 makes it local-only, and Task 11 keeps it out of production bundles. |
| Moving `user_1` dev data to real accounts | One-off data task, not auth hardening. |
| Passwords | Sign-in is SSO only; the email provider is disabled in Supabase. |
| SAML and other OAuth providers | Sign-in is Google only. |
| Supabase session time-box and Auth Hooks | Paid features. The 10-hour limit and the allowlist are both enforced in `requireAuth`. |
| In-app UI for the allowlist | Emails are added in the Supabase SQL editor. |
| Redis or another dedicated store | Supabase Postgres already handles the shared state at this scale. |
| API key / scope system | Discuss decided against it. |
| Sandbox hardening / `.sa-ignore` in sandbox | The chat sandbox is removed in Task 2, so there is nothing to harden. |

## Resolved decisions

- **Frontend auth:** Google OAuth only, no passwords, with an email allowlist enforced by the backend (Tasks 11, 13). Supabase stays on the free plan.
- **Multiple instances:** rate limits, the allowlist, and any revoked-session list live in Supabase Postgres (Tasks 5, 8, 11).
- **Supabase session time-box:** unavailable on the free plan. The `amr` check in Task 7 is the only 10-hour enforcement.
- **Revoked access tokens:** Task 8 starts by testing Supabase's behaviour and only adds the shared deny-list if a revoked token still passes `getUser`.
- **Evaluators:** local-development tooling; kept and moved under `agents/evaluators/` in Task 2, never imported by runtime code.

## Handoff

- **Execute** implements Tasks 1–15 in order, stays inside the listed files, and stops at each checkpoint. Commands: `bun run typecheck`, `bun test` (from `backend/`); `bun run lint`, `bun run build` (from `frontend/`). SQL files are run by a human in the Supabase SQL editor.
- **Test** turns each acceptance criterion into a case; untested files get the manual checks listed.
- **Review** checks the blast radius in **Impact and risk**, that no chat-sandbox code remains outside the eval harness, that the dev token still works locally and is refused when not local, that resume and feedback enforce ownership, that `.sa-ignore` is enforced in `attached-project.ts`, `fs.ts`, and `service.ts`, that no frontend file builds its own `Authorization` header, that a real JWT for an email outside `allowed_emails` gets 403, and that sign-out clears browser-held connections.
