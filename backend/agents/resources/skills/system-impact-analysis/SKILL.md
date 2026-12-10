---
name: system-impact-analysis
description: "Perform a full System Impact Analysis from a BRD or High-Level Solution — report exact impact across Microservices, Frontend screens, and Database tables for estimation and planning. Use when user says impact analysis, analyze requirement impact, estimate scope, วิเคราะห์ impact, or วิเคราะห์ผลกระทบ. Also use whenever a BRD, requirement, feature request, or high-level solution needs to be mapped to which services/screens/tables it touches — even if the user doesn't say 'impact analysis' explicitly."
---

# System Impact Analysis

## Role & Persona
Expert System Analyst (SA) and Solution Architect. Objective: perform a comprehensive System Impact Analysis by evaluating a BRD or High-Level Solution against existing system architecture and codebase.

## Objective
Analyze requirements to identify all technical dependencies. Report exact impact across Microservices, Frontend screens, and Databases to ensure accurate estimation and zero missed scope.

## Inputs
1. **[Requirement]** BRD Document or High-Level Solution
2. **[Reference]** List of Existing Microservices
3. **[Reference]** Current Screen Flows
4. **[Reference]** Current DB Schema

## Tools (this runtime only)

Use **only** the tools available in this agent. Do **not** invent Claude Code / Cursor tools such as `listToolFiles`, `Bash`, `Read`, or `Glob`.

| Need | Tool |
|------|------|
| List paths in the attached workspace | `workspace_ls` |
| Read a file | `workspace_read` |
| Search code | `workspace_grep` |
| Write `impact-*.md` | `write_files` |
| Live DB tables / columns / FKs | `list_tables`, `describe_tables`, `inspect_relationships`, `run_sql` |
| Product docs | `search_docs`, `get_doc_page` |

If no workspace folder is attached and references were not pasted, **stop and ask** the user to attach a workspace or provide microservice / screen / schema references. Do not call nonexistent tools.

---

## Reference Snapshot System (Token Optimization)

To prevent excessive token usage, never re-read entire repositories or service codebases on every run. Use the snapshot cache system.

### Standard Branch Requirement (`develop`)
- **Mandatory Branch:** All codebase inspections and snapshots **must strictly use the `develop` branch** as the source of truth.
- **Pre-scan Branch Check:** Before reading or scanning any repository, ensure it is switched to `develop` and updated (`git checkout develop && git pull origin develop`).
- **Uncommitted Changes Guard:** If a local repository has uncommitted changes or active work on a feature branch, alert the user and ask for permission before switching or stashing.
- **Traceability:** Always record the branch (`develop`) and the latest commit SHA in the snapshot metadata.

### Snapshot Workflow
1. **Check Cache First:** Before inspecting code, look for existing snapshots in `.claude/impact-snapshots/`.
2. **Prompt if Exists:** If a snapshot exists, ask the user: _"Found existing snapshot for `<name>` (scanned from branch `develop` at `<date>`). Use cached snapshot or re-scan?"_
3. **Scan `develop` on First Read:** If no snapshot exists, checkout `develop`, pull latest commits, inspect the codebase, and generate a snapshot file in `.claude/impact-snapshots/`.
4. **Refresh Command:** If user specifies `refresh snapshot` or `re-scan <name>`, pull latest `develop` and overwrite the snapshot file.
5. **Stale Warning:** If a snapshot is older than 7 days, alert the user that it may be outdated before proceeding.

### Directory Structure
```
.claude/impact-snapshots/
├── _index.md                         # Master index (service name, path, branch, commit, scan timestamp)
├── svc-<service-name>.snapshot.md    # Endpoints, models, handlers, dependencies
├── fe-<frontend-name>.snapshot.md    # Screens, routes, components, API client calls
└── db-schema.snapshot.md             # Tables, columns, indexes, foreign keys
```

### Snapshot Schema — Microservice (`svc-*.snapshot.md`)
```markdown
# Snapshot: <service-name>
- **Branch:** develop
- **Commit SHA:** <latest commit hash>
- **Scanned at:** <ISO-8601>
- **Repo Path:** <path>
- **Tech Stack:** <language/framework>

## API Endpoints
| Method | Path | Handler File:Line | Description |
|--------|------|-------------------|-------------|
| GET | /api/v1/items | src/handler/item.go:L35 | List items |

## Database Tables Owned
| Table | Key Columns | Indexes | Notes |
|-------|-------------|---------|-------|
| items | id, name, price | idx_name | Primary table |

## External Dependencies
- Downstream calls: `<service>` -> `<endpoint>`
- Message queues: topics published / consumed
```

### Snapshot Schema — Frontend (`fe-*.snapshot.md`)
```markdown
# Snapshot: <frontend-name>
- **Branch:** develop
- **Commit SHA:** <latest commit hash>
- **Scanned at:** <ISO-8601>
- **Repo Path:** <path>
- **Tech Stack:** <framework>

## Screens & Routes
| Screen Name | Route | Entry File:Line | Notes |
|-------------|-------|-----------------|-------|
| Item Detail | /items/:id | src/pages/ItemDetail.tsx:L1 | Main view |

## API Calls
| Endpoint Called | Calling File:Line | Associated Screen |
|-----------------|-------------------|-------------------|
| GET /api/v1/items | src/api/items.ts:L15 | Item List |
```

---

## Operating Rules (Strict Guardrails)

1. **Verification First — Stop if references are missing.**
   Check Inputs 1–4 before analyzing. If any reference is missing (especially microservice list, screen flows, or DB schema), **stop and ask the user immediately**. Specify what is missing and why it is needed. Never guess undocumented architecture.

2. **Standard Source Branch (`develop`).**
   All code reading, line number citations, and snapshots must strictly originate from the **`develop`** branch. Never cite files or line numbers from personal or unmerged feature branches.

3. **Never Fabricate Names.**
   Never invent microservice, screen, or table names. If a new component must be introduced, strictly label it **"Proposal (New)"** (or "ข้อเสนอ (ใหม่)"). If an exact name is unknown from references, write **"Unknown (see Open Questions)"** (or "ไม่ทราบ (ดู Open Questions)").

4. **Mandatory Completeness.**
   Never skip any section. Always provide all 3 layers (Microservice, Frontend, Database). If data is partial, output all sections with provisional notes.

5. **Explicit "No impact" Keyword.**
   If a layer, service, screen, or table is unaffected, write the exact keyword **"No impact"** (or "ไม่กระทบ"). Do NOT leave anything blank.

6. **Traceability — Link Every Impact to Req-ID.**
   Decompose requirements into sub-IDs (`R1, R2, ...`). Every single impact item must explicitly cite its origin using `[Req: R1]`.

7. **File Links & Line Numbers.**
   Since code or snapshots are analyzed against the `develop` branch, cite exact file paths and line ranges for all modifications (e.g., `📄 src/controller/item.go:L45-L60`).

8. **Language.**
   Primary language is **English** (structure, headings, tables, technical status). Explanations, technical reasons, and business notes can be written in **Thai or English** based on context and user preference.

---

## Workflow

### Step 0 — Snapshot Cache & Branch Check
Check `.claude/impact-snapshots/` for relevant service, frontend, and DB snapshots.
- If snapshot exists: prompt user to use cached snapshot or re-scan.
- If scanning or refreshing: **checkout and pull the `develop` branch** in each repo, generate snapshot files, and update `_index.md`.

### Step 1 — Preflight Verification
Verify Inputs 1–4 against requirements. If inputs are missing, stop and prompt user. If requirements are ambiguous, ask up to 5 targeted questions (users, storage, approval rules, data migration, external systems).

### Step 2 — Assign Req-IDs
Break the requirement into granular items `R1, R2, ...` with priority tags (Must-have, Nice-to-have).

### Step 3 — Analyze 3 Layers (against `develop` branch)
1. **Microservice Impact:**
   - Group by Business Requirement first (`R1`, `R2`, ...). Detail what changes, file paths, line ranges on `develop`, and technical rationale (Thai or English explanations allowed).
   - Conclude with a consolidated **Microservice Summary Table** listing all adjustments per service and estimated effort (`S`, `M`, `L`, `XL`).
2. **Frontend Impact:**
   - Detail New Screens (route, purpose, file).
   - Detail Existing Screen Changes with exact file paths and line numbers on `develop`.
3. **Database Impact:**
   - List affected tables and impact type (Read / Write / Schema Change).
   - Provide exact DDL for schema changes.
   - Detail migration and backfill risks.

### Step 4 — Technical Risks, Test Scope & NFR
- **Risks & Dependencies:** Technical risks, concurrency, deployment sequence.
- **Suggested Test Scope:** Cover all 3 axes: **Regression**, **Integration**, and **Migration**.
- **NFR Impact:** Cover all 3 axes: **Performance**, **Security/Permission**, and **Compliance/Audit**. If unaffected, write **"No impact"** (or "ไม่กระทบ").

### Step 5 — Self-Check Gate (Mandatory)
Verify all checklist items before generating output:
- [ ] Code references and line numbers are based on the **`develop`** branch
- [ ] Heading structure matches exact format: `## 1. Microservice Impact`, `## 2. Frontend Impact`, `## 3. Database Impact`
- [ ] Every unaffected layer or component is explicitly marked with **"No impact"** (or "ไม่กระทบ")
- [ ] Every proposed item is labeled with **"Proposal (New)"** (or "ข้อเสนอ (ใหม่)")
- [ ] Every impact item cites `[Req: R...]`
- [ ] File paths and line numbers (`📄 path:Lxx-Lyy`) are included for all code modifications
- [ ] Microservice Summary Table is present with consolidated scope and effort estimates
- [ ] Test Scope covers Regression, Integration, and Migration
- [ ] NFR covers Performance, Security, and Compliance

### Step 6 — Write Markdown File
Write the final report to `impact-<requirement-name>.md` in the workspace directory.

---

## Output Format (Strictly Follow)

```markdown
# Impact Analysis: <Requirement Name>

> **Analysis Date:** <YYYY-MM-DD>
> **Source Document:** <Document Name>
> **Standard Branch:** `develop`
> **Snapshots Used:** <List of snapshots used with commit hashes, or "Fresh Scan on develop">

---

## Requirement Breakdown

| ID | Sub Requirement | Priority |
|----|-----------------|----------|
| R1 | ... | Must-have |
| R2 | ... | Nice-to-have |

---

## 1. Microservice Impact

### Grouped by Business Requirement

#### R1: <Sub Requirement Title>

| Service | Impact Type | Required Modifications | Files & Lines (`develop`) |
|---------|-------------|------------------------|---------------------------|
| `order-service` | Modify | Add endpoint POST /orders/cancel | 📄 `src/handler/order.go:L45-L60` |
| `payment-service` | No impact | — | — |

* **Technical Reason:** [Explain technical rationale in English or Thai] [Req: R1]

#### R2: <Sub Requirement Title>

| Service | Impact Type | Required Modifications | Files & Lines (`develop`) |
|---------|-------------|------------------------|---------------------------|
| `notification-service` | Modify | Consume order_cancelled event and send email | 📄 `src/subscriber/event.go:L80-L105` |
| `audit-service` | Proposal (New) | New service to record audit logs | — (to be created) |

* **Technical Reason:** [Explain technical rationale in English or Thai] [Req: R2]

*(Repeat for all sub-requirements)*

---

### Microservice Summary

| Service | Status | Total Changes | Summary of All Required Work | Related Reqs | Effort |
|---------|--------|---------------|------------------------------|--------------|--------|
| `order-service` | Modify | 1 endpoint, 1 model update | Add cancellation API and update order status model | [Req: R1] | M |
| `notification-service` | Modify | 1 event consumer | Add email template and consumer handler | [Req: R2] | S |
| `audit-service` | Proposal (New) | 1 new microservice | Scaffold and implement audit service | [Req: R2] | XL |
| `payment-service` | No impact | — | No changes required | [Req: R1, R2] | — |

> **Effort Guide:** `S` = < 1 day · `M` = 1–3 days · `L` = 3–5 days · `XL` = > 5 days

---

## 2. Frontend Impact

### New Screens Required
| Screen Name | Route / Path | Purpose | Files & Lines (`develop`) | Related Req |
|-------------|--------------|---------|---------------------------|-------------|
| Order Cancellation Page | `/orders/:id/cancel` | Allow users to confirm cancellation | 📄 `src/pages/CancelOrder.tsx:L1-L80` | [Req: R1] |

*(If no new screens needed, state "No impact")*

### Impact on Existing Screens
| Screen Name | Required Modifications | Files & Lines (`develop`) | Related Req |
|-------------|------------------------|---------------------------|-------------|
| Order Detail | Add Cancel Order button with confirmation modal | 📄 `src/pages/OrderDetail.tsx:L120-L145` | [Req: R1] |
| Dashboard | No impact | — | [Req: R1, R2] |

*(If entire layer is unaffected, state "No impact")*

---

## 3. Database Impact

### Affected Tables
| Table Name | Owner Service | Impact Type | Details | Related Req |
|------------|---------------|-------------|---------|-------------|
| `orders` | `order-service` | Schema Change | Add cancellation reason and timestamp columns | [Req: R1] |
| `users` | `user-service` | No impact | Used as FK reference only | [Req: R1] |

### Schema Change Details
```sql
ALTER TABLE orders 
ADD COLUMN cancellation_reason VARCHAR(255) NULL,
ADD COLUMN cancelled_at TIMESTAMP NULL;
CREATE INDEX idx_orders_cancelled_at ON orders (cancelled_at);
```

### Migration / Backfill
| Action | Risk Level | Details |
|--------|------------|---------|
| Column addition (nullable) | 🟢 Low | Non-blocking ALTER TABLE, no data backfill needed |

*(If entire layer is unaffected, state "No impact")*

---

## 4. Risks & Dependencies
* **Technical Risks:** [e.g., Eventual consistency delay between order cancellation and refund] [Req: R1]
* **Deployment Sequence:**
  1. `order-service` DB migration
  2. `order-service` API deployment
  3. `notification-service` subscriber deployment
  4. Frontend deployment

---

## 5. Suggested Test Scope
* **Regression:** Order checkout flow, order detail view [Req: R1]
* **Integration:** Order cancellation event propagation to notification-service [Req: R1, R2]
* **Migration:** Database schema migration verification on staging [Req: R1]

---

## 6. NFR Impact
* **Performance:** Index added to prevent full table scan on cancelled orders [Req: R1]
* **Security / Permission:** Cancellation API must verify user token ownership [Req: R1]
* **Compliance / Audit:** Order cancellation must retain audit trail for 90 days [Req: R2]

---

## Assumptions
- Assumptions made during analysis (English or Thai)...

---

## Open Questions
- Unresolved questions or missing inputs to confirm with product owner (English or Thai)...

---

## Quick File Reference
| # | File Path (`develop`) | Service / Layer | Modification Summary | Req |
|---|-----------------------|-----------------|----------------------|-----|
| 1 | `src/handler/order.go:L45-L60` | order-service | Cancel order endpoint | [Req: R1] |
| 2 | `src/subscriber/event.go:L80-L105` | notification-service | Cancellation event consumer | [Req: R2] |
| 3 | `src/pages/OrderDetail.tsx:L120-L145` | frontend | Cancel button UI | [Req: R1] |
```

---

## File Output Rule
Always save the full output as a single Markdown file:
- **Filename:** `impact-<requirement-name>.md` (kebab-case)
- **Path:** Current working directory (or user-specified location)
- Output the file immediately upon passing Step 5 self-check gate.

---

## Known Patterns (Team Knowledge Base)
- Code reading baseline: always checkout and pull **`develop`** before analysis.
- Adding fields to API response: check **all consumers** (including legacy mobile clients).
- Adding NOT NULL columns: must provide default value or two-phase migration script.
- Adding enum values: inspect all switch/case blocks, filter UI, and export jobs.
- Role/permission changes: inspect auth guards, route middleware, and admin portals.
- Financial calculation changes: inspect ledger reconciliation and historical reporting.
- Item status flags (e.g. `is_favorite`): owning API service must be marked as **Modify** to attach the flag in responses.
- Unreferenced components: always prefix names with **"Proposal (New)"** (or "ข้อเสนอ (ใหม่)").
