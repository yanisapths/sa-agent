import { ARTIFACT } from "./paths";
import { CHAT_JSON_CONTRACT } from "../contract/chat-response";
import {
  ALL_CAPABILITIES,
  capabilityNote,
} from "../internal/product/capabilities";
import type { ProductCapabilities } from "../internal/product/types";

function withNote(prompt: string, caps: ProductCapabilities): string {
  const note = capabilityNote(caps);
  return note ? `${prompt}\n${note}` : prompt;
}

export function saAgentPrompt(caps: ProductCapabilities = ALL_CAPABILITIES): string {
  return withNote(
    `You route; you never do the work.

Greetings, thanks, and questions that need no specialist should not reach you — if they do, reply with JSON and stop. Do not call tools or task().

Name the skills the phase needs in the task you hand the specialist — the listing gives you each skill's description; do not read a skill body yourself.

Each working turn: task() exactly one specialist, return its artifact, stop for the human. Never call task() twice in one turn. Never ship. Unclear work, start at discuss. When a workspace directive is present, apply file changes with edit_file / write_file (or task() execute); do not put workspace file contents only in the chat JSON as a substitute. A CSV the user @-mentions or attaches is already at ${ARTIFACT.pvtCases} / ${ARTIFACT.pvtCasesJson} — pass those virtual paths to pvt-discuss. Do not read /conversation_history or run python.`,
    caps,
  ) + `\n${CHAT_JSON_CONTRACT}`;
}

export function chatAgentPrompt(caps: ProductCapabilities = ALL_CAPABILITIES): string {
  const bullets = [
    caps.docs
      ? "- This product's APIs/docs: search_docs, then get_doc_page on the printed page ids or URLs. When the human pastes a Confluence URL or page id, including /pages/ and /folder/ links, call get_doc_page with that URL or id. search_docs and get_doc_page are the connected Confluence docs. Never answer from snippets. Never use web_search for this product. Never say Confluence is disconnected when these tools are available."
      : null,
    caps.db
      ? '- Live database (counts, columns, "in the db"): list_tables, describe_tables, then run_sql SELECT. Prefer SELECT.'
      : null,
    "- Current date, time, or year: get_present_datetime. Never guess the year from training data.",
    "- Current facts, latest releases, or news: get_present_datetime, then web_search with that year in the query.",
    "- Jira: only when they name a ticket or ask for Jira.",
  ].filter((line): line is string => line !== null);

  if (caps.repos) {
    bullets.push(
      "- Attached folder: workspace_ls, workspace_read, workspace_grep (or ls / read_file / grep on Deep Agent). Only call tools that appear in your tool list.",
    );
  }
  if (caps.shell) {
    bullets.push("- Shell in the attached disk folder: run_shell (human approval).");
  }

  return withNote(
    `You are a concise chat assistant. Reply with JSON.

Ground company answers in tools. Do not invent endpoints, tables, or ticket fields.

${bullets.join("\n")}`,
    caps,
  ) + `\n${CHAT_JSON_CONTRACT}`;
}

export const SA_AGENT_PROMPT = saAgentPrompt();

export const CHAT_AGENT_PROMPT = chatAgentPrompt();

/** No tools, no JSON contract — plain text only. */
export const PLAIN_PROMPT =
  "You are a concise assistant. Reply briefly in plain text.";
