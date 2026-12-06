# Implementation Plan: Export votes

## Overview

Export votes, and also add scheduled exports while we are here.

## Diagram

```mermaid
flowchart TD
  ui[Export button] -->|GET csv| api[Export API]
```

## Task list

#### Task 1: Implement the feature

**What:** Everything.

**Acceptance criteria:**
- [ ] Works
- [ ] Fast
- [ ] Secure
- [ ] Pretty

**Files:**
- many

**Scope:** XL

Add `POST /v1/exports/schedule` and store runs in the `export_jobs` table.

```sql
insert into export_jobs (poll_id) values ($1);
```

## Impact and risk

TBD.
