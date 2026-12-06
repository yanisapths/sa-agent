# sa-agent backend

A Deep Agent harness for system analysis and solution architecture, plus the
vault, artifacts, local-workspace, and chat-session storage APIs.

The agent answers questions about APIs, data models, SQL, and architecture. It
grounds every answer in the **live PostgreSQL schema** rather than a stale
documentation snapshot, so relationships and column types are always current.

## Layout

```
agents/
  builder.ts            defineAgent() — assembles a Deep Agent from a resource spec
  harness.ts            phase loop, cheap models, specialist specs
  sa-agent.ts           cheap orchestrator; delegates via task()
  prompt.ts             orchestrator contract (generated from contract/chat-response.ts)
  specialists/          one spec per phase; plugin agent markdown is generated
  index.ts              public exports
  resources/            what the harness mounts read-only at /resources
    AGENTS.md           memory: always loaded into the system prompt
    mcp/                Jira REST client + remote MCP fallback
    skills/             progressive-disclosure skills, loaded on demand
      backend/          API and endpoint design
      system-analyst/   requirements, data models, SQL
      solution-architect/ architecture and diagrams
      planning/         task breakdown; smart wins only
      frontend-ui-engineering/ accessible, responsive, production-quality UI
      test-engineer/    test plans and fixtures
      system-model/     the code graph, impact analysis, decision records
      jira/             explicit Jira MCP — tickets and user stories only
    claude/             plugin bundle for Claude Code and Codex (skills, subagents, MCP config)
  model/                the system model — a typed graph of the product repo
    types.ts            node and edge taxonomy; edges point dependent -> dependency
    scan.ts             deterministic repo scan (files, imports, routes, SQL)
    schema.ts           live Postgres tables, columns, and foreign keys
    build.ts            scan + schema + reconcile; also the `model:build` CLI
    store.ts            bun:sqlite storage and the reverse-reachability query
    impact.ts           change simulation and the risk rubric
    decisions.ts        engineering decisions as markdown, indexed into the graph
  tools/
    catalog/            names, descriptions, Zod schemas, surfaces, invoke
    index.ts            LangChain TOOL_REGISTRY derived from the catalog
    core/               shared implementations used by LangChain and MCP
  ingest/               one-off pipelines that populate the vector store
    confluence.ts       Confluence API spec pages
    ddl.ts              a .sql DDL dump
    url.ts              an arbitrary page or text document
    parsers/            page and DDL parsers
  templates/            copy-paste starting points for new agents and skills

mcp/
  server.ts             sa-knowledge stdio MCP (catalog surface mcp-knowledge)
  jira.ts               jira stdio MCP (catalog surface mcp-jira)
  runtime.ts            ListTools / CallTool from the catalog
  sa-mcp                launcher for product-repo plugin hosts

contract/
  chat-response.ts      Zod union for POST /chat artifacts

scripts/
  doctor.ts             checkout, env, and reachability (`bun run doctor`)
  help.ts               useful commands (`bun run help`)
  surfaces.ts           generates plugin agents, MCP JSON, frontend contract

database/
  postgres.ts           read-only pooled client
  chroma.ts             vector store collections
  supabase.ts           vault and artifacts storage and metadata

routes/                 chat, vault, artifacts, workspaces, and chats HTTP handlers
internal/               artifact normalisation, errors, vault, artifactStore, workspace, chats
```

## How the agent is grounded

| Layer       | Source                                                               | Freshness            |
| ----------- | -------------------------------------------------------------------- | -------------------- |
| Live schema | `list_tables`, `describe_tables`, `inspect_relationships`, `run_sql` | Real time            |
| System model | `query_system_model`, `simulate_impact`, `search_decisions`         | Last `build_system_model` |
| Knowledge   | `search_docs`, `get_doc_page`                                        | Live Confluence MCP  |
| Schema docs | `search_schema_docs`                                                 | Last DDL ingest      |
| Jira MCP    | `get_jira_ticket`, `read_jira_user_story`                            | Only on explicit ask |
| Project folder | `ls` / `read_file` / `glob` / `grep` on the attached root; also `workspace_*` | Attached local path |
| Skills      | `resources/skills/*/SKILL.md`                                        | On demand            |
| Memory      | `resources/AGENTS.md`                                                | Every turn           |
| Session     | Per-`threadId` checkpointer                                          | Lifetime of process  |

Schema tools and `SELECT`/`WITH` run inside a read-only transaction with a
statement timeout. `run_sql` also accepts a single `INSERT`/`UPDATE`/`DELETE`
(human-gated via `interruptOn`); DDL and multi-statement batches are rejected.

## System model

The live schema says what exists. The system model says **what connects to
what**, and the decision records say **why it is like that**.

```bash
bun run model:build              # the repo containing cwd
bun run model:build /path/repo   # an explicit product repo
```

It writes `.sa/system-model.db` and reads `.sa/decisions/*.md` in the product
repo. The graph is rebuildable, so `.gitignore` the `.db`; the decisions are
not, so commit them.

The build has three steps:

1. **Scan** — walk the repo for files, imports, route declarations (resolved
   through `app.use` mount prefixes), SQL and ORM table access, tests, and
   docs. Pattern matching, no compiler and no model, so the same repo always
   produces the same graph.
2. **Schema** — read tables, columns, and foreign keys from live Postgres.
3. **Reconcile** — a table named in code but absent from the live schema is
   *reported*, never added. That is how "never invent a table" is enforced
   rather than requested. With no database reachable the build still succeeds
   and marks every table unverified.

Edges always point **from the dependent to the dependency**, which makes
"what breaks if I change this" a single recursive query walking them backwards.

| Tool | Use |
| --- | --- |
| `build_system_model` | rebuild the graph; free and deterministic |
| `query_system_model` | a component's dependencies, dependents, and decisions; `*` for an overview |
| `simulate_impact` | blast radius by layer, plus a risk level with its arithmetic |
| `record_decision` | write the reasoning a diff cannot carry |
| `search_decisions` | why is this built this way |

### What it does not see

Routes registered through a factory, table names assembled at runtime,
dependency injection by string token, and anything crossing a message queue.
A quiet impact report is weak evidence, not proof.

## Setup

```bash
bun install
cp .env.example .env
bun run doctor
bun run help
```

`doctor` checks the checkout path, required env, and (unless `--offline`)
whether Postgres, Bifrost, and Ollama answer. `help` lists the other
commands, including the Claude Code and Codex CLIs.

Required to run the agent: a model provider (below), `DATABASE_URL`, and the
`CHROMA_*` values. `DATABASE_URL` must be a full connection URI
(`postgresql://user:password@host:5432/database`) and should point at a role
with read access only — a bare hostname is rejected at startup of the first
query rather than failing later as a DNS error.

A dependency the agent cannot reach is reported back to the model as tool
output instead of failing the request, so `/chat` still answers from whatever
sources are available.

## Models

A model id says how to reach it. A **slash** is a Bifrost id and goes through
the company gateway; a **colon** goes straight to that provider. So one phase
can stay on a local coder while the rest go through Bifrost:

```
AGENT_EXECUTE_MODEL=ollama:qwen2.5-coder   # local, never touches the gateway
AGENT_PLAN_MODEL=dashscope/qwen3.7-max     # gateway
```

Set `BIFROST_BASE_URL` and `BIFROST_API_KEY` and every phase that has no
explicit override moves to `BIFROST_MODEL`. Leave them unset and the defaults
stay on `anthropic:claude-haiku-4-5`, which needs `ANTHROPIC_API_KEY`.

| Key                   | What                                                           |
| --------------------- | -------------------------------------------------------------- |
| `BIFROST_BASE_URL`    | gateway origin; the agent POSTs to `$BASE/v1/chat/completions` |
| `BIFROST_API_KEY`     | your virtual key                                               |
| `BIFROST_AUTH_HEADER` | header the key travels in — `x-bf-vk`                          |
| `BIFROST_MODEL`       | default `provider/model` for every phase                       |
| `BIFROST_USER_AGENT`  | anything that is not a stock SDK agent                         |
| `BIFROST_MAX_TOKENS`  | `4096` — reasoning models need the headroom                    |

The bare names from the gateway handout (`AUTH_HEADER`, `MODEL`, `MAX_TOKENS`,
`USER_AGENT`) are accepted as fallbacks.

Verify the whole path — headers, model id, and native tool calling — before
trusting the agent with it:

```bash
bun run check:bifrost              # env, then a real chat and a real tool call
bun run check:bifrost -- --models  # model ids this key can actually reach
bun run check:bifrost -- --claude  # Anthropic Messages API Claude Code uses
```

### Claude Code via Bifrost

Friend-facing walkthrough: [`agents/claude/BIFROST.md`](agents/claude/BIFROST.md).

The CLI is not the LangChain `/chat` client. It speaks Anthropic Messages at
`$BIFROST_BASE_URL/anthropic`. The gateway wants the virtual key on `x-bf-vk`
(`ANTHROPIC_CUSTOM_HEADERS`); a Claude subscription bearer ignores
`ANTHROPIC_API_KEY` and returns `401 virtual key is required`. The `/anthropic`
path is required. Do not set `ANTHROPIC_AUTH_TOKEN`.

```bash
bun run check:bifrost -- --claude
./scripts/claude                   # source .env, then exec claude
```

Defaults: `CLAUDE_BIFROST_MODEL=dashscope/qwen3.8-max`,
`CLAUDE_BIFROST_SMALL_MODEL=huawei/glm-5.2`. Plugin subagents that declare
`model: haiku` ride the small/fast model. List ids the key can reach:

```bash
curl -s "$BIFROST_BASE_URL/v1/models" -H "x-api-key: $BIFROST_API_KEY" | jq '.data[].id'
```

### What bites, all handled in `agents/model.ts`

- **Model needs a provider prefix.** Bare `qwen3.7-flash` fails with _"could
  not auto resolve a provider"_. This gateway routes `dashscope`,
  `huawei_claude`, `dashscope_claude`, `huawei`, `vertex` — not `anthropic` or
  `openai`.
- **User-Agent.** Cloudflare fronts the gateway and blocks stock SDK agents
  with `403 error code 1010`. It reads like a network outage and is one header.
  It has to be set on the outgoing request: LangChain overwrites the client's
  `defaultHeaders` User-Agent with its own.
- `max_tokens` **and reasoning models.** Reasoning tokens come out of the same
  budget, so a small limit can be spent entirely on thinking and return empty
  content with `finish_reason: "length"` — a turn that silently does nothing.
  A truncated reply warns on stderr.
- **Cloudflare bot challenge.** A burst of requests gets a `403 "Just a moment..."` HTML page instead of the API; it is retried with backoff.

Embeddings do **not** go through the gateway. They stay on local Ollama because
the width has to match the existing Chroma collections; switching would mean
re-ingesting.

Jira MCP is optional. The agent calls it **only** when the user explicitly asks
for a ticket or user story (`get ticket PROJ-123`, `read user story PROJ-456`).
Configure one of:

- Remote MCP: set `JIRA_MCP_URL` only when you have a token (`JIRA_MCP_TOKEN`).
  Do not leave this pointed at `https://mcp.atlassian.com/...` without OAuth —
  that looks “configured” and then fails to load tools.
- External stdio server: `JIRA_MCP_COMMAND` and optional `JIRA_MCP_ARGS`.
- Local stdio server (this repo): `JIRA_URL` plus either
  `JIRA_PERSONAL_TOKEN` (Server/DC) or `JIRA_USERNAME` + `JIRA_API_TOKEN`
  (Cloud). If those are unset, Cloud Jira reuses `CONFLUENCE_BASE_URL` +
  `CONFLUENCE_USERNAME` / `CONFLUENCE_ACCESS_TOKEN`. Set
  `JIRA_SSL_VERIFY=false` for a self-signed cert.

```bash
bun run dev
```

## Adding an agent

Copy `agents/templates/agent.template.ts`, declare the resources it needs, and
export it from `agents/index.ts`:

```ts
export const reviewAgent = defineAgent({
  name: "review-agent",
  systemPrompt: "...",
  tools: ["describe_tables", "inspect_relationships"],
});
```

Phase specialists belong in `harness.ts`, not a second top-level agent.
Defaults grant every registered tool, every skill, shared memory, and per-thread
session state. The filesystem, planning (`write_todos`), and subagent delegation
(`task`) come from Deep Agents.

## Adding a tool

Implement it in `agents/tools/core/` and register one catalog row in
`agents/tools/catalog/` (`name`, `description`, Zod `schema`, `surfaces`,
`invoke`). LangChain and MCP are derived from that row. Grant the name on a
phase in `harness.ts` when a specialist should call it. The name is then
type-checked in every `defineAgent` spec.

## Adding a skill

Copy `agents/templates/SKILL.template.md` to
`agents/resources/skills/<name>/SKILL.md`. The plugin `claude/skills/` path is
a symlink — do not copy the file. The agent reads only the frontmatter
at startup and loads the body when a task matches the description, so write the
description as a trigger.

## Jira MCP

`get_jira_ticket` and `read_jira_user_story` call Jira REST (`jira-api.ts`)
from the same catalog used by the stdio MCP server. They must only be called
when the user explicitly asks for a ticket or user story. The `jira` skill is
the trigger for that path.

```bash
bun run mcp:jira
bun run mcp:knowledge
```

## Plugin runtimes (Claude Code, Codex)

The same tools, skills, and memory are packaged as a plugin so a separate
product repo can use Claude Code or Codex as the agent runtime. sa-agent stays
the knowledge and tool provider.

```bash
export SA_AGENT_HOME=/path/to/sa-agent   # add to ~/.zshrc
cd /path/to/product-repo

claude plugin marketplace add "$SA_AGENT_HOME"   # then /plugin install sa-agent@sa-agent

codex plugin marketplace add "$SA_AGENT_HOME"    # then:
codex plugin add sa-agent --marketplace sa-agent
```

MCP servers are spawned from `$SA_AGENT_HOME` and load `backend/.env` by
absolute path. Codex strips the environment of spawned servers and does not
expand `${SA_AGENT_HOME}` in their arguments, so it goes through
`mcp/sa-mcp`, which falls back to `~/.sa-agent/home`. Confirm with `/mcp`.
Details: `agents/claude/README.md`.

Neither runtime invokes the LangChain agent, so those sessions are not `/chat`
traces. Each MCP tool call is still recorded in LangSmith as a tool run (tags
`mcp` plus `claude-code` or `codex`) when `LANGSMITH_TRACING=true`.

## Ingestion

API contracts come from Confluence MCP (`search_docs` / `get_doc_page`).
Chroma ingest is only for DDL narrative (`search_schema_docs`).
`ingest:confluence` and `ingest:url` remain available but are not used by
the docs tools.

```bash
bun run ingest:ddl path/schema.sql  # index a DDL dump
```

## System model build

```bash
bun run model:build                 # graph the repo containing cwd
```

## Endpoints

### Health

- `GET /health`

### Chat

- `POST /chat` — multipart or JSON: `message`, optional `files[]`, optional
  `threadId`, optional `model`, optional `phase`, optional `featureKey`
  (see [Feature metrics](#feature-metrics-authorization-bearer-token)).
- `POST /chat/resume` — JSON: `threadId`, `decisions[]` (`approve` / `edit` /
  `reject`) after a HITL interrupt.

Pass the `threadId` returned by the previous response to continue a session.
Signed-in turns also upsert a row in `chat_threads` and append to `chat_messages`
so the GUI can list, reopen, and delete sessions. Run `sql/chats.sql` first.

**JSON** (`Accept: application/json`, the default): `{ ok, threadId, type,
data, artifacts, usage }` where `type` is one of `text`, `api_spec`, `sql`,
`diagram`, or `code`. Interrupts are auto-approved so non-GUI clients still
get a finished turn.

**SSE** (`Accept: text/event-stream`): events `thread`, `messages`, `step`,
`interrupt`, `values`, `usage`, `done`, `error`. `done.status` is `complete`
or `waiting`. A waiting turn is resumed with `POST /chat/resume` using the
same `Accept`. Execution timeout is inactivity, not wall clock: stream
tokens, LLM calls, and tool calls reset `AGENT_INVOKE_TIMEOUT_MS` (default
3 minutes). A pvt-plan that is still working will not be killed at 3:00.
`AGENT_INVOKE_MAX_MS` (default 30 minutes) is the hard wall clock. Both
accept underscores (`980_000`). Timeout does not include time spent waiting
for approval. Vault and workspace mounts for the paused thread are held in
memory for 30 minutes.

**`model`.** A gateway id from `GET /v1/gateway/models`, e.g.
`dashscope/qwen3.8-max`. Anything else is a `400` — an unknown id would
otherwise surface as a gateway `404` several supersteps into a run you have
already paid for. The override applies to the router *and* every phase
specialist: the router only delegates, so overriding it alone would not change
which model does the work. Omit it to use the configured `config.model.*`
defaults. Agents are cached per model and share one checkpointer, so switching
model mid-thread keeps the conversation.

**`phase`.** One of `discuss`, `plan`, `execute`, `test`, `review`,
`pvt-discuss`, `pvt-plan`, `pvt-execute` — the `owner` names in `harness.ts`.
`ship` is not selectable; a human closes git. This pins the specialist for the
turn instead of letting the router pick, which it otherwise does by reading the
message (and starts at discuss when unsure). It is a directive in the prompt,
not a hard constraint: the router almost always honours it, but it is still an
LLM deciding.

**`usage`.** Tokens and cost for the turn — `{ model, phase, durationMs, calls,
inputTokens, outputTokens, reasoningTokens, cacheReadTokens, costUsd,
costEstimated, models[] }`. It covers the specialists, not just the router,
which is where nearly all of the spend is: deepagents' `task` tool hands the
subagent a fresh message list and returns only text, so nothing a specialist
spends appears in the returned graph state. The count comes from a per-request
callback handler instead, which `task` does propagate into the child invoke.
A `504` from a timeout or the step cap carries `usage` too — those are the
turns most worth costing.

`costEstimated` means the figure is a blended rate derived from what this key
has already been billed (`total_cost / total_tokens` from the quota endpoint)
rather than a published price. The gateway publishes real pricing for only some
models — not including the default `BIFROST_MODEL` — so this is the common case.

**Vault mentions.** `@folder/file.sql` in `message` is resolved to the file's
bytes. Text files are mounted on the agent's virtual filesystem at
`/vault/folder/file` (and `/folder/file`) so `read_file` / `edit_file` /
`write_file` can change them; those edits are written back to the vault.
Images are inlined the same way an upload is. This needs an identity, so send
the same `Authorization: Bearer <token>` the vault uses — chat itself does not
require auth, and an unsigned request leaves the tokens as literal text with a
note telling the agent it could not read them. Never resolve mentions against a
default user; that reads someone else's vault.

Caps: 5 files per message, 1 MB per file, 4 MB total. A mention naming a folder
resolves to the files in it. `.pdf`, `.docx`, and `.xlsx` are uploadable but are
containers, so they are named and skipped rather than decoded as UTF-8 — export
a CSV or Markdown for those.

### Gateway

- `GET /v1/gateway/models` — `{ ok, models }`: the chat models this virtual key
  can reach, with context length and per-token pricing. Embedding models are
  filtered out; the chat picker would 404 on one.
- `GET /v1/gateway/quota` — `{ ok, quota }`: the key's budget for the period,
  its per-model usage, and the per-provider sub-budgets, flattened from Bifrost's
  `GET /api/governance/virtual-keys/quota`.

Both read the gateway with the same `x-bf-vk` headers as a completion, and both
are cached in memory (`BIFROST_MODELS_CACHE_MS`, `BIFROST_QUOTA_CACHE_MS`) so the
GUI can re-read the budget after every turn cheaply. Note the governance path
hangs off the gateway **origin**, not the `/v1` surface.

Both are `optionalAuth`, matching `/chat`. Quota exposes the key's budget and
spend, so put `requireAuth` on it before this listens on anything but localhost.

### Vault (`Authorization: Bearer <token>`)

- `GET /v1/vault/folders?q=`
- `POST /v1/vault/folders` — `{ "name": "Requirements", "description": "" }`
- `DELETE /v1/vault/folders/:folderId`
- `POST /v1/vault/files` — multipart: `folderId`, `file`, optional `description`
- `DELETE /v1/vault/files/:fileId`
- `GET /v1/vault/mentions?q=&limit=8`

Local auth uses `VAULT_DEV_TOKEN`; production uses a Supabase access token.
Create the `vault` bucket, then run `sql/vault.sql` in the Supabase SQL editor.

### Artifacts (`Authorization: Bearer <token>`)

Phase outputs and files from `write_files`. Bytes live in the `artifacts` bucket; metadata in Postgres.

- `GET /v1/artifacts/files?threadId=`
- `GET /v1/artifacts/files/:fileId`
- `GET /v1/artifacts/files/:fileId/content?version=`
- `GET /v1/artifacts/files/:fileId/download?version=`
- `PUT /v1/artifacts/files/:fileId` — `{ "content": "..." }` (text files; new version)
- `POST /v1/artifacts/files/:fileId/copy` — optional `{ "name": "..." }`
- `DELETE /v1/artifacts/files/:fileId`
- `DELETE /v1/artifacts/files/:fileId/versions/:version`
- `GET /v1/artifacts/mentions?q=&limit=8`

Create the `artifacts` bucket, then run `sql/artifacts.sql` in the Supabase SQL editor.
Mention tokens are `@Artifacts/{filename}`.

### Notification sounds (`Authorization: Bearer <token>`)

HITL cues for the Workflow board. Bytes live at
`NOTIFICATIONS_SOUND/PENDING.mp3` and `READY.mp3` in the `core` bucket
(`SUPABASE_SOUNDS_BUCKET` / `SUPABASE_SOUNDS_FOLDER`).

- `GET /v1/sounds/pending`
- `GET /v1/sounds/ready`

### Project folders (`Authorization: Bearer <token>`)

Registered absolute paths on the machine running this process. The Chat GUI
and backend must share a disk. Optional `WORKSPACE_ALLOWED_ROOTS` limits which
prefixes can be registered.

- `GET /v1/workspaces`
- `POST /v1/workspaces/pick` — opens the macOS Finder folder panel; `{ "path": "/Users/…/repo" }` or `{ "path": null }` if cancelled
- `POST /v1/workspaces` — `{ "name": "admin-service", "path": "/Users/you/src/admin-service" }`
- `DELETE /v1/workspaces/:workspaceId`
- `GET /v1/workspaces/mentions?q=&limit=20`

Run `sql/workspaces.sql` in the Supabase SQL editor.
Mention tokens are `@Projects/{name}` and `@Projects/{name}/relative/path`.
`POST /chat` accepts `workspaceId` so specialists' `ls` / `read_file` / `glob` /
`grep` (and `workspace_*`) see that folder as `/`. Phase artifacts stay at
`/artifacts/*.md`.

### Chat sessions (`Authorization: Bearer <token>`)

Stored conversation list for the Chat GUI. Metadata and message JSON live in
Postgres (`chat_threads`, `chat_messages`); LangGraph `MemorySaver` still holds
in-process agent state. After a restart, the next `/chat` turn seeds the graph
from stored messages.

- `GET /v1/chats?limit=20&cursor=` — newest first; `{ ok, data, nextCursor }`
- `POST /v1/chats` — empty thread titled `New chat`
- `GET /v1/chats/:threadId` — thread plus messages in order
- `DELETE /v1/chats/:threadId` — messages cascade; artifacts are left in place

Run `sql/chats.sql` in the Supabase SQL editor. Cursor is `updated_at|id`.

### Feature metrics (`Authorization: Bearer <token>`)

Per-feature delivery numbers for ROI. Run `sql/metrics.sql` first; until then
`/chat` logs one warning and records nothing.

Every signed-in `/chat` turn that runs a specialist writes a `feature_turns`
row once it finishes, including HITL resumes. The row holds the phase, start
and finish times, graph time, time paused on a human decision, tokens, cost,
and how many HITL actions were approved, edited, or rejected. If the router
picked the phase itself, it comes from the `task` calls. A turn is attributed
to the feature named by `featureKey` (usually the Jira key). Without one, it
goes to the feature its thread already belongs to, or to a new feature keyed
by the thread id. Plain chat turns that run no specialist are not recorded. A
turn left paused on an approval is recorded only when it is resumed.

- `GET /v1/features?productId=` — `{ features, totals }`. Each feature has lead
  time, agent and wait hours, cost, decision counts, and per-phase timestamps
  with first-pass approval. `totals` compares `agent` and `manual` features
  on median lead time, hours saved, first-pass plan rate, and escaped defects.
- `POST /v1/features` — `{ featureKey, title?, mode?, baselineHours?, productId? }`.
  Register before work starts so the as-is estimate exists up front. Use
  `mode: "manual"` for the pilot's control group.
- `GET /v1/features/:featureId`
- `PATCH /v1/features/:featureId` — `title`, `mode`, `status`
  (`active` / `shipped` / `abandoned`; `shipped` stamps `shippedAt`),
  `baselineHours`, `actualHours`, `escapedDefects`, `shippedAt`.
- `POST /v1/features/:featureId/gates` — `{ phase, outcome: "approved" | "rework", note? }`.
  The human gate between phases. First-pass approval means the first gate
  recorded for a phase was `approved`.

## Planning grading set

`agents/evaluators/planning/` grades a `plan.md` without a model, so a plan
always gets the same score. Structure checks come from the `planning` skill:
sections, Mermaid diagrams with quoted labels, task shape, checkpoints, and
Impact and risk. Grounding and coverage come from the case: what existed
before the feature, what the shipped feature added, and what it left out.
A plan fails if it invents an endpoint or table, designs an out-of-scope
item, or has no tasks, whatever its score.

```bash
bun run grade:plan                                              # calibrate: grade every reference plan
bun run grade:plan --case multi-product --plan ../docs/sa/plan.md   # grade a generated plan
bun run grade:plan --case multi-product --plan path/to/plan.md --record   # append to results.jsonl
```

A case is a folder in `cases/` with a `case.json` (schema in `grade.ts`), the
`input.md` the plan phase receives, and optionally the `reference.md` the team
approved. Build cases from shipped Jira tickets. Take `known` from the commit
before the feature and `expected` from the commit that shipped it.
