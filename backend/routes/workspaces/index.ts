import { Router } from "express";
import { requireAuth } from "../../middleware/requireAuth";
import { rateLimit } from "../../middleware/rateLimit";
import { bridgeReplyHandler } from "./bridge";
import { createWorkspaceHandler } from "./create";
import { deleteWorkspaceHandler } from "./delete";
import { listWorkspacesHandler } from "./list";
import { listMentionsHandler } from "./list-mentions";
import { pickerHandler, pickFolderHandler } from "./pick";

const workspaces = Router();

workspaces.use(requireAuth);

// One agent turn can make dozens of folder calls; each reply is bound to a
// live bridge the caller owns, so it stays outside the shared request budget.
workspaces.post("/bridge/:bridgeId", bridgeReplyHandler);

workspaces.use(rateLimit);

workspaces.get("/", listWorkspacesHandler);
workspaces.get("/mentions", listMentionsHandler);
workspaces.get("/picker", pickerHandler);
workspaces.post("/pick", pickFolderHandler);
workspaces.post("/", createWorkspaceHandler);
workspaces.delete("/:workspaceId", deleteWorkspaceHandler);

export { workspaces };
