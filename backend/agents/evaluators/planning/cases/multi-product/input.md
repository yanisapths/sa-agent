# Discuss: multi-product support

Reconstructed from the approved plan shipped in commit b4e1c59. Hand this to
the plan phase as the approved discuss.

## Request

A user keeps several products (Aster, Club&co, Groundwork) in one workspace and
switches between them in one click. Each product owns its repos, an optional
database, an optional Confluence space, an optional Jira site, its Chroma index
collections, and optional model defaults.

## Today

- Everything is one global config: `DATABASE_URL`, `CONFLUENCE_*` and
  `CHROMA_*` in `backend/config.ts`.
- One `pg` pool in `backend/database/postgres.ts`, two module-level Chroma
  stores in `backend/database/chroma.ts`.
- Static phase tool lists in `backend/agents/harness.ts`.
- Folders the agent works in are rows of the `workspaces` table, served by
  `/v1/workspaces`. Chat threads and artifacts are per user, not per product.

## Scope

- Every `/chat` request runs inside one active product.
- The agent is only granted the tools the active product can back, and its
  prompts say what is missing instead of failing.
- An existing `.env` keeps working without any user action.
- Claude Code and Codex plugin runtimes need the same per-product behaviour
  from a file in the product repo.
- Credentials must never be stored in Supabase.

Out of scope: multi-user sharing of products, billing, and auto-importing docs
into Chroma.

## Open questions for plan

1. Product name in UI and API.
2. Where database secrets live.
3. Whether Confluence credentials can be shared across products.
4. What happens to an install that never creates a product.
