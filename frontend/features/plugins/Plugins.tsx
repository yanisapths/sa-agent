"use client";

import {
  ChevronDown,
  Link2,
  MoreHorizontal,
  Plug,
  Plus,
  Search,
  Sparkles,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import { agentService } from "@/features/agents/service";
import { type AgentSkill } from "@/features/agents/types";
import { connectorService } from "@/features/connectors/service";
import { type Connector } from "@/features/connectors/types";
import { useProduct } from "@/features/product/ProductProvider";
import { skillService } from "@/features/skills/service";
import { type Skill, type SkillCreateInput } from "@/features/skills/types";
import { cn } from "@/lib/utils";

import { SkillDialog } from "./SkillDialog";
import { UploadSkillDialog } from "./UploadSkillDialog";

type Filter = "all" | "connectors" | "skills";

export function Plugins() {
  const { active, capabilities, connections, openDialog } = useProduct();
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [skills, setSkills] = useState<Skill[]>([]);
  const [connectors, setConnectors] = useState<Connector[]>([]);
  const [assigned, setAssigned] = useState<AgentSkill[]>([]);
  const [agentId, setAgentId] = useState<string | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [skillDialogOpen, setSkillDialogOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [editing, setEditing] = useState<Skill | null>(null);
  const [menuSkillId, setMenuSkillId] = useState<string | null>(null);
  const addRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setStatus("loading");
    setError(null);
    try {
      const agent = await agentService.getDefault();
      setAgentId(agent.id);
      const [skillResult, connectorResult, assignments] = await Promise.all([
        skillService.list({ search, limit: 100 }),
        connectorService.list(),
        agentService.listSkills(agent.id),
      ]);
      setSkills(skillResult.data);
      setConnectors(connectorResult.data);
      setAssigned(assignments);
      setStatus("ready");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load plugins");
      setStatus("error");
    }
  }, [search]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      void load();
    }, search ? 250 : 0);
    return () => window.clearTimeout(handle);
  }, [load, search]);

  useEffect(() => {
    if (!addOpen) return;
    const onClick = (event: MouseEvent) => {
      if (!addRef.current?.contains(event.target as Node)) setAddOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [addOpen]);

  const assignedIds = useMemo(
    () => new Set(assigned.map((row) => row.skillId)),
    [assigned],
  );

  const atlassianStatus = useMemo(() => {
    const browserConfluence = connections.connections.find((conn) => conn.kind === "confluence");
    const browserJira = connections.connections.find((conn) => conn.kind === "jira");
    const docs = Boolean(active?.docs.configured) || capabilities.docs === "on";
    const jira = Boolean(active?.jira.configured) || Boolean(browserJira) || connections.kinds.includes("jira");
    if (
      connections.isLocked &&
      (connections.kinds.includes("confluence") || connections.kinds.includes("jira")) &&
      !active?.docs.configured &&
      !active?.jira.configured
    ) {
      return "Locked";
    }
    if (docs || jira) {
      let host = active?.docs.host || active?.jira.host || null;
      const site = browserConfluence?.baseUrl || browserJira?.baseUrl;
      if (!host && site) {
        try {
          host = new URL(site).hostname || null;
        } catch {
          host = null;
        }
      }
      return host ? `Connected · ${host}` : "Connected";
    }
    return "Not connected";
  }, [active, capabilities.docs, connections]);

  const showConnectors = filter === "all" || filter === "connectors";
  const showSkills = filter === "all" || filter === "skills";

  const filteredConnectors = connectors.filter((connector) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      connector.name.toLowerCase().includes(q) ||
      connector.type.toLowerCase().includes(q)
    );
  });

  const handleSaveSkill = async (input: SkillCreateInput) => {
    if (!agentId) throw new Error("Chat agent is not ready.");
    if (editing) {
      const updated = await skillService.update(editing.id, {
        description: input.description,
        prompt: input.prompt,
        connectorIds: input.connectorIds,
      });
      setSkills((prev) => prev.map((skill) => (skill.id === updated.id ? updated : skill)));
      return;
    }
    const created = await skillService.create(input);
    await agentService.assignSkills(agentId, [created.id]);
    setSkills((prev) => [created, ...prev]);
    setAssigned((prev) => [
      {
        agentId,
        skillId: created.id,
        skillName: created.name,
        assignedAt: new Date().toISOString(),
      },
      ...prev,
    ]);
  };

  const handleUploadSkills = async (inputs: SkillCreateInput[]) => {
    if (!agentId) throw new Error("Chat agent is not ready.");
    const createdList: Skill[] = [];
    for (const input of inputs) {
      const created = await skillService.create(input);
      createdList.push(created);
    }
    await agentService.assignSkills(
      agentId,
      createdList.map((skill) => skill.id),
    );
    const assignedAt = new Date().toISOString();
    setSkills((prev) => [...createdList, ...prev]);
    setAssigned((prev) => [
      ...createdList.map((skill) => ({
        agentId,
        skillId: skill.id,
        skillName: skill.name,
        assignedAt,
      })),
      ...prev,
    ]);
  };

  const toggleAssign = async (skill: Skill) => {
    if (!agentId) return;
    try {
      if (assignedIds.has(skill.id)) {
        await agentService.unassignSkill(agentId, skill.id);
        setAssigned((prev) => prev.filter((row) => row.skillId !== skill.id));
      } else {
        await agentService.assignSkills(agentId, [skill.id]);
        setAssigned((prev) => [
          {
            agentId,
            skillId: skill.id,
            skillName: skill.name,
            assignedAt: new Date().toISOString(),
          },
          ...prev,
        ]);
      }
      setMenuSkillId(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not update assignment");
    }
  };

  const handleDelete = async (skill: Skill) => {
    if (!window.confirm(`Delete skill /${skill.name}?`)) return;
    try {
      await skillService.delete(skill.id);
      setSkills((prev) => prev.filter((item) => item.id !== skill.id));
      setAssigned((prev) => prev.filter((row) => row.skillId !== skill.id));
      setMenuSkillId(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not delete skill");
    }
  };

  return (
    <div className="mx-auto flex h-full w-full max-w-3xl flex-col gap-4 overflow-y-auto px-5 py-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Plugins</h1>
          <p className="mt-1 text-sm text-foreground/60">
            Skills and connectors for your chat agent, across every product.
          </p>
        </div>
        <div className="relative" ref={addRef}>
          <Button
            type="button"
            size="sm"
            onClick={() => setAddOpen((open) => !open)}
            aria-expanded={addOpen}
            aria-haspopup="menu"
          >
            <Plus className="mr-1 h-4 w-4" />
            Add
            <ChevronDown className="ml-1 h-3.5 w-3.5 opacity-70" />
          </Button>
          {addOpen ? (
            <div
              role="menu"
              className="absolute right-0 z-20 mt-1 w-56 rounded-xl border border-border bg-surface py-1 shadow-lg"
            >
              <button
                type="button"
                role="menuitem"
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted/60"
                onClick={() => {
                  setAddOpen(false);
                  setEditing(null);
                  setSkillDialogOpen(true);
                }}
              >
                <Sparkles className="h-4 w-4" />
                Create skill
              </button>
              <button
                type="button"
                role="menuitem"
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted/60"
                onClick={() => {
                  setAddOpen(false);
                  setUploadOpen(true);
                }}
              >
                <Upload className="h-4 w-4" />
                Upload skill
              </button>
              <button
                type="button"
                role="menuitem"
                disabled
                title="Coming soon"
                className="flex w-full cursor-not-allowed items-center gap-2 px-3 py-2 text-left text-sm opacity-40"
              >
                <Link2 className="h-4 w-4" />
                Add custom connector
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[12rem] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-foreground/40" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search plugins"
            className="w-full rounded-lg border border-border bg-background py-2 pr-3 pl-9 text-sm outline-none focus-visible:ring-2 focus-visible:ring-light"
          />
        </label>
        {(
          [
            ["all", "All"],
            ["connectors", "Connectors"],
            ["skills", "Skills"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setFilter(id)}
            className={cn(
              "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
              filter === id
                ? "border-foreground/30 bg-foreground text-background"
                : "border-border text-foreground/70 hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {error ? (
        <p className="text-sm text-rose-600" role="alert">
          {error}
        </p>
      ) : null}

      {status === "loading" && skills.length === 0 && connectors.length === 0 ? (
        <p className="text-sm text-foreground/50">Loading…</p>
      ) : null}

      <section className="space-y-1">
        <h2 className="text-xs font-medium tracking-wide text-foreground/50 uppercase">
          Your plugins
        </h2>

        {showConnectors
          ? filteredConnectors.map((connector) => (
              <div
                key={connector.id}
                className="flex items-center gap-3 rounded-xl border border-border/70 px-3 py-3"
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-sky-500/15 text-sky-600">
                  <Plug className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{connector.name}</div>
                  <div className="truncate text-xs text-foreground/55">
                    Connector
                    {connector.type === "atlassian" ? ` · ${atlassianStatus}` : null}
                  </div>
                </div>
                {connector.type === "atlassian" ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => openDialog("connections")}
                  >
                    Configure
                  </Button>
                ) : null}
              </div>
            ))
          : null}

        {showSkills
          ? skills.map((skill) => {
              const isBuiltin = Boolean(skill.builtin);
              const isHome = Boolean(skill.home);
              const isLocked = isBuiltin || isHome;
              const isAssigned = isLocked || assignedIds.has(skill.id);
              return (
                <div
                  key={skill.id}
                  className="relative flex items-center gap-3 rounded-xl border border-border/70 px-3 py-3"
                >
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-400">
                    <Sparkles className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium">/{skill.name}</span>
                      {isAssigned ? (
                        <span className="rounded-full bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-300">
                          Added
                        </span>
                      ) : null}
                      {isBuiltin ? (
                        <span className="rounded-full bg-foreground/10 px-1.5 py-0.5 text-[10px] font-medium text-foreground/70">
                          Built-in
                        </span>
                      ) : null}
                      {isHome ? (
                        <span className="rounded-full bg-foreground/10 px-1.5 py-0.5 text-[10px] font-medium text-foreground/70">
                          Home
                        </span>
                      ) : null}
                    </div>
                    <div className="truncate text-xs text-foreground/55">
                      Skill · {isBuiltin ? "Built-in" : isHome ? "Home" : "By you"} · {skill.description}
                    </div>
                  </div>
                  {isLocked ? null : (
                    <div className="relative">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={`Actions for ${skill.name}`}
                        onClick={() =>
                          setMenuSkillId((id) => (id === skill.id ? null : skill.id))
                        }
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </Button>
                      {menuSkillId === skill.id ? (
                        <div className="absolute right-0 z-10 mt-1 w-40 rounded-xl border border-border bg-surface py-1 shadow-lg">
                          <button
                            type="button"
                            className="block w-full px-3 py-2 text-left text-sm hover:bg-muted/60"
                            onClick={() => {
                              setEditing(skill);
                              setSkillDialogOpen(true);
                              setMenuSkillId(null);
                            }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="block w-full px-3 py-2 text-left text-sm hover:bg-muted/60"
                            onClick={() => void toggleAssign(skill)}
                          >
                            {isAssigned ? "Unassign" : "Assign"}
                          </button>
                          <button
                            type="button"
                            className="block w-full px-3 py-2 text-left text-sm text-rose-600 hover:bg-muted/60"
                            onClick={() => void handleDelete(skill)}
                          >
                            Delete
                          </button>
                        </div>
                      ) : null}
                    </div>
                  )}
                </div>
              );
            })
          : null}

        {status === "ready" &&
        ((showConnectors && filteredConnectors.length === 0) || !showConnectors) &&
        ((showSkills && skills.length === 0) || !showSkills) ? (
          <p className="py-8 text-center text-sm text-foreground/50">
            No plugins match. Create a skill to get started.
          </p>
        ) : null}
      </section>

      <SkillDialog
        open={skillDialogOpen}
        onClose={() => {
          setSkillDialogOpen(false);
          setEditing(null);
        }}
        onSave={handleSaveSkill}
        connectors={connectors}
        initial={editing}
      />
      <UploadSkillDialog
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        onUpload={handleUploadSkills}
      />
    </div>
  );
}
