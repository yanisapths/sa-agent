"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { type Connector } from "@/features/connectors/types";
import { parseSkillPackage } from "@/features/skills/parse-package";
import { type Skill, type SkillCreateInput } from "@/features/skills/types";

const inputClass =
  "mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-light";

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

export function SkillDialog({
  open,
  onClose,
  onSave,
  connectors,
  initial,
}: {
  open: boolean;
  onClose: () => void;
  onSave: (input: SkillCreateInput) => Promise<void>;
  connectors: Connector[];
  initial?: Skill | null;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [prompt, setPrompt] = useState("");
  const [connectorIds, setConnectorIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(initial?.name ?? "");
    setDescription(initial?.description ?? "");
    setPrompt(initial?.prompt ?? "");
    setConnectorIds(initial?.connectorIds ?? []);
    setError(null);
    setBusy(false);
  }, [open, initial]);

  const toggleConnector = (id: string) => {
    setConnectorIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleImport = async (file: File | null) => {
    if (!file) return;
    try {
      const parsed = await parseSkillPackage(file);
      setName(parsed.name);
      setDescription(parsed.description);
      setPrompt(parsed.prompt);
      setError(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not import file.");
    }
  };

  const handleSubmit = async () => {
    if (!NAME_RE.test(name.trim())) {
      setError("Name must be lowercase alphanumeric with hyphens (e.g. jira-helper).");
      return;
    }
    if (description.trim().length < 10) {
      setError("Description must be at least 10 characters.");
      return;
    }
    if (!prompt.trim()) {
      setError("Prompt is required.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave({
        name: name.trim(),
        description: description.trim(),
        prompt: prompt.trim(),
        connectorIds,
      });
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not save skill.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={initial ? "Edit skill" : "Create skill"}
      description="Name becomes the /slash command. Skills apply across every product."
      className="max-w-xl"
    >
      <div className="space-y-3">
        <div>
          <label htmlFor="skill-name" className="text-xs font-medium">
            Name
          </label>
          <input
            id="skill-name"
            value={name}
            onChange={(event) => setName(event.target.value.toLowerCase())}
            className={inputClass}
            placeholder="jira-helper"
            disabled={Boolean(initial)}
          />
        </div>
        <div>
          <label htmlFor="skill-description" className="text-xs font-medium">
            Description
          </label>
          <input
            id="skill-description"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            className={inputClass}
            placeholder="When to use this skill (triggers auto-detect)"
          />
        </div>
        <div>
          <label htmlFor="skill-prompt" className="text-xs font-medium">
            Prompt
          </label>
          <textarea
            id="skill-prompt"
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            className={`${inputClass} min-h-40 font-mono text-xs`}
            placeholder="Instructions the agent follows when this skill is active"
          />
        </div>
        {connectors.length > 0 ? (
          <fieldset>
            <legend className="text-xs font-medium">Connectors (optional)</legend>
            <div className="mt-2 space-y-1">
              {connectors.map((connector) => (
                <label
                  key={connector.id}
                  className="flex items-center gap-2 text-sm"
                >
                  <input
                    type="checkbox"
                    checked={connectorIds.includes(connector.id)}
                    onChange={() => toggleConnector(connector.id)}
                  />
                  {connector.name}
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}
        <div>
          <label className="text-xs font-medium" htmlFor="skill-md-import">
            Import from SKILL.md / .zip / .skill
          </label>
          <input
            id="skill-md-import"
            type="file"
            accept=".md,.zip,.skill,text/markdown,application/zip"
            className="mt-1 block w-full text-xs"
            onChange={(event) => void handleImport(event.target.files?.[0] ?? null)}
          />
        </div>
        {error ? (
          <p className="text-xs text-rose-600" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="button" size="sm" onClick={() => void handleSubmit()} disabled={busy}>
            {busy ? "Saving…" : initial ? "Save" : "Create"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
