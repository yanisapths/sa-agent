import { useEffect, useState } from "react";
import { User, FileText, Download } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { type ChatUsage } from "@/features/gateway/types";
import {
  artifactService,
  triggerBlobDownload,
} from "@/features/artifacts/service";
import { type ChatArtifact } from "@/features/artifacts/types";
import { MarkdownContent } from "./markdown-content";
import { UsageBadge } from "./usage-badge";
import { MessageFeedback } from "./message-feedback";
import { PlanPanel, ThoughtPanel } from "./thought-panel";
import {
  type ChatFeedback,
  type InterruptPayload,
  type ThoughtStep,
  type UserScore,
} from "@/lib/chat-stream";


export type Role = "user" | "assistant";

export interface UIMessagePart {
  type: string;
  text: string;
}
export interface UIMessage {
  id: string;
  role: Role;
  parts: UIMessagePart[];
  /** Tokens and cost for the turn that produced this message. */
  usage?: ChatUsage;
  /** Files persisted this turn for download. */
  artifacts?: ChatArtifact[];
  /** Live tool / specialist steps for this turn. */
  steps?: ThoughtStep[];
  /** Client timestamp when the first step arrived, for “Thought for Ns”. */
  startedAt?: number;
  /** Client timestamp when the turn left streaming/waiting, for “Thought for Ns”. */
  endedAt?: number;
  /** Pending HITL tool batch, if the graph is paused. */
  interrupt?: InterruptPayload;
  /** LangSmith presigned URLs and any submitted score for this turn. */
  feedback?: ChatFeedback;
}

export interface ImagePart extends UIMessagePart {
  type: "image";
  src: string;
  name?: string;
}

export interface FilePart extends UIMessagePart {
  type: "file";
  name: string;
}

export type UIPart = UIMessagePart | ImagePart | FilePart;

const cn = (...c: (string | false | undefined | null)[]) =>
  c.filter(Boolean).join(" ");

/** Flatten legacy typed parts (api_spec/code/sql/diagram) into markdown text. */
function legacyPartText(part: Record<string, unknown>): string {
  if (typeof part.text === "string" && part.text.trim()) return part.text;
  if (typeof part.content === "string" && part.content.trim()) return part.content;
  if (typeof part.code === "string" && part.code.trim()) {
    const lang = typeof part.language === "string" ? part.language : "";
    return ["```" + lang, part.code, "```"].join("\n");
  }
  if (typeof part.sql === "string" && part.sql.trim()) {
    const body = ["```sql", part.sql, "```"].join("\n");
    return typeof part.reasoning === "string" && part.reasoning
      ? `${body}\n\n${part.reasoning}`
      : body;
  }
  if (typeof part.query === "string" && part.query.trim()) {
    return ["```sql", part.query, "```"].join("\n");
  }
  try {
    return "```json\n" + JSON.stringify(part, null, 2) + "\n```";
  } catch {
    return "";
  }
}

function ArtifactChips({ artifacts }: { artifacts: ChatArtifact[] }) {
  const download = async (artifact: ChatArtifact) => {
    const blob = await artifactService.downloadFile(artifact.id);
    triggerBlobDownload(blob, artifact.name);
  };

  return (
    <ul className="flex flex-col gap-1.5">
      {artifacts.map((artifact) => (
        <li
          key={artifact.id}
          className="flex items-center gap-2 rounded-lg border border-border bg-surface/80 px-2.5 py-1.5 text-xs"
        >
          <FileText className="w-3.5 h-3.5 shrink-0 text-muted" />
          <span className="min-w-0 truncate font-medium">{artifact.name}</span>
          <span className="shrink-0 text-muted">
            {artifact.mentionToken}
          </span>
          <button
            type="button"
            onClick={() => void download(artifact)}
            className="ml-auto flex shrink-0 items-center gap-1 text-muted hover:text-foreground"
          >
            <Download className="w-3 h-3" />
            Download
          </button>
          <Link
            href={`/artifacts?file=${encodeURIComponent(artifact.id)}`}
            className="shrink-0 text-muted hover:text-foreground"
          >
            Open
          </Link>
        </li>
      ))}
    </ul>
  );
}


function MessagePart({ part }: { part: UIPart }) {
  if (part.type === "image") {
    const p = part as ImagePart;
    return (
      <Image
        width={240}
        height={180}
        src={p.src}
        alt={p.name ?? "attachment"}
        className="max-w-[240px] max-h-[180px] rounded-lg object-cover border border-white/20"
      />
    );
  }

  if (part.type === "file") {
    const p = part as FilePart;
    return (
      <div className="flex items-center gap-2 bg-surface/10 rounded-lg px-2.5 py-1.5 text-xs">
        <FileText className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate max-w-[160px]">{p.name}</span>
      </div>
    );
  }

  const text =
    part.type === "text" || !part.type
      ? part.text
      : legacyPartText(part as unknown as Record<string, unknown>);

  if (!text) return null;

  return <MarkdownContent text={text} />;
}


const FACE_LOOP = ["NORMAL", "LOOK_UP", "SIDE_EYES"] as const;

type BotReactionName = (typeof FACE_LOOP)[number] | "SHY_AWAY" | "NAP";

const BOT_REACTION_SRC: Record<BotReactionName, string> = {
  NORMAL: "/assets/bot_reactions/NORMAL.png",
  LOOK_UP: "/assets/bot_reactions/LOOK_UP.png",
  SIDE_EYES: "/assets/bot_reactions/SIDE_EYES.png",
  SHY_AWAY: "/assets/bot_reactions/SHY_AWAY.png",
  NAP: "/assets/bot_reactions/NAP.png",
};

const FACE_MS = 1800;
const AWAKE_MS = 30 * 1000;
const NAP_MS = 3 * 1000;
const PERIOD_MS = AWAKE_MS + NAP_MS;

function BotReaction() {
  const [hovered, setHovered] = useState(false);
  const [frame, setFrame] = useState(0);
  const [napping, setNapping] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setFrame((n) => n + 1), FACE_MS);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    let timer = 0;
    const arm = () => {
      const phase = Date.now() % PERIOD_MS;
      const asleep = phase >= AWAKE_MS;
      setNapping(asleep);
      timer = window.setTimeout(arm, (asleep ? PERIOD_MS - phase : AWAKE_MS - phase) + 20);
    };
    arm();
    return () => window.clearTimeout(timer);
  }, []);

  const reaction: BotReactionName = hovered
    ? "SHY_AWAY"
    : napping
      ? "NAP"
      : FACE_LOOP[frame % FACE_LOOP.length];

  return (
    <div
      className="mt-0.5 flex h-16 w-16 shrink-0 items-center justify-center"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <span className="block h-10 w-10 overflow-hidden rounded-full">
        <Image
          src={BOT_REACTION_SRC[reaction]}
          alt=""
          width={96}
          height={96}
          className="h-full w-full origin-center object-cover"
        />
      </span>
    </div>
  );
}

export function ChatMessage({
  message,
  isStreaming = false,
  waiting = false,
  onFeedback,
}: {
  message: UIMessage;
  isStreaming?: boolean;
  waiting?: boolean;
  onFeedback?: (score: UserScore, comment?: string) => Promise<void>;
}) {
  const isUser = message.role === "user";
  const hasParts = (message.parts?.length ?? 0) > 0;
  const hasArtifacts =
    !isStreaming && !waiting && (message.artifacts?.length ?? 0) > 0;
  const showBubble = isUser || hasParts || isStreaming || hasArtifacts;
  return (
    <div
      className={cn(
        "flex gap-3 px-4 py-4",
        isUser ? "flex-row-reverse" : "flex-row",
      )}
    >
      {isUser ? (
        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border bg-muted/15">
          <User className="h-3.5 w-3.5 text-foreground" />
        </div>
      ) : (
        <BotReaction />
      )}
      <div
        className={cn(
          "flex flex-col gap-2 max-w-[85%]",
          isUser ? "items-end" : "items-start",
        )}
      >
        {!isUser &&
          ((message.steps?.length ?? 0) > 0 || isStreaming || waiting) && (
          <ThoughtPanel
            steps={message.steps ?? []}
            open={isStreaming || waiting}
            waiting={waiting}
            startedAt={message.startedAt}
            endedAt={message.endedAt}
          />
        )}
        {showBubble && (
          <div
            className={cn(
              "rounded-2xl px-4 py-2.5 text-sm text-foreground",
              isUser
                ? "bg-muted/25 dark:bg-muted/40 rounded-tr-sm"
                : "rounded-tl-sm",
            )}
          >
            <div className="space-y-2">
              {message.parts?.map((part, i) => (
                <MessagePart key={i} part={part as UIPart} />
              ))}
              {isStreaming && (
                <span className="inline-block w-0.5 h-4 bg-muted ml-0.5 align-middle animate-pulse rounded" />
              )}
              {hasArtifacts && (
                <ArtifactChips artifacts={message.artifacts ?? []} />
              )}
            </div>
          </div>
        )}
        {!isUser &&
          !waiting &&
          (message.interrupt?.actionRequests.length ?? 0) > 0 && (
            <PlanPanel interrupt={message.interrupt} waiting={false} />
          )}
        {!isUser &&
          !isStreaming &&
          !waiting &&
          (message.usage ||
            (message.feedback?.urls.user_score && onFeedback)) && (
          <div className="mt-0.5 flex flex-wrap items-start gap-x-3 gap-y-1">
            {message.usage && <UsageBadge usage={message.usage} />}
            {message.feedback?.urls.user_score && onFeedback && (
              <MessageFeedback
                feedback={message.feedback}
                onSubmit={onFeedback}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
