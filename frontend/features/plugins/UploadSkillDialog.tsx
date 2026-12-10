"use client";

import { AlertTriangle, FileArchive, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import {
  parseSkillPackages,
  type ParsedSkillPackage,
} from "@/features/skills/parse-package";
import { type SkillCreateInput } from "@/features/skills/types";
import { cn } from "@/lib/utils";

type StagedSkill = ParsedSkillPackage & { id: string };

export function UploadSkillDialog({
  open,
  onClose,
  onUpload,
}: {
  open: boolean;
  onClose: () => void;
  onUpload: (inputs: SkillCreateInput[]) => Promise<void>;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [staged, setStaged] = useState<StagedSkill[]>([]);
  const [parseErrors, setParseErrors] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStaged([]);
    setParseErrors([]);
    setError(null);
    setBusy(false);
    setDragging(false);
  }, [open]);

  const addFiles = async (fileList: FileList | File[] | null) => {
    if (!fileList) return;
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setError(null);
    const { ok, errors } = await parseSkillPackages(files);
    const nextErrors = [...errors];
    setStaged((prev) => {
      const next = [...prev];
      for (const item of ok) {
        if (next.some((row) => row.name === item.name)) {
          nextErrors.push(`Skill /${item.name} is already staged.`);
          continue;
        }
        next.push({ ...item, id: crypto.randomUUID() });
      }
      return next;
    });
    setParseErrors(nextErrors);
  };

  const handleUpload = async () => {
    if (staged.length === 0) {
      setError("Choose a file to continue.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onUpload(
        staged.map(({ name, description, prompt, connectorIds }) => ({
          name,
          description,
          prompt,
          connectorIds,
        })),
      );
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not upload skills.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Upload a plugin"
      description="Add a skill from a .zip or .skill archive, or a SKILL.md file. Nested packages like ccoe-skill/SKILL.md are supported."
      className="max-w-xl"
    >
      <div className="space-y-4">
        <div className="flex gap-2 rounded-xl border border-border/80 bg-muted/20 px-3 py-2 text-xs text-foreground/70">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <p>Only upload plugins you trust — they become instructions your chat agent can load.</p>
        </div>

        <div
          className={cn(
            "flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-6 text-center transition-colors",
            dragging
              ? "border-light bg-light/10"
              : "border-border hover:border-foreground/30 hover:bg-muted/20",
          )}
          onClick={() => inputRef.current?.click()}
          onDragEnter={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(event) => {
            event.preventDefault();
            setDragging(false);
          }}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            void addFiles(event.dataTransfer.files);
          }}
          role="button"
          tabIndex={0}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              inputRef.current?.click();
            }
          }}
        >
          <Upload className="h-6 w-6 text-foreground/50" />
          <p className="text-sm text-foreground/80">
            Drag and drop plugin or skill files here, or browse
          </p>
          <p className="text-xs text-foreground/50">You can add several at once</p>
          <input
            ref={inputRef}
            type="file"
            accept=".md,.zip,.skill,text/markdown,application/zip"
            multiple
            className="hidden"
            onChange={(event) => {
              void addFiles(event.target.files);
              event.target.value = "";
            }}
          />
        </div>

        <div className="space-y-1 text-xs text-foreground/55">
          <p>
            The archive must contain a top-level <code className="font-mono">SKILL.md</code>, or
            one inside a folder (e.g. <code className="font-mono">ccoe-skill/SKILL.md</code>).
          </p>
          <p>
            Bundled text under that folder (such as{" "}
            <code className="font-mono">references/</code>) is inlined into the skill prompt.
          </p>
        </div>

        {staged.length > 0 ? (
          <ul className="space-y-2">
            {staged.map((item) => (
              <li
                key={item.id}
                className="flex items-start gap-3 rounded-xl border border-border/70 px-3 py-2"
              >
                <div className="mt-0.5 flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-400">
                  <FileArchive className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">/{item.name}</div>
                  <div className="truncate text-xs text-foreground/55">
                    {item.sourceName}
                    {item.referencePaths.length > 0
                      ? ` · ${item.referencePaths.length} reference${item.referencePaths.length === 1 ? "" : "s"}`
                      : null}
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={`Remove ${item.name}`}
                  onClick={() =>
                    setStaged((prev) => prev.filter((row) => row.id !== item.id))
                  }
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </li>
            ))}
          </ul>
        ) : null}

        {parseErrors.length > 0 ? (
          <ul className="space-y-1" role="alert">
            {parseErrors.map((message) => (
              <li key={message} className="text-xs text-rose-600">
                {message}
              </li>
            ))}
          </ul>
        ) : null}

        {error ? (
          <p className="text-xs text-rose-600" role="alert">
            {error}
          </p>
        ) : null}

        <div className="flex items-center justify-between gap-2 pt-1">
          <p className="text-xs text-foreground/50">
            {staged.length === 0
              ? "Choose a file to continue."
              : `${staged.length} skill${staged.length === 1 ? "" : "s"} ready.`}
          </p>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => void handleUpload()}
              disabled={busy || staged.length === 0}
            >
              {busy ? "Uploading…" : "Upload"}
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
