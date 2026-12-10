---
name: jira
description: Fetch or create Jira tickets and user stories through MCP. Use when a ticket or story is named, or when the user asks to look one up or create one. Never load this skill for schema, API, SQL, plan, or execute work.
---

# Jira

Jira is not a default source of truth. Call it when the user names a ticket or
story, clearly asks to fetch one, or explicitly asks to create one.

## When to use

- "Get ticket PROJ-123" / "look up this Jira issue" → `get_jira_ticket`
- "Read user story PROJ-456" / "what does this story say" → `read_jira_user_story`
- "Find tickets about X" → `search_jira`
- "Create a Jira task in PROJ" / "file a bug" → `create_jira_ticket`

If the user did not ask for Jira, do not call these tools.

## Procedure

1. Take the issue key or project key from the request. Ask if missing.
2. Call the matching tool. Do not invent ticket fields.
3. Quote what Jira returned. If MCP is unconfigured or the key is unknown, say so.
4. For create: confirm project key, summary, and issue type before calling
   `create_jira_ticket`. Pass description, labels, priority, or assignee only
   when the user provided them.

## Rules

- Never use Jira to guess database tables, API paths, or architecture.
- Never search, browse, or create Jira issues unprompted.
- One issue key per read call. Do not fan out across the board.
- Never create a ticket unless the user explicitly asked to create, open, or file one.
