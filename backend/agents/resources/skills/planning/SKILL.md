---
name: planning
description: Break approved requirements into an ordered handoff plan. Use when writing or revising a plan, turning a spec into implementable tasks, estimating scope, or deciding what to build now. Only smart wins — high impact and high feasibility — become tasks.
---

# Planning

The plan is the thought the next agent inherits. Execute, test, and review
read this file and do not re-decide scope, order, or boundaries. Write it so
a coder can implement one task, verify it, and stop, without asking what you
meant.

A good plan is small. Most of the approved discuss will not become tasks.

## When to use

- An approved discuss (or a spec the human named) needs to become work.
- A change is too large or too vague to start implementing.
- The order is not obvious, or more than one session will do the work.
- You are revising a plan the human asked you to revise.

**Skip it** when the change is one obvious file and the human asked for that
edit directly. Do not plan during execute. This phase does not write
application source.

## Smart wins only

Score every candidate slice before it earns a task. Two axes, each pass or
fail. A slice is a **smart win** only when both pass. Everything else is cut.

**Impact passes** when at least one is true:

- The approved discuss has it in scope, and the user outcome fails without it.
- It is the smallest foundation a later in-scope smart win depends on.
- `simulate_impact` shows the change reaches an API, job, or table other
  in-scope work depends on, and this slice is what contains that reach.

**Impact fails** when the approved flow still works without it, it sits
outside the discuss scope, it duplicates a path that already exists, or it
is polish, cleanup, or a "while we're here".

**Feasibility passes** only when all of these are true:

- Every table, column, and endpoint you name was found with `describe_tables`,
  `inspect_relationships`, or `search_docs` / `get_doc_page`, or the delta
  extends a pattern you read in the repo. Nothing is invented.
- `search_decisions` does not forbid it, or the plan argues against the
  recorded decision in one sentence the human can accept or reject.
- Acceptance criteria fit in three bullets.
- It touches one subsystem.
- Scope is S or M (five files or fewer).

**Feasibility fails** when any of these are true:

- An open question blocks the acceptance criteria.
- It needs a table, column, or endpoint you did not find.
- It is L or XL, or the title joins two outcomes with "and".
- It reverses a recorded decision without a new argument.
- It touches two independent subsystems (for example auth and billing).

|  | Feasibility passes | Feasibility fails |
| --- | --- | --- |
| Impact passes | **Smart win.** One task. | **Cut.** Name the blocker. Do not design a workaround. |
| Impact fails | **Cut.** Easy is not a reason to build it. | **Cut.** |

The task list, the design, the diagram, and the file list contain smart wins
only. A cut item gets one line in **Cut**: the name and which axis failed.
No acceptance criteria, no files, no diagram, no "how we would build it".
If a sentence starts explaining the cut item, delete the sentence.

When the filter leaves nothing, do not invent tasks. Write **Cut** and the
questions that would make a smart win possible, then stop.

## Process

### 1. Read, do not write

Before any task exists:

- Read the approved discuss, or the spec the human named.
- `query_system_model` and `search_decisions` on the area.
- `simulate_impact` on every table, column, endpoint, service, and file a
  smart win would touch. A plan that does not state its blast radius is not
  a plan.
- `inspect_relationships` before any join, nested payload, or service boundary.
- `search_docs` then `get_doc_page` for the conventions you will follow.
  Cite pages you actually read.
- If a repo is attached, find the real test and build commands (package
  scripts, Makefile, `CLAUDE.md`). Name those commands in verification.
  If you cannot find them, write "unknown — confirm with the human". Do not
  invent `npm test`.

Do not write application source in this phase.

### 2. Score, then slice

List the candidate slices from the discuss. Score each one. Drop the failures
into **Cut** immediately so they cannot leak into a task title.

Order what remains by dependency, foundations first:

```
schema or contract the slice needs
    │
    ├── types and validation
    │       │
    │       ├── endpoint or job
    │       │       │
    │       │       └── caller (UI, client, cron)
    │       │
    │       └── the test that locks the rule
    │
    └── migration or seed, when the slice needs it
```

Build one complete path at a time. A horizontal plan ("all schema, then all
endpoints, then all UI") leaves nothing testable until the end. A vertical
slice leaves a working path after each task:

- Weak: task 1 is the whole schema, task 2 is every endpoint, task 3 is every screen.
- Strong: task 1 is one user outcome (the schema, endpoint, and screen that outcome needs). Task 2 is the next outcome.

Each slice is something a person can try, not a layer.

### 3. Write the tasks

One smart win, one task. Shape:

```markdown
#### Task [N]: [Outcome, not a layer]

**What:** One paragraph. What is true when this task is done, and what it
must not change.

**Acceptance criteria:**
- [ ] [Specific, testable condition]
- [ ] [Specific, testable condition]

**Verification:**
- [ ] Tests: [the command you found, or "unknown — confirm with the human"]
- [ ] Build: [the command you found, or "unknown — confirm with the human"]
- [ ] Manual: [what to click or query]

**Depends on:** None, or Task [N]

**Files:**
- `src/path/to/file.ts`

**Scope:** S or M
```

Acceptance criteria answer "did we build the right thing?". Three bullets or
fewer. A criterion a tester cannot turn into a case is too vague; rewrite it
or cut the task.

### 4. Order and checkpoint

1. Dependencies first.
2. Each task leaves the system working.
3. A checkpoint after every two or three tasks.
4. The riskiest smart win is early, so a wrong assumption fails before the rest.

```markdown
### Checkpoint: After Tasks 1–3
- [ ] Tests and build for the commands named above
- [ ] The flow these tasks promised works end to end
- [ ] Blast radius matches **Impact and risk**
- [ ] Stop for the human before the next phase
```

## Sizing

| Size | Files | Meaning |
| --- | --- | --- |
| **XS** | 1 | One function or config change |
| **S** | 1–2 | One component or endpoint |
| **M** | 3–5 | One vertical slice |
| **L** | 5–8 | Too big. Split or cut. |
| **XL** | 8+ | Too big. Split or cut. |

L and XL are not smart wins. Split into S or M slices that each still pass
both axes. A piece that only exists to make a large idea smaller, and that
fails impact, goes to **Cut** rather than into the list as filler.

Split again when the task would take more than one focused session, the
acceptance criteria will not fit in three bullets, it touches two subsystems,
or the title contains "and".

## One file, and do not clobber another plan

Write a single plan:

- Product repo (Claude Code, Codex): `docs/sa/plan.md`
- GUI harness: the plan artifact (`/artifacts/plan.md`)

Tasks live in that file. Do not also write `tasks/plan.md` or `tasks/todo.md`.
The next phase reads this file, not the chat.

**Never overwrite an incomplete plan.** If that file exists and still has
unchecked tasks:

- The human asked to revise or extend this same plan → edit it in place.
- The unchecked tasks are different work → stop and ask. Do not delete,
  overwrite, or rename the file. The human decides whether to finish the old
  plan, discard it, or tell you where the new one goes.

## What the file contains

```markdown
# Implementation Plan: [Name]

Source: [discuss artifact or spec path]

## Overview
[What the discuss asked for, and the smart-win slice this plan actually builds.]

## Design decisions
- **[Decision].** Alternatives considered. Why this one. Consequence accepted.

## Diagram
[Mermaid. Every label double-quoted. Quote edge labels too.]

## Task list

### Phase 1: [Name]
#### Task 1: [Outcome]
[Task shape from above.]

### Checkpoint: [Name]
- [ ] Tests, build, and the flow this phase promised

## Impact and risk
| Area | What changes | Risk | Why |
| --- | --- | --- | --- |
| API / database / services / frontend / tests / docs | | High / Med / Low | |

Decisions this plan relies on or argues against: [ids or "none found"].
Files with no test covering them are tasks, not a footnote.

## Cut
| Item | Why |
| --- | --- |
| [Name only] | Low impact. [one clause] |
| [Name only] | Low feasibility. [the blocker] |

## Open questions
- [Only questions that block execute, or that would turn a cut item into a smart win.]

## Handoff
- Execute implements tasks in order, stays inside **Files** and **Impact and risk**, and stops at each checkpoint.
- Test turns each acceptance criterion into a case, or lists it as a gap.
- Review checks the change did not exceed the blast radius.
```

Design decisions and the diagram follow the `solution-architect` skill.
`backend-code-review`'s "review design before implement" gate is the bar for
the spec: endpoints with method, the flow, schema and migration, and where
the UI calls the API. Apply that gate to smart wins only.

## Parallel work

- Safe to parallelize: independent smart wins, tests for a slice already implemented, docs for a finished slice.
- Sequential: migrations, shared state, anything later in the dependency graph.
- Coordinate: slices that share a contract. Write the contract as its own task, then the callers can proceed apart.

## Rationalizations

| Excuse | What to do instead |
| --- | --- |
| "I'll figure it out as I go" | That is how execute re-plans inside a coding session. Write the task. |
| "The tasks are obvious" | Write them anyway. Hidden dependencies show up on the page, not in your head. |
| "Planning is overhead" | This file is the work product of this phase. |
| "I can hold it in my head" | The next session will not have your head. |
| "This small extra is cheap" | Cheap and low impact is still a cut. |
| "We will need the hard part eventually" | Eventually is not this plan. Cut it and name the blocker. |
| "The old plan looks stale" | Unchecked tasks may be mid-build in another session. Stop and ask. |

## Red flags

- A task whose title is "implement the feature".
- A task with no acceptance criteria or no verification.
- A task that names a table, column, or endpoint you did not find.
- A low-impact or low-feasibility idea with a design, a file list, or a diagram.
- Every task is L or XL.
- No checkpoint between phases.
- Horizontal layers (all schema, then all API, then all UI).
- Dependency order ignored.
- An existing unfinished plan overwritten without the human saying so.
- Application source written from this phase.

## Before you stop

- [ ] Every task is a smart win, scored against both axes.
- [ ] **Cut** is names and reasons only.
- [ ] Every task has acceptance criteria, verification, dependencies, files, and a scope of S or M.
- [ ] `simulate_impact` is reflected in **Impact and risk**.
- [ ] At least one Mermaid diagram, every label double-quoted.
- [ ] Checkpoints exist between phases.
- [ ] No unfinished plan for different work was overwritten.
- [ ] No application source was written.
