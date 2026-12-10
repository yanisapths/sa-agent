# 📊 System Impact Analysis Skill — User & Instructor Guide

Comprehensive guide on how to prepare inputs, run the **`system-impact-analysis`** skill, manage codebase snapshots, and interpret the generated impact report.

---

## 🎯 Overview & Purpose

The **System Impact Analysis** skill acts as an automated **System Analyst (SA) and Solution Architect**. It analyzes a Business Requirement Document (BRD) or feature request against an existing system architecture and codebases to:
1. Identify all technical dependencies across **Microservices**, **Frontend screens**, and **Databases**.
2. Group microservice modifications by **Business Requirement (BR)** and provide a consolidated **Microservice Summary Table** with effort estimates (`S`, `M`, `L`, `XL`).
3. Pinpoint exact **file paths and line numbers** (`📄 path/to/file:Lxx-Lyy`) for developers.
4. Highlight technical risks, database migration risks, test scopes (Regression, Integration, Migration), and Non-Functional Requirements (NFR).
5. Output a structured Markdown report (`impact-<requirement-name>.md`).

---

## 🚀 How to Trigger the Skill

Invoke the skill naturally in chat using any of these trigger phrases:

- *"Analyze the impact of this requirement"*
- *"Impact analysis for [feature name]"*
- *"Estimate scope for this BRD"*
- *"วิเคราะห์ impact"* / *"วิเคราะห์ผลกระทบ"*
- Or simply provide a BRD and ask: *"Which services, screens, and tables need to change?"*

---

## 📥 Required Inputs & Preparation

To prevent inaccurate assumptions or hallucinations, the skill follows a **Verification First** rule: if any critical reference is missing, the agent will pause and prompt for clarification.

### 1. The 4 Essential Inputs

| # | Input | Description | Best Format to Provide |
|---|---|---|---|
| **1** | **Requirement / BRD** | Business requirements, user stories, acceptance criteria, or high-level solution | Markdown text, pasted document, or file path |
| **2** | **Microservice Inventory** | List of existing microservices, repo locations, owned endpoints, and database models | Local repository paths (e.g. `/Users/.../service-a`) or snapshot file |
| **3** | **Current Screen Flows** | UI/UX screen flows, routing paths, or frontend repository path | Frontend repo path, list of screens & routes, or Figma/PRD flow notes |
| **4** | **Current DB Schema** | Database tables, column definitions, primary/foreign keys, and indexes | Path to migration SQL files, DDL script, or DB snapshot file |

### 2. Example Prompt to Start Analysis

```text
Please perform a System Impact Analysis for the following requirement:

[Requirement]
Feature: Auto-cancel unpaid orders after 30 minutes.
- When an order remains unpaid for 30 minutes, automatically change status to CANCELLED.
- Send an email notification to the user informing them of the cancellation.
- Show cancellation status and timestamp on the Order Detail page.

[References]
- Services:
  - order-service: /Users/username/workspace/order-service
  - notification-service: /Users/username/workspace/notification-service
- Frontend:
  - web-frontend: /Users/username/workspace/web-frontend
- Database:
  - PostgreSQL schema located at /Users/username/workspace/order-service/migrations/
```

---

## 🌿 Standard Source Branch (`develop`)

All code inspections and line number citations **must strictly use the `develop` branch**:

1. **Before Running:** Ensure your local repositories are on the `develop` branch and updated:
   ```bash
   git checkout develop
   git pull origin develop
   ```
2. **Uncommitted Changes Guard:** If local repos have uncommitted work or are on another branch, the skill will alert you before switching branches.
3. **Commit Hash Traceability:** The skill logs the branch (`develop`) and latest commit SHA in the generated snapshot and final report header.

---

## ⚡ Reference Snapshot System (Token Optimization)

Re-reading entire repositories on every run consumes hundreds of thousands of tokens. This skill uses a **Snapshot Cache System** to keep runs fast and cost-effective.

### Snapshot Directory
Snapshots are automatically stored in:
```text
.claude/impact-snapshots/
├── _index.md                         # Master index (service, path, branch, commit, timestamp)
├── svc-<service-name>.snapshot.md    # Endpoints, models, handlers, dependencies
├── fe-<frontend-name>.snapshot.md    # Screens, routes, components, API client calls
└── db-schema.snapshot.md             # Tables, columns, indexes, foreign keys
```

### Snapshot Lifecycle
- **First Scan:** The skill scans the repos on `develop` and generates snapshot files.
- **Subsequent Runs:** If snapshots exist, the skill will ask:
  > *"Found existing snapshot for `<name>` (scanned from branch `develop` at `<date>`). Use cached snapshot or re-scan?"*
- **Refresh Command:** To force a re-scan of updated code, tell the agent:
  - `refresh snapshot` (refreshes all snapshots)
  - `re-scan <service-name>` (refreshes a specific service)
- **Stale Warning:** If a snapshot is older than 7 days, the skill will warn you before using it.

---

## 📋 Generated Output Structure

The skill generates a single, comprehensive Markdown file: **`impact-<requirement-name>.md`**

### Key Sections in the Report

1. **Header Metadata:** Analysis date, requirement name, source document, standard branch (`develop`), and snapshot commit SHAs.
2. **Requirement Breakdown:** Sub-requirements mapped to unique IDs (`R1`, `R2`, ...) with priority (`Must-have`, `Nice-to-have`).
3. **1. Microservice Impact:**
   - **Grouped by Business Requirement:** For each `R`, lists affected services, changes required, exact file paths, line ranges, and technical rationale.
   - **Microservice Summary Table:** Consolidated view across all requirements with total adjustments, related Reqs, and effort estimates (`S`, `M`, `L`, `XL`).
4. **2. Frontend Impact:**
   - New screens required (with routes, purpose, and entry files).
   - Modifications to existing screens (with file paths and line ranges).
5. **3. Database Impact:**
   - Affected tables and impact type (Read / Write / Schema Change).
   - Concrete SQL DDL for all proposed schema adjustments.
   - Migration and data backfill risk assessment.
6. **4. Risks & Dependencies:** Technical risks, concurrency concerns, and deployment sequencing.
7. **5. Suggested Test Scope:** Explicit test coverage across **Regression**, **Integration**, and **Migration**.
8. **6. NFR Impact:** Impact on **Performance**, **Security/Permission**, and **Compliance/Audit**.
9. **Quick File Reference Table:** Master checklist of all files needing modifications with line numbers for developer handoff.

---

## 🏷️ Standard Keywords & Formatting Rules

The skill enforces specific keywords to ensure consistency across teams and automated graders:

| Keyword | Usage | Rule |
|---|---|---|
| **`No impact`** *(or `ไม่กระทบ`)* | Unaffected service, screen, table, or layer | Mandatory completeness check. Never leave blank or use `N/A`. |
| **`Proposal (New)`** *(or `ข้อเสนอ (ใหม่)`)* | Any new service, table, screen, or queue | Prevents presenting hypothetical designs as existing architecture. |
| **`Unknown (see Open Questions)`** | Reference information is missing | Prevents unverified guesswork. |
| **`[Req: R1]`** | Requirement traceability tag | Every identified impact must link back to a sub-requirement ID. |
| **`📄 path/to/file:Lxx-Lyy`** | Code location | File path and line range based on latest `develop` branch. |

---

## 💡 Best Practices for Instructors & Leads

1. **Run Once to Create Snapshots:** On the first setup, run the skill on your core services and frontends to populate `.claude/impact-snapshots/`. Future runs for new requirements will then complete in seconds with minimal token usage.
2. **Check Git Cleanliness First:** Advise team members to make sure local repos have no uncommitted changes on `develop` before invoking the analysis.
3. **Use the Quick File Reference for Jira / PRs:** The generated **Quick File Reference** table at the bottom of the report can be copied directly into Jira task descriptions or pull request checklists.
4. **Contribute to Known Patterns:** When edge-case impacts are discovered during implementation (e.g. mobile backward compatibility, enum serialization), add them to the `Known Patterns` section in `SKILL.md` to continuously improve analysis accuracy.
