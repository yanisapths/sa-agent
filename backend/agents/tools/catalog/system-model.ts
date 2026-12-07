import { z } from "zod";
import { NODE_KINDS } from "../../model/types";
import {
  buildModel,
  queryModel,
  recordDecision,
  searchDecisions,
  simulate,
} from "../core/system-model";
import {
  currentProduct,
  onlyBrowserRepos,
  productRepoRoot,
} from "../../../internal/product/runtime";
import { defineTool, type ToolContext } from "./types";

const BROWSER_FOLDER_ONLY =
  "The system model needs a repo on the backend's disk, and this project's folder is on the " +
  "human's computer. Use ls, read_file, grep and glob on the attached folder instead.";

/**
 * The attached folder, else the active product's primary repo. Tools are not
 * granted when neither exists, so this never falls back to the backend's cwd
 * from the GUI. The MCP path sets the product's repo to its own root.
 */
function rootOf(ctx: ToolContext): string | undefined {
  return productRepoRoot(currentProduct(), ctx.workspaceRoot);
}

function withRepo(ctx: ToolContext, run: (root: string | undefined) => Promise<string>): Promise<string> {
  if (onlyBrowserRepos(currentProduct(), ctx.workspaceRoot)) {
    return Promise.resolve(BROWSER_FOLDER_ONLY);
  }
  return run(rootOf(ctx));
}

const KNOWLEDGE = ["langchain", "mcp-knowledge"] as const;

const nodeKind = z.enum(
  NODE_KINDS as unknown as [string, ...string[]],
);

export const systemModelTools = [
  defineTool({
    name: "build_system_model",
    description:
      "Scan this repository and rebuild the system model: files, imports, HTTP endpoints, " +
      "table access, tests, docs, and the live database schema, as a typed graph in .sa/system-model.db. " +
      "Run it once before the other system-model tools, and again after code changes. " +
      "When a local project folder is attached, scans that folder. Deterministic and free — it calls no model.",
    schema: z.object({}),
    surfaces: KNOWLEDGE,
    invoke: (_args, ctx) => withRepo(ctx, (root) => buildModel(root)),
  }),
  defineTool({
    name: "query_system_model",
    description:
      "Look up a component in the system model and get what it depends on, what depends on it, " +
      "and any recorded decision about it. Accepts a class name, file path, table, `table.column`, " +
      "or `GET /path`. Pass `*` for an overview of the whole model. " +
      "Use this before designing a change, to find the real components involved.",
    schema: z.object({
      query: z
        .string()
        .describe("Component to look up, or `*` for an overview of the model"),
      kind: nodeKind.optional().describe("Restrict matches to one node kind"),
      limit: z.number().int().min(1).max(15).default(5),
    }),
    surfaces: KNOWLEDGE,
    invoke: ({ query, kind, limit }, ctx) =>
      withRepo(ctx, (root) => queryModel(query, kind, limit, root)),
  }),
  defineTool({
    name: "simulate_impact",
    description:
      "Answer 'what breaks if I change this?'. Walks the dependency graph backwards from a table, " +
      "column, endpoint, service, or file and returns the affected APIs, services, frontend, tests, " +
      "and docs grouped by layer, plus a risk level with the reasons behind it and any decision " +
      "records that constrain the area. Use this before planning, and put the result in the plan.",
    schema: z.object({
      target: z
        .string()
        .describe(
          "What is changing: `orders.user_id`, `OrderService`, `GET /orders`, or a file path",
        ),
      depth: z
        .number()
        .int()
        .min(1)
        .max(8)
        .default(4)
        .describe("How many dependency hops to follow"),
    }),
    surfaces: KNOWLEDGE,
    invoke: ({ target, depth }, ctx) =>
      withRepo(ctx, (root) => simulate(target, depth, root)),
  }),
  defineTool({
    name: "record_decision",
    description:
      "Write down why an engineering choice was made, as a reviewable markdown record in " +
      ".sa/decisions/ that is linked into the system model. Use it when a choice has a rationale " +
      "the code cannot show — a denormalisation, a rejected alternative, a deliberate constraint. " +
      "Ask the human to confirm the reason; do not invent one.",
    schema: z.object({
      title: z.string().describe("One line, in the imperative: what was decided"),
      context: z.string().describe("The situation that forced a choice"),
      decision: z.string().describe("What was chosen"),
      reason: z.string().describe("Why this option, in the team's own words"),
      alternatives: z
        .string()
        .default("")
        .describe("What else was considered and why it lost"),
      consequences: z
        .string()
        .default("")
        .describe("What this commits the team to, including the downsides"),
      related: z
        .array(z.string())
        .default([])
        .describe(
          "Nodes this constrains: table names, `table.column`, class names, `GET /path`",
        ),
    }),
    surfaces: KNOWLEDGE,
    invoke: (input, ctx) => withRepo(ctx, (root) => recordDecision({ ...input, root })),
  }),
  defineTool({
    name: "search_decisions",
    description:
      "Search recorded engineering decisions for the reasoning behind an existing implementation. " +
      "Answers 'why is this like this?' where the graph and the schema only answer 'what' and 'where'. " +
      "Check this before proposing a change that contradicts a past choice.",
    schema: z.object({
      query: z
        .string()
        .describe("Topic, table, component, or the question being asked"),
      limit: z.number().int().min(1).max(10).default(5),
    }),
    surfaces: KNOWLEDGE,
    invoke: ({ query, limit }, ctx) =>
      withRepo(ctx, (root) => searchDecisions(query, limit, root)),
  }),
] as const;
