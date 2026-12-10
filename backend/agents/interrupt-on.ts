import type { InterruptOnConfig } from "langchain";
import { interruptBlufMessage } from "./interrupt-message";

/**
 * Tools that pause for human review before they run. Read-only grounding
 * tools are omitted so a docs search does not become a click.
 *
 * `run_sql` is gated because it can INSERT/UPDATE/DELETE; SELECTs pause too
 * so the interrupt map stays name-based.
 *
 * `task` is the phase specialist — that is the M8 gate.
 *
 * Each entry carries a BLUF `description` so the approval UI shows what the
 * agent wants and what it will do, not a raw JSON args dump.
 */
const DECISIONS: InterruptOnConfig["allowedDecisions"] = [
  "approve",
  "edit",
  "reject",
];

function gated(extra?: Partial<InterruptOnConfig>): InterruptOnConfig {
  return {
    allowedDecisions: DECISIONS,
    description: (toolCall) => interruptBlufMessage(toolCall),
    ...extra,
  };
}

export const AGENT_INTERRUPT_ON: Record<string, boolean | InterruptOnConfig> = {
  task: gated(),
  write_files: gated(),
  workspace_write: gated(),
  record_decision: gated(),
  build_system_model: gated(),
  write_file: gated(),
  edit_file: gated(),
  run_sql: gated(),
  run_shell: gated(),
};
