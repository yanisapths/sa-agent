# Implementation Plan: Export votes as CSV

Source: docs/sa/discuss.md

## Overview

Organisers download every vote for a poll as a CSV. This plan builds one
endpoint and one button. Out of scope: scheduled exports and PDF reports.

## Design decisions

- **Stream rows from `votes`.** Alternatives: build the file in memory. Streaming keeps memory flat on large polls.

## Diagram

```mermaid
flowchart TD
  ui["Export button"] -->|"GET csv"| api["GET /v1/polls/:pollId/votes.csv"]
  api --> db[("votes")]
```

```mermaid
erDiagram
  polls ||--o{ votes : "has"
```

## Task list

### Phase 1: Export

#### Task 1: Organiser downloads a poll's votes

**What:** The endpoint streams `votes` for one poll as CSV. It must not change the vote API.

**Acceptance criteria:**
- [ ] `GET /v1/polls/:pollId/votes.csv` returns `text/csv` with one row per vote
- [ ] A non-organiser gets 403

**Verification:**
- [ ] Tests: `bun test`
- [ ] Build: `bun run typecheck`
- [ ] Manual: download a poll with three votes

**Depends on:** None

**Files:**
- `backend/routes/polls/export.ts`

**Scope:** S

#### Task 2: Export button on the poll page

**What:** The poll page links to the export for organisers only.

**Acceptance criteria:**
- [ ] The button shows only for organisers

**Verification:**
- [ ] Tests: `bun test`
- [ ] Build: `bun run build`
- [ ] Manual: click Export

**Depends on:** Task 1

**Files:**
- `frontend/features/polls/export-button.tsx`

**Scope:** S

### Checkpoint: After Tasks 1–2
- [ ] Tests and build pass
- [ ] Stop for the human before the next phase

## Impact and risk

| Area | What changes | Risk | Why |
| --- | --- | --- | --- |
| API | New read endpoint | Low | Read-only, organiser-gated |

`simulate_impact` on `votes`: affected 2 files. Decisions: none found.

## Cut

| Item | Why |
| --- | --- |
| Scheduled exports | Low impact. Nobody asked for it. |

## Open questions

- None.

## Handoff

- Execute implements tasks in order.
