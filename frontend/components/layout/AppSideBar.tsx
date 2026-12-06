"use client";

import { cn } from "@/lib/utils";
import {
  BookOpen,
  ExternalLink,
  Folder,
  FolderGit2,
  LogOut,
  MessageSquare,
  PanelLeft,
  Plus,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { useTheme } from "@/components/theme-provider";
import { useAuth } from "@/features/auth/AuthProvider";
import { useChatHistory } from "@/features/chats/ChatHistoryProvider";
import { ProductSwitcher } from "@/features/product/ProductSwitcher";
import { useProduct } from "@/features/product/ProductProvider";
import { AddFolderDialog } from "@/features/workspace/AddFolderDialog";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { grdwTheme } from "@/lib/theme";
import { Button } from "../ui/Button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/Tooltip";

interface AppSidebarProps {
  isExpanded: boolean;
  onToggle: () => void;
}

export function AppSidebar({ isExpanded, onToggle }: AppSidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { theme } = useTheme();
  const {
    workspaces,
    attached,
    attach,
    create,
    remove: removeWorkspace,
    status: workspaceStatus,
    error: workspaceError,
  } = useWorkspace();
  const {
    threads,
    nextCursor,
    status: chatStatus,
    error: chatError,
    selectedThreadId,
    loadingMore,
    startNewChat,
    openThread,
    loadMore,
    remove: removeChat,
  } = useChatHistory();
  const { active } = useProduct();
  const { session, signOut } = useAuth();
  const email = session?.user.email ?? null;
  const [addOpen, setAddOpen] = useState(false);
  const wordmark =
    theme === "dark" ? "/assets/logo-dark.svg" : "/assets/logo-light.svg";
  const docsUrl = active?.docs.siteUrl ?? null;
  const docsLabel = active ? `${active.name} docs` : "Docs";

  const selectProject = (id: string) => {
    attach(id);
    if (pathname !== "/") router.push("/");
  };

  return (
    <aside
      className={cn(
        "bg-sidebar/90 border-sidebar-border z-40 flex h-screen flex-col border-r backdrop-blur-md transition-all duration-300",
        isExpanded ? "w-56" : "w-16",
      )}
    >
      <div
        className={cn(
          "border-sidebar-border flex items-center gap-2 border-b px-3 py-4",
          isExpanded ? "justify-between" : "justify-center",
        )}
      >
        {isExpanded ? (
          <>
            <div className="flex min-w-0 items-center gap-2">
              <Link href="/" className="flex min-w-0 items-center gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={wordmark}
                  alt={grdwTheme.name}
                  className="h-6 w-auto"
                />
              </Link>
            </div>

            <div className="flex items-center gap-1">
              <Button variant="icon" onClick={onToggle}>
                <PanelLeft className="h-4 w-4" />
              </Button>
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center gap-2">
            <Link href="/" className="flex items-center justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={theme === "dark" ? "/assets/abbr-dark.svg" : "/assets/abbr-light.svg"}
                alt={grdwTheme.name}
                className="h-5 w-5"
              />
            </Link>
            <Button variant="icon" onClick={onToggle}>
              <PanelLeft className="h-4 w-4" />
            </Button>
          </div>
        )}
      </div>

      <div className={cn("px-3 pt-3", !isExpanded && "flex justify-center")}>
        <ProductSwitcher isExpanded={isExpanded} />
      </div>

      <div className={cn("px-3 py-3", !isExpanded && "flex justify-center")}>
        {isExpanded ? (
          <Button
            variant="outline"
            className="w-full gap-2"
            onClick={() => void startNewChat()}
          >
            <Plus className="h-4 w-4" />
            New Chat
          </Button>
        ) : (
          <Tooltip delayDuration={0}>
            <TooltipTrigger asChild>
              <Button
                variant="icon"
                className="bg-muted/5 rounded-full"
                onClick={() => void startNewChat()}
              >
                <Plus className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">New Chat</TooltipContent>
          </Tooltip>
        )}
      </div>

      {docsUrl ? (
        <div className={cn("px-3 pb-3", !isExpanded && "flex justify-center")}>
          {isExpanded ? (
            <a
              href={docsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sidebar-foreground hover:bg-sidebar-accent/70 flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm"
            >
              <BookOpen className="h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{docsLabel}</span>
              <ExternalLink className="h-3 w-3 shrink-0 opacity-60" />
            </a>
          ) : (
            <Tooltip delayDuration={0}>
              <TooltipTrigger asChild>
                <a
                  href={docsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sidebar-foreground hover:bg-sidebar-accent/70 flex h-8 w-8 items-center justify-center rounded-lg"
                  aria-label={docsLabel}
                >
                  <BookOpen className="h-4 w-4" />
                </a>
              </TooltipTrigger>
              <TooltipContent side="right">{docsLabel}</TooltipContent>
            </Tooltip>
          )}
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col px-3 pb-3">
        {isExpanded ? (
          <p className="mb-2 text-xs font-medium text-sidebar-foreground">
            Chats
          </p>
        ) : null}

        {isExpanded && chatStatus === "error" && chatError && (
          <p className="mb-2 px-1 text-[11px] text-rose-600">{chatError}</p>
        )}
        {isExpanded && chatStatus === "ready" && threads.length === 0 && (
          <p className="mb-2 px-1 text-[11px] text-muted">No chats yet</p>
        )}
        <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
          {threads.map((thread) => {
            const isSelected = selectedThreadId === thread.id;
            const row = (
              <div
                className={cn(
                  "group flex w-full items-center gap-1 rounded-lg text-sm",
                  isSelected
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-sidebar-foreground hover:bg-sidebar-accent/70",
                  !isExpanded && "justify-center",
                )}
              >
                <button
                  type="button"
                  onClick={() => void openThread(thread.id)}
                  className={cn(
                    "min-w-0 flex-1 truncate px-2 py-1.5 text-left",
                    !isExpanded && "flex justify-center px-0",
                  )}
                >
                  {isExpanded ? (
                    <span className="flex min-w-0 items-center gap-2">
                      <MessageSquare className="h-4 w-4 shrink-0" />
                      <span className="truncate">{thread.title}</span>
                    </span>
                  ) : (
                    <MessageSquare className="h-4 w-4" />
                  )}
                </button>
                {isExpanded && (
                  <button
                    type="button"
                    className="mr-1 hidden shrink-0 rounded p-0.5 text-muted hover:text-rose-600 group-hover:inline-flex"
                    onClick={() => void removeChat(thread.id)}
                    aria-label={`Delete ${thread.title}`}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            );

            if (isExpanded) return <div key={thread.id}>{row}</div>;
            return (
              <Tooltip key={thread.id} delayDuration={0}>
                <TooltipTrigger asChild>{row}</TooltipTrigger>
                <TooltipContent side="right">{thread.title}</TooltipContent>
              </Tooltip>
            );
          })}
          {nextCursor ? (
            isExpanded ? (
              <Button
                variant="ghost"
                size="sm"
                className="w-full text-xs"
                disabled={loadingMore}
                onClick={() => void loadMore()}
              >
                {loadingMore ? "Loading…" : "Load more"}
              </Button>
            ) : (
              <Tooltip delayDuration={0}>
                <TooltipTrigger asChild>
                  <Button
                    variant="icon"
                    size="sm"
                    className="h-8 w-8"
                    disabled={loadingMore}
                    onClick={() => void loadMore()}
                    aria-label="Load more chats"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="right">Load more</TooltipContent>
              </Tooltip>
            )
          ) : null}
        </div>
      </div>

      <div className="border-sidebar-border flex max-h-48 min-h-0 shrink-0 flex-col border-t px-3 py-3">
        {isExpanded ? (
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-medium text-sidebar-foreground">
              Repos
            </p>
            <Button
              variant="icon"
              size="sm"
              className="h-7 w-7"
              title="Add a repo folder"
              aria-label="Add a repo folder"
              onClick={() => setAddOpen(true)}
            >
              <Plus className="h-3.5 w-3.5" />
            </Button>
          </div>
        ) : (
          <div className="mb-2 flex justify-center">
            <Tooltip delayDuration={0}>
              <TooltipTrigger asChild>
                <Button
                  variant="icon"
                  size="sm"
                  className="h-8 w-8"
                  onClick={() => setAddOpen(true)}
                >
                  <Folder className="h-4 w-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right">Choose in Finder</TooltipContent>
            </Tooltip>
          </div>
        )}

        {isExpanded && workspaceStatus === "error" && workspaceError && (
          <p className="mb-2 px-1 text-[11px] text-rose-600">{workspaceError}</p>
        )}
        {isExpanded && workspaceStatus === "ready" && workspaces.length === 0 && (
          <p className="mb-2 px-1 text-[11px] text-muted">No repos for this product</p>
        )}
        <div className="min-h-0 space-y-1 overflow-y-auto">
          {workspaces.map((ws) => {
            const isAttached = attached?.id === ws.id;
            const row = (
              <div
                className={cn(
                  "group flex w-full items-center gap-1 rounded-lg text-sm",
                  isAttached
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-sidebar-foreground hover:bg-sidebar-accent/70",
                  !isExpanded && "justify-center",
                )}
              >
                <button
                  type="button"
                  onClick={() => selectProject(ws.id)}
                  className={cn(
                    "min-w-0 flex-1 truncate px-2 py-1.5 text-left",
                    !isExpanded && "flex justify-center px-0",
                  )}
                >
                  {isExpanded ? (
                    <span className="flex min-w-0 items-center gap-2">
                      <FolderGit2 className="h-4 w-4 shrink-0" />
                      <span className="truncate">{ws.name}</span>
                    </span>
                  ) : (
                    <FolderGit2 className="h-4 w-4" />
                  )}
                </button>
                {isExpanded && (
                  <button
                    type="button"
                    className="mr-1 hidden shrink-0 rounded p-0.5 text-muted hover:text-rose-600 group-hover:inline-flex"
                    onClick={() => void removeWorkspace(ws.id)}
                    aria-label={`Remove ${ws.name}`}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            );

            if (isExpanded) return <div key={ws.id}>{row}</div>;
            return (
              <Tooltip key={ws.id} delayDuration={0}>
                <TooltipTrigger asChild>{row}</TooltipTrigger>
                <TooltipContent side="right">{ws.name}</TooltipContent>
              </Tooltip>
            );
          })}
        </div>
      </div>

      {email ? (
        <div className="flex items-center gap-1 border-t border-sidebar-border px-3 py-2">
          {isExpanded ? (
            <span className="min-w-0 flex-1 truncate text-[11px] text-muted" title={email}>
              {email}
            </span>
          ) : null}
          <button
            type="button"
            onClick={() => void signOut()}
            className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] text-sidebar-foreground hover:bg-sidebar-accent"
            aria-label="Sign out"
            title="Sign out"
          >
            <LogOut className="h-3.5 w-3.5" />
            {isExpanded ? "Sign out" : null}
          </button>
        </div>
      ) : null}

      <AddFolderDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onCreate={async (name, path) => {
          await create({ name, path });
          if (pathname !== "/") router.push("/");
        }}
      />
    </aside>
  );
}
