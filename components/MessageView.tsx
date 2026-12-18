"use client";

import { ZoomableImage } from "./ZoomableImage";

import { memo, useState, useRef, useEffect, useMemo, type ReactNode } from "react";
import { ArrowDown, Check, ChevronDown, Copy, File as FileIcon, FileText, GitFork, Undo2 } from "lucide-react";
import { MarkdownBody } from "./MarkdownBody";
import { SessionFileLink } from "./SessionLinks";
import { ModelLabel } from "./ModelLabel";
import { ToolResultContent } from "./ToolResultContent";
import { NestedCallSummary, NestedCallTrail, NestedToolCalls } from "./NestedToolCalls";
import { displayedNestedGroup, withCodemodeFailures, type NestedCallGroup } from "@/lib/nested-tool-state";
import {
  areSubagentChildMapsEqual,
  resolveSubagentToolDisplay,
  type SubagentChildMeta,
  type SubagentToolDisplay,
} from "@/lib/subagent-tool-display";
import { imageSource } from "@/lib/message-images";
import { recordedCost, summarizeUsage } from "@/lib/session-usage";
import { copyText } from "@/lib/clipboard";
import { parseCompactionSummary } from "@/lib/compaction-summary";
import { getLastThinkingLine, getStreamingAssistantBlockItems, isEmptyThinkingBlock, joinThinkingContent, mergeConsecutiveThinkingBlocks } from "@/lib/message-display";
import { appendElapsedToUsage, formatDisplayedElapsed, formatTurnTps, readTiming, recordedDuration } from "@/lib/timing-store";
import { useI18n } from "@/lib/i18n";
import { parseUnifiedPatch, type SplitDiffCell } from "@/lib/patch";
import {
  ATTACHMENT_SAVED_PREFIX,
  type AgentMessage,
  type UserMessage,
  type AssistantMessage,
  type CustomMessage,
  type ToolResultMessage,
  type ToolResultView,
  type AssistantContentBlock,
  type TextContent,
  type ImageContent,
  type ToolCallContent,
  type ThinkingContent,
} from "@/lib/types";

const MAX_THINKING_CACHE_ENTRIES = 100;
const thinkingContentCache = new Map<string, Promise<string>>();

function loadThinkingContent(sessionId: string, entryId: string, blockIndex: number): Promise<string> {
  const key = `${sessionId}:${entryId}:${blockIndex}`;
  const cached = thinkingContentCache.get(key);
  if (cached) {
    thinkingContentCache.delete(key);
    thinkingContentCache.set(key, cached);
    return cached;
  }

  const request = fetch(
    `/api/sessions/${encodeURIComponent(sessionId)}/entries/${encodeURIComponent(entryId)}/thinking?blockIndex=${blockIndex}`,
  ).then(async (response) => {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json() as { thinking?: unknown };
    if (typeof data.thinking !== "string") throw new Error("Invalid thinking response");
    return data.thinking;
  }).catch((error) => {
    thinkingContentCache.delete(key);
    throw error;
  });

  thinkingContentCache.set(key, request);
  if (thinkingContentCache.size > MAX_THINKING_CACHE_ENTRIES) {
    const oldestKey = thinkingContentCache.keys().next().value;
    if (oldestKey) thinkingContentCache.delete(oldestKey);
  }
  return request;
}

interface Props {
  message: AgentMessage;
  isStreaming?: boolean;
  toolResults?: Map<string, ToolResultMessage>;
  nestedCalls?: Map<string, NestedCallGroup>;
  subagentChildren?: ReadonlyMap<string, SubagentChildMeta>;
  modelNames?: Record<string, string>;
  modelProviders?: Record<string, string>;
  cwd?: string;
  onOpenFile?: (filePath: string) => void;
  entryId?: string;
  onFork?: (entryId: string) => void;
  forking?: boolean;
  onNavigate?: (entryId: string) => void;
  showTimestamp?: boolean;
  showTps?: boolean;
  showTurnTps?: boolean;
  showCost?: boolean;
  hour12?: boolean;
  sessionId?: string;
  timingMessageId?: string;
  showTurnDuration?: boolean;
  estimatedTurnDuration?: number;
  turnDurationOverride?: { exact?: number; estimate?: number };
  timingBlockIndices?: number[];
  timingRevision?: number;
  liveThinking?: Map<number, number>;
  runningThinking?: Set<number>;
  liveTools?: Map<string, number>;
  runningTools?: Set<string>;
}

function formatTime(ts?: number, hour12 = false): string | null {
  if (!ts) return null;
  const d = new Date(ts);
  const now = new Date();
  const isToday = d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12 });
  if (isToday) return time;
  const date = d.toLocaleDateString([], { month: "short", day: "numeric", year: d.getFullYear() !== now.getFullYear() ? "numeric" : undefined });
  return `${date} ${time}`;
}

function haveSameRelevantToolResults(
  message: AgentMessage,
  previous: Map<string, ToolResultMessage> | undefined,
  next: Map<string, ToolResultMessage> | undefined,
): boolean {
  if (previous === next || message.role !== "assistant") return true;
  for (const block of (message as AssistantMessage).content ?? []) {
    if (block.type === "toolCall" && previous?.get(block.toolCallId) !== next?.get(block.toolCallId)) {
      return false;
    }
  }
  return true;
}

function haveSameRelevantNestedCalls(message: AgentMessage, previous: Map<string, NestedCallGroup> | undefined, next: Map<string, NestedCallGroup> | undefined): boolean {
  if (previous === next || message.role !== "assistant") return true;
  return message.content.every((block) => block.type !== "toolCall" || previous?.get(block.toolCallId) === next?.get(block.toolCallId));
}

function haveSameRelevantSubagentChildren(
  message: AgentMessage,
  previous: ReadonlyMap<string, SubagentChildMeta> | undefined,
  next: ReadonlyMap<string, SubagentChildMeta> | undefined,
): boolean {
  if (previous === next || message.role !== "assistant") return true;
  const hasRelevantTool = (message as AssistantMessage).content?.some(
    (block) => block.type === "toolCall" && (block.toolName.startsWith("subagent_") || block.toolName.split(".").at(-1) === "codemode"),
  );
  if (!hasRelevantTool) return true;
  return areSubagentChildMapsEqual(previous, next);
}

export const MessageView = memo(function MessageView({ message, isStreaming, toolResults, nestedCalls, subagentChildren, modelNames, modelProviders, cwd, onOpenFile, entryId, onFork, forking, onNavigate, showTimestamp, showTps, showTurnTps, showCost = true, hour12 = false, sessionId, timingMessageId, showTurnDuration, estimatedTurnDuration, turnDurationOverride, timingBlockIndices, timingRevision, liveThinking, runningThinking, liveTools, runningTools }: Props) {
  if (message.role === "user") {
    return <UserMessageView message={message as UserMessage} cwd={cwd} onOpenFile={onOpenFile} entryId={entryId} onNavigate={onNavigate} hour12={hour12} />;
  }
  if (message.role === "assistant") {
    return <AssistantMessageView message={message as AssistantMessage} isStreaming={isStreaming} toolResults={toolResults} nestedCalls={nestedCalls} subagentChildren={subagentChildren} modelNames={modelNames} modelProviders={modelProviders} cwd={cwd} onOpenFile={onOpenFile} showTimestamp={showTimestamp} showTps={showTps} showTurnTps={showTurnTps} showCost={showCost} hour12={hour12} sessionId={sessionId} entryId={entryId} onFork={onFork} forking={forking} timingMessageId={timingMessageId} showTurnDuration={showTurnDuration} estimatedTurnDuration={estimatedTurnDuration} turnDurationOverride={turnDurationOverride} timingBlockIndices={timingBlockIndices} timingRevision={timingRevision} liveThinking={liveThinking} runningThinking={runningThinking} liveTools={liveTools} runningTools={runningTools} />;
  }
  if (message.role === "toolResult") {
    // Rendered inline under its toolCall — skip standalone rendering if paired
    return null;
  }
  if (message.role === "custom") {
    if ((message as CustomMessage).customType === "compaction") {
      return <CompactionMessageView message={message as CustomMessage} hour12={hour12} />;
    }
    return <CustomMessageView message={message as CustomMessage} cwd={cwd} onOpenFile={onOpenFile} hour12={hour12} />;
  }
  return null;
}, (prev, next) => {
  return prev.message === next.message
    && prev.isStreaming === next.isStreaming
    && haveSameRelevantToolResults(prev.message, prev.toolResults, next.toolResults)
    && haveSameRelevantNestedCalls(prev.message, prev.nestedCalls, next.nestedCalls)
    && haveSameRelevantSubagentChildren(prev.message, prev.subagentChildren, next.subagentChildren)
    && prev.modelNames === next.modelNames
    && prev.modelProviders === next.modelProviders
    && prev.cwd === next.cwd
    && prev.onOpenFile === next.onOpenFile
    && prev.entryId === next.entryId
    && prev.onFork === next.onFork
    && prev.forking === next.forking
    && prev.onNavigate === next.onNavigate
    && prev.showTimestamp === next.showTimestamp
    && prev.showTps === next.showTps
    && prev.showTurnTps === next.showTurnTps
    && prev.showCost === next.showCost
    && prev.hour12 === next.hour12
    && prev.sessionId === next.sessionId
    && prev.timingMessageId === next.timingMessageId
    && prev.showTurnDuration === next.showTurnDuration
    && prev.estimatedTurnDuration === next.estimatedTurnDuration
    && prev.turnDurationOverride?.exact === next.turnDurationOverride?.exact
    && prev.turnDurationOverride?.estimate === next.turnDurationOverride?.estimate
    && Boolean(prev.turnDurationOverride) === Boolean(next.turnDurationOverride)
    && prev.timingBlockIndices?.join(",") === next.timingBlockIndices?.join(",")
    && prev.timingRevision === next.timingRevision
    && prev.liveThinking === next.liveThinking
    && prev.runningThinking === next.runningThinking
    && prev.liveTools === next.liveTools
    && prev.runningTools === next.runningTools;
});

// ── <file name="..."> tag rendering ──────────────────────────────────────
// Small text attachments are inlined into the user message as
// <file name="...">\ncontent\n</file> (mirroring pi's CLI @file behavior);
// binary/large attachments are referenced as a saved-path hint inside the
// same tag shape. These blocks are rendered as compact chips instead of raw
// markdown so message bubbles stay readable.

const FILE_TAG_RE = /<file name="([^"]*)">([\s\S]*?)<\/file>/g;

function splitFileTags(content: string): Array<
  | { type: "text"; text: string }
  | { type: "file"; name: string; content: string }
> {
  const segments: Array<
    | { type: "text"; text: string }
    | { type: "file"; name: string; content: string }
  > = [];
  FILE_TAG_RE.lastIndex = 0;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = FILE_TAG_RE.exec(content)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: "text", text: content.slice(lastIndex, match.index) });
    }
    segments.push({ type: "file", name: match[1], content: match[2].replace(/^\n+|\n+$/g, "") });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < content.length) {
    segments.push({ type: "text", text: content.slice(lastIndex) });
  }
  return segments;
}

// Absolute-path regex (unix, ~ home, windows drive). File references whose
// content is an absolute path render as a clickable file link (opens in the
// right panel via onOpenFile); anything else falls back to inline/legacy.
const ABSOLUTE_PATH_RE = /^(?:\/|~\/|[a-zA-Z]:[\\/])/;

function FileTagBlock({ name, content, onOpenFile }: { name: string; content: string; onOpenFile?: (filePath: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  const isSavedPath = ABSOLUTE_PATH_RE.test(content);
  const isLegacySavedRef = !isSavedPath && content.startsWith(ATTACHMENT_SAVED_PREFIX);
  const hasInlineContent = Boolean(content) && !isSavedPath && !isLegacySavedRef;

  return (
    <div
      style={{
        borderRadius: 6,
        border: "1px solid var(--border)",
        background: "color-mix(in srgb, var(--bg-panel) 70%, transparent)",
        overflow: "hidden",
        fontSize: 12,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "4px 8px" }}>
        {hasInlineContent ? (
          <FileText size={13} strokeWidth={1.8} aria-hidden="true" style={{ color: "var(--accent)", flexShrink: 0 }} />
        ) : (
          <FileIcon size={13} strokeWidth={1.8} aria-hidden="true" style={{ color: "var(--accent)", flexShrink: 0 }} />
        )}
        {isSavedPath ? (
          <SessionFileLink
            address={content}
            className="markdown-inline-code markdown-inline-file"
            onClick={() => onOpenFile?.(content)}
            title={`Open ${content}`}
            style={{
              flex: 1,
              minWidth: 0,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              textAlign: "left",
              fontFamily: "var(--font-mono)",
              fontSize: 12,
            }}
          >
            {name}
          </SessionFileLink>
        ) : (
          <span
            title={name}
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: 12,
              minWidth: 0,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              flex: 1,
            }}
          >
            {name}
          </span>
        )}
        {hasInlineContent && (
          <button
            onClick={() => setExpanded((v) => !v)}
            style={{
              flexShrink: 0,
              background: "none",
              border: "1px solid var(--border)",
              borderRadius: 5,
              padding: "1px 7px",
              fontSize: 10.5,
              color: "var(--text-muted)",
              cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            {expanded ? "Hide" : "View"}
          </button>
        )}
      </div>
      {isLegacySavedRef && content && (
        <div style={{ padding: "0 8px 5px", fontSize: 11, lineHeight: 1.45, color: "var(--text-dim)" }}>
          {content}
        </div>
      )}
      {expanded && hasInlineContent && (
        <pre
          style={{
            margin: 0,
            padding: "6px 8px",
            maxHeight: 260,
            overflow: "auto",
            fontSize: 11,
            lineHeight: 1.5,
            borderTop: "1px solid var(--border)",
            background: "var(--bg-subtle)",
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
            fontFamily: "var(--font-mono)",
          }}
        >
          {content}
        </pre>
      )}
    </div>
  );
}

// Render parsed user-message segments: consecutive <file> tags (ignoring
// whitespace-only text between them, e.g. the "\n" joining file refs) are
// grouped into one wrapping flex row so multiple attachments share a single
// line; text segments render through MarkdownBody as before.
function renderUserContent(
  segments: Array<{ type: "text"; text: string } | { type: "file"; name: string; content: string }>,
  cwd: string | undefined,
  onOpenFile: ((filePath: string) => void) | undefined,
): ReactNode {
  const nodes: ReactNode[] = [];
  let fileGroup: { name: string; content: string }[] = [];
  let groupIndex = 0;

  const flush = () => {
    if (fileGroup.length === 0) return;
    nodes.push(
      <div
        key={`fg${groupIndex}`}
        style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "4px 0" }}
      >
        {fileGroup.map((f, i) => (
          <FileTagBlock key={`${f.name}:${i}`} name={f.name} content={f.content} onOpenFile={onOpenFile} />
        ))}
      </div>,
    );
    groupIndex += 1;
    fileGroup = [];
  };

  segments.forEach((seg, i) => {
    if (seg.type === "file") {
      fileGroup.push(seg);
      return;
    }
    if (!seg.text.trim()) return; // whitespace-only gaps don't break the file row
    flush();
    nodes.push(
      <MarkdownBody key={`t${i}`} cwd={cwd} onOpenFile={onOpenFile}>{seg.text}</MarkdownBody>,
    );
  });
  flush();
  return nodes;
}

function UserMessageView({ message, cwd, onOpenFile, entryId, onNavigate, hour12 }: {
  message: UserMessage;
  cwd?: string;
  onOpenFile?: (filePath: string) => void;
  entryId?: string;
  onNavigate?: (entryId: string) => void;
  hour12: boolean;
}) {
  const { t } = useI18n();
  const [hovered, setHovered] = useState(false);
  const [copied, setCopied] = useState(false);

  const content =
    typeof message.content === "string"
      ? message.content
      : message.content
          .filter((b): b is TextContent => b.type === "text")
          .map((b) => b.text)
          .join("\n");

  const imageBlocks: ImageContent[] =
    typeof message.content === "string"
      ? []
      : message.content.filter((b): b is ImageContent => b.type === "image");

  const time = formatTime(message.timestamp, hour12);
  const canNavigate = !!entryId && !!onNavigate;

  const copyContent = () => {
    copyText(content).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div
      style={{ marginBottom: 16, display: "flex", flexDirection: "column", alignItems: "flex-end" }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div style={{ display: "flex", alignItems: "flex-end", gap: 6, maxWidth: "85%" }}>
        <div
          className="user-message-bubble"
          style={{
            flex: 1,
            minWidth: 0,
            background: "var(--user-bg)",
            border: "1px solid var(--user-border)",
            borderRadius: 12,
            padding: "8px 12px",
            fontSize: 14,
            lineHeight: 1.6,
            color: "var(--text)",
            wordBreak: "break-word",
          }}
        >
          {imageBlocks.length > 0 && (
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: content ? 8 : 0 }}>
              {imageBlocks.map((img, i) => {
                const src = imageSource(img);
                if (!src) return null;
                return (
                  <ZoomableImage
                    key={i}
                    src={src}
                    alt=""
                    style={{ maxWidth: 240, maxHeight: 240, borderRadius: 6, objectFit: "contain", display: "block", border: "1px solid rgba(59,130,246,0.15)" }}
                  />
                );
              })}
            </div>
          )}
          {content && (() => {
            const segments = splitFileTags(content);
            if (!segments.some((seg) => seg.type === "file")) {
              return <MarkdownBody className="markdown-user-message" cwd={cwd} onOpenFile={onOpenFile}>{content}</MarkdownBody>;
            }
            return (
              <div className="markdown-user-message">
                {renderUserContent(segments, cwd, onOpenFile)}
              </div>
            );
          })()}
        </div>

      </div>

      {/* Bottom row: action buttons + timestamp */}
      <div style={{
        display: "flex", alignItems: "center", justifyContent: "flex-end",
        gap: 8, marginTop: 3,
      }}>
        <div style={{
          display: "flex", alignItems: "center", gap: 0,
          opacity: hovered ? 1 : 0,
          pointerEvents: hovered ? "auto" : "none",
          transition: "opacity 0.12s",
        }}>
          <button
            onClick={copyContent}
            title={t("message.copyMessage")}
            style={{
              display: "flex", alignItems: "center", gap: 4,
              padding: "3px 8px", height: 22,
              background: "none", border: "none",
              borderRadius: 5,
              color: copied ? "var(--accent)" : "var(--text-dim)",
              cursor: "pointer",
              fontSize: 11, fontWeight: 400,
              whiteSpace: "nowrap",
              transition: "color 0.12s",
            }}
            onMouseEnter={(e) => { if (!copied) e.currentTarget.style.color = "var(--accent)"; }}
            onMouseLeave={(e) => { if (!copied) e.currentTarget.style.color = "var(--text-dim)"; }}
          >
            {copied ? (
              <Check size={11} strokeWidth={1.8} aria-hidden="true" />
            ) : (
              <Copy size={11} strokeWidth={1.8} aria-hidden="true" />
            )}
            {copied ? t("general.copied") : t("general.copy")}
          </button>
          {canNavigate && (
            <button
              onClick={() => { onNavigate!(entryId!); }}
              title={t("message.revert")}
              style={{
                display: "flex", alignItems: "center", gap: 4,
                padding: "3px 8px", height: 22,
                background: "none", border: "none",
                borderRadius: 5,
                color: "var(--text-dim)",
                cursor: "pointer",
                fontSize: 11, fontWeight: 400,
                whiteSpace: "nowrap",
                transition: "color 0.12s",
              }}
              onMouseEnter={(e) => { e.currentTarget.style.color = "var(--accent)"; }}
              onMouseLeave={(e) => { e.currentTarget.style.color = "var(--text-dim)"; }}
            >
              <Undo2 size={11} strokeWidth={1.8} aria-hidden="true" />
              {t("message.revert")}
            </button>
          )}
        </div>
        {time && <span style={{ fontSize: 10, color: "var(--text-dim)" }}>{time}</span>}
      </div>
    </div>
  );
}

function AssistantMessageView({
  message,
  isStreaming,
  toolResults,
  nestedCalls,
  subagentChildren,
  modelNames,
  modelProviders,
  cwd,
  onOpenFile,
  showTimestamp,
  showTps = false,
  showTurnTps = false,
  showCost = true,
  hour12,
  sessionId,
  entryId,
  onFork,
  forking,
  timingMessageId,
  showTurnDuration = true,
  estimatedTurnDuration,
  turnDurationOverride,
  timingBlockIndices,
  timingRevision,
  liveThinking,
  runningThinking,
  liveTools,
  runningTools,
}: {
  message: AssistantMessage;
  isStreaming?: boolean;
  toolResults?: Map<string, ToolResultMessage>;
  nestedCalls?: Map<string, NestedCallGroup>;
  subagentChildren?: ReadonlyMap<string, SubagentChildMeta>;
  modelNames?: Record<string, string>;
  modelProviders?: Record<string, string>;
  cwd?: string;
  onOpenFile?: (filePath: string) => void;
  showTimestamp?: boolean;
  showTps?: boolean;
  showTurnTps?: boolean;
  showCost?: boolean;
  hour12: boolean;
  sessionId?: string;
  entryId?: string;
  onFork?: (entryId: string) => void;
  forking?: boolean;
  timingMessageId?: string;
  showTurnDuration?: boolean;
  estimatedTurnDuration?: number;
  turnDurationOverride?: { exact?: number; estimate?: number };
  timingBlockIndices?: number[];
  timingRevision?: number;
  liveThinking?: Map<number, number>;
  runningThinking?: Set<number>;
  liveTools?: Map<string, number>;
  runningTools?: Set<string>;
}) {
  const { t } = useI18n();
  const time = showTimestamp ? formatTime(message.timestamp, hour12) : null;
  const streamingBlockItems = isStreaming ? getStreamingAssistantBlockItems(message).blockItems : null;
  const blockItems = streamingBlockItems ?? mergeConsecutiveThinkingBlocks((message.content ?? [])
    .map((block, originalIndex) => ({ block, originalIndex })))
    .filter(({ block }) => !isEmptyThinkingBlock(block, { isStreaming }));
  const blocks = blockItems.map(({ block }) => block);
  const [hovered, setHovered] = useState(false);
  const [copied, setCopied] = useState(false);
  const streamStartRef = useRef<number | null>(null);
  const [tps, setTps] = useState<number | null>(null);
  const blockItemsRef = useRef(blockItems);
  blockItemsRef.current = blockItems;

  const ownTurnDuration = timingRevision && sessionId && timingMessageId
    ? readTiming(`turn:${sessionId}:${timingMessageId}`) : undefined;
  // Expanded details show one turn; the collapsed answer may supply a group
  // total. Never fall back to just the final turn when part of a group is missing.
  const turnDuration = !showTurnDuration ? undefined : turnDurationOverride !== undefined
    ? turnDurationOverride.exact : ownTurnDuration;
  // TPS uses only the observed first-to-last output window, not request/turn time.
  // Historical timestamps cannot recover this window; never substitute them.
  const generationDuration = showTurnTps && timingRevision && sessionId && timingMessageId
    ? readTiming(`generation:${sessionId}:${timingMessageId}`) : undefined;
  const turnTps = showTurnTps && showTurnDuration
    ? formatTurnTps(message.usage?.output, generationDuration) : "";
  const usageLine = [
    appendElapsedToUsage(
      message.usage ? formatUsage(message.usage, showCost) : "",
      turnDuration,
      showTurnDuration ? (turnDurationOverride !== undefined ? turnDurationOverride.estimate : estimatedTurnDuration) : undefined,
    ),
    turnTps,
  ].filter(Boolean).join(" · ");

  const textContent = blocks
    .filter((b): b is TextContent => b.type === "text")
    .map((b) => b.text)
    .join("\n");

  const copyContent = () => {
    copyText(textContent).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  useEffect(() => {
    if (!isStreaming) {
      streamStartRef.current = null;
      setTps(null);
      return;
    }
    if (!showTps) {
      streamStartRef.current = null;
      setTps(null);
      return;
    }
    const tick = () => {
      const items = blockItemsRef.current;
      const bs = items.map(({ block }) => block);
      const now = Date.now();

      let chars = 0;
      for (const b of bs) {
        if (b.type === "text") chars += (b as TextContent).text?.length ?? 0;
        else if (b.type === "thinking") chars += (b as ThinkingContent).thinking?.length ?? 0;
        else if (b.type === "toolCall") chars += JSON.stringify((b as ToolCallContent).input ?? {}).length;
      }
      if (chars === 0) return;
      if (streamStartRef.current === null) streamStartRef.current = now;
      const elapsed = (now - streamStartRef.current) / 1000;
      if (elapsed > 0.5) setTps(chars / 4 / elapsed);
    };
    const id = setInterval(tick, 300);
    return () => clearInterval(id);
  }, [isStreaming, showTps]);

  if (blocks.length === 0 && !isStreaming) return null;

  return (
    <div
      style={{ marginBottom: 16 }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {/* Model label */}
      <div
        style={{
          fontSize: 11,
          color: "var(--text-dim)",
          marginBottom: 4,
          display: "flex",
          alignItems: "center",
          gap: 6,
        }}
      >
        {message.provider && (
          <ModelLabel
            name={modelNames?.[`${message.provider}:${message.model}`] ?? modelNames?.[message.model] ?? message.model}
            provider={modelProviders?.[`${message.provider}:${message.model}`]}
          />
        )}
        {isStreaming && (() => {
          let chars = 0;
          for (const b of blocks) {
            if (b.type === "text") chars += (b as TextContent).text?.length ?? 0;
            else if (b.type === "thinking") chars += (b as ThinkingContent).thinking?.length ?? 0;
            else if (b.type === "toolCall") chars += JSON.stringify((b as ToolCallContent).input ?? {}).length;
          }
          const est = Math.round(chars / 4);
          return (
            <>

              {est > 0 && (
                <span style={{ display: "flex", alignItems: "center", gap: 4, color: "var(--text)" }} title="Estimated token count while streaming">
                  <span style={{ display: "flex", alignItems: "center", gap: 2, fontSize: 11, fontWeight: 400 }}>
                    <ArrowDown size={10} strokeWidth={1.2} aria-hidden="true" />
                    {est}
                  </span>
                  {showTps && tps !== null && (() => {
                    const bg = tps >= 50 ? "#53b3cb" : tps >= 30 ? "#9bc53d" : tps >= 15 ? "#f9c22e" : "#e01a4f";
                    return (
                      <span style={{ marginLeft: 6, padding: "1px 6px", borderRadius: 4, background: bg, color: "#fff", fontSize: 11, fontWeight: 400 }}>
                        {tps.toFixed(1)} t/s
                      </span>
                    );
                  })()}
                </span>
              )}
            </>
          );
        })()}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {blockItems.map(({ block, originalIndex, originalIndices }) => {
          const sourceIndices = (originalIndices ?? [originalIndex])
            .map((index) => timingBlockIndices?.[index] ?? index);
          const durations = block.type === "thinking" ? sourceIndices.map((index) => (
            liveThinking?.get(index) ?? (!isStreaming && timingRevision && sessionId && timingMessageId
              ? readTiming(`thinking:${sessionId}:${timingMessageId}:${index}`) : undefined)
          )) : [];
          const duration = durations.length > 0 && durations.every((value) => value !== undefined)
            ? durations.reduce<number>((total, value) => total + value!, 0) : undefined;
          return (
            <BlockView
              key={`${entryId ?? "stream"}-${originalIndex}`}
              block={block} toolResults={toolResults} nestedCalls={nestedCalls} subagentChildren={subagentChildren} isStreaming={isStreaming}
              streamingDuration={duration} runningThinking={sourceIndices.some((index) => runningThinking?.has(index))}
              toolCallDurations={liveTools} runningTools={runningTools} sessionTimingId={timingRevision ? sessionId : undefined}
              cwd={cwd} onOpenFile={onOpenFile} sessionId={sessionId} entryId={entryId} blockIndices={sourceIndices}
            />
          );
        })}
      </div>

      <div style={{
        display: "flex", alignItems: "center", gap: 8, marginTop: 4,
      }}>
        {usageLine && !isStreaming && (
          <div style={{ fontSize: 11, color: "var(--text-dim)" }}>{usageLine}</div>
        )}
        {!isStreaming && (textContent || (entryId && onFork)) && (
          <div style={{ display: "flex", alignItems: "center", gap: 0 }}>
            {textContent && (
              <button
                onClick={copyContent}
                title={t("message.copyMessage")}
                style={{
                  display: "flex", alignItems: "center", gap: 4,
                  padding: "3px 8px", height: 22,
                  background: "none", border: "none",
                  borderRadius: 5,
                  color: copied ? "var(--accent)" : "var(--text-dim)",
                  cursor: "pointer",
                  fontSize: 11, fontWeight: 400,
                  whiteSpace: "nowrap",
                  opacity: hovered ? 1 : 0,
                  pointerEvents: hovered ? "auto" : "none",
                  transition: "opacity 0.12s, color 0.12s",
                }}
                onMouseEnter={(e) => { if (!copied) e.currentTarget.style.color = "var(--accent)"; }}
                onMouseLeave={(e) => { if (!copied) e.currentTarget.style.color = "var(--text-dim)"; }}
              >
                {copied ? (
                  <Check size={11} strokeWidth={1.8} aria-hidden="true" />
                ) : (
                  <Copy size={11} strokeWidth={1.8} aria-hidden="true" />
                )}
                {copied ? t("general.copied") : t("general.copy")}
              </button>
            )}
            {entryId && onFork && (
              <button
                onClick={() => onFork(entryId)}
                disabled={forking}
                title={forking ? t("app.creating") : t("message.fork")}
                style={{
                  display: "flex", alignItems: "center", gap: 4,
                  padding: "3px 8px", height: 22,
                  background: "none", border: "none",
                  borderRadius: 5,
                  color: forking ? "var(--accent)" : "var(--text-dim)",
                  cursor: forking ? "not-allowed" : "pointer",
                  fontSize: 11, fontWeight: 400,
                  whiteSpace: "nowrap",
                  opacity: (hovered || forking) ? 1 : 0,
                  pointerEvents: (hovered || forking) ? "auto" : "none",
                  transition: "opacity 0.12s, color 0.12s",
                }}
                onMouseEnter={(e) => { if (!forking) e.currentTarget.style.color = "var(--accent)"; }}
                onMouseLeave={(e) => { if (!forking) e.currentTarget.style.color = "var(--text-dim)"; }}
              >
                <GitFork size={11} strokeWidth={1.8} aria-hidden="true" />
                {forking ? t("app.creating") : t("message.fork")}
              </button>
            )}
          </div>
        )}
        {time && !isStreaming && (
          <span style={{ fontSize: 10, color: "var(--text-dim)", marginLeft: "auto" }}>{time}</span>
        )}
      </div>
    </div>
  );
}

function BlockView({ block, toolResults, nestedCalls, subagentChildren, isStreaming, streamingDuration, runningThinking, toolCallDurations, runningTools, sessionTimingId, cwd, onOpenFile, sessionId, entryId, blockIndices }: { block: AssistantContentBlock; toolResults?: Map<string, ToolResultMessage>; nestedCalls?: Map<string, NestedCallGroup>; subagentChildren?: ReadonlyMap<string, SubagentChildMeta>; isStreaming?: boolean; streamingDuration?: number; runningThinking?: boolean; toolCallDurations?: Map<string, number>; runningTools?: Set<string>; sessionTimingId?: string; cwd?: string; onOpenFile?: (filePath: string) => void; sessionId?: string; entryId?: string; blockIndices: number[] }) {
  if (block.type === "text") {
    return <TextBlock block={block as TextContent} isStreaming={isStreaming} cwd={cwd} onOpenFile={onOpenFile} />;
  }
  if (block.type === "thinking") {
    return <ThinkingBlock block={block as ThinkingContent} duration={streamingDuration} durationRunning={Boolean(runningThinking)} isLive={Boolean(isStreaming)} sessionId={sessionId} entryId={entryId} blockIndices={blockIndices} cwd={cwd} onOpenFile={onOpenFile} />;
  }
  if (block.type === "toolCall") {
    const tc = block as ToolCallContent;
    const result = toolResults?.get(tc.toolCallId);
    const duration = recordedDuration(result?.durationMs) ?? toolCallDurations?.get(tc.toolCallId)
      ?? (sessionTimingId ? readTiming(`tool:${sessionTimingId}:${tc.toolCallId}`) : undefined);
    return <ToolCallBlock block={tc} result={result} nestedGroup={nestedCalls?.get(tc.toolCallId)} subagentChildren={subagentChildren} liveTools={toolCallDurations} sessionId={sessionId} duration={duration} durationRunning={runningTools?.has(tc.toolCallId) ?? false} />;
  }
  return null;
}

function TextBlock({ block, isStreaming, cwd, onOpenFile }: { block: TextContent; isStreaming?: boolean; cwd?: string; onOpenFile?: (filePath: string) => void }) {
  return <MarkdownBody isStreaming={isStreaming} cwd={cwd} onOpenFile={onOpenFile}>{block.text}</MarkdownBody>;
}

function ThinkingBlock({ block, duration, durationRunning, isLive, sessionId, entryId, blockIndices, cwd, onOpenFile }: {
  block: ThinkingContent;
  duration?: number;
  durationRunning: boolean;
  isLive?: boolean;
  sessionId?: string;
  entryId?: string;
  blockIndices: number[];
  cwd?: string;
  onOpenFile?: (filePath: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [content, setContent] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const preview = getLastThinkingLine(content ?? block.thinkingPreview ?? block.thinking);
  const durationLabel = formatDisplayedElapsed(duration, durationRunning);

  const toggle = async () => {
    const nextExpanded = !expanded;
    setExpanded(nextExpanded);
    if (!nextExpanded || !block.deferred || content !== null) return;
    if (!sessionId || !entryId) {
      setError("Thinking content unavailable");
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const parts = await Promise.all(blockIndices.map((index) => loadThinkingContent(sessionId, entryId, index)));
      setContent(joinThinkingContent(parts));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        border: "1px solid var(--border)",
        borderRadius: 6,
        overflow: "hidden",
        fontSize: 13,
      }}
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => void toggle()}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 7,
          width: "100%",
          padding: "6px 10px",
          background: "var(--bg-panel)",
          border: "none",
          color: "var(--text-muted)",
          cursor: "pointer",
          fontSize: 12,
          textAlign: "left",
          minWidth: 0,
        }}
      >
        <span style={{ flexShrink: 0 }}>Thinking</span>
        {!expanded ? (
          <span
            title={preview || undefined}
            style={{
              color: "var(--text-dim)",
              fontFamily: "var(--font-mono)",
              fontSize: 11,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              flex: 1,
              minWidth: 0,
              direction: "rtl",
              textAlign: "left",
            }}
          >
            <span style={{ unicodeBidi: "plaintext" }}>
              <MarkdownBody className="markdown-thinking-preview" inline isStreaming={isLive}>
                {preview}
              </MarkdownBody>
            </span>
          </span>
        ) : (
          <span style={{ flex: 1, minWidth: 0 }} />
        )}
        {durationLabel !== undefined && (
          <span style={{ fontSize: 11, color: "var(--text-dim)", flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>{durationLabel}</span>
        )}
        <ChevronDown
          size={10}
          strokeWidth={1.6}
          aria-hidden="true"
          style={{
            color: "var(--text-dim)",
            flexShrink: 0,
            transform: expanded ? "rotate(180deg)" : "none",
            transition: "transform 0.15s",
          }}
        />
      </button>
      {expanded && (
        <div
          style={{
            padding: "8px 10px",
            color: error ? "#f87171" : "var(--text-muted)",
            fontSize: 12,
            lineHeight: 1.6,
            background: "var(--bg-panel)",
            borderTop: "1px solid var(--border)",
          }}
        >
          {loading ? "Loading thinking..." : error ? error : (
            <MarkdownBody
              className="markdown-thinking-message"
              isStreaming={isLive}
              cwd={cwd}
              onOpenFile={onOpenFile}
            >
              {block.deferred ? content ?? "" : block.thinking}
            </MarkdownBody>
          )}
        </div>
      )}
    </div>
  );
}


function SubagentToolSummary({ display }: { display: SubagentToolDisplay }) {
  return (
    <span className="tool-subagent-summary">
      {display.role && (
        <span className="tool-subagent-role" title={display.role}>
          {display.role}
        </span>
      )}
      {display.title && (
        <span
          className={`tool-subagent-title${display.isFallbackId ? " is-fallback" : ""}`}
          title={display.title}
        >
          {display.title}
        </span>
      )}
    </span>
  );
}

function ToolCallBlock({ block, result, nestedGroup, subagentChildren, liveTools, sessionId, duration, durationRunning }: { block: ToolCallContent; result?: ToolResultMessage; nestedGroup?: NestedCallGroup; subagentChildren?: ReadonlyMap<string, SubagentChildMeta>; liveTools?: Map<string, number>; sessionId?: string; duration?: number; durationRunning: boolean }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const durationLabel = formatDisplayedElapsed(duration, durationRunning);
  // JSON transport decoding already restored escapes in the code string.
  // Render it directly; unescaping again would corrupt literal backslashes.
  const input = block.input;
  const inputStr = typeof input?.code === "string" && Object.keys(input).length === 1
    ? input.code
    : JSON.stringify(input, null, 2);
  const isEditTool = isEditToolName(block.toolName);
  const isCodemode = block.toolName.split(".").at(-1) === "codemode";
  const subagentDisplay = resolveSubagentToolDisplay(block.toolName, input, result, subagentChildren);
  const group = useMemo(() => {
    const nested = displayedNestedGroup(block.toolCallId, result?.nestedCalls, nestedGroup);
    return isCodemode ? withCodemodeFailures(block.toolCallId, nested, result?.details) : nested;
  }, [block.toolCallId, result?.nestedCalls, result?.details, nestedGroup, isCodemode]);
  const hasNested = Boolean(group && (group.calls.length || !group.complete));
  const usage = result?.usage ? summarizeUsage(result.usage) : null;
  const cost = recordedCost(result?.usage);
  const isError = Boolean(block.argumentsError) || (result?.isError ?? false);
  const codemodeError = isCodemode && result?.isError
    ? result.content.filter((item) => item.type === "text").map((item) => item.text).join("\n") : "";
  const admissionMessage = codemodeError.includes("Codemode worker limit reached (") ? "message.codemodeCapacity"
    : codemodeError.includes("The script did not start.")
      ? codemodeError.includes("No codemode worker became free within") ? "message.codemodeWaitCapacity"
        : codemodeError.includes("while waiting for a free codemode worker") ? "message.codemodeWaitTimeout"
          : codemodeError.includes("Script aborted:") ? "message.codemodeWaitAborted" : null
      : null;
  const isPending = !result || result.isPartial === true;
  const isPartialFailure = isCodemode && !isError && !isPending && Boolean(group?.calls.some((call) => call.status === "error"));

  return (
    <div
      style={{
        borderRadius: 7,
        overflow: "hidden",
        fontSize: 12,
        border: isError ? "1px solid rgba(248,113,113,0.45)" : isPending ? "1px solid var(--border)" : isPartialFailure ? "1px solid rgba(234,113,54,0.4)" : "1px solid rgba(34,197,94,0.25)",
        background: isError ? "rgba(248,113,113,0.05)" : isPending ? "var(--bg-panel)" : isPartialFailure ? "rgba(234,113,54,0.07)" : "rgba(34,197,94,0.04)",
      }}
    >
      {/* ── Tool call header ── */}
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 7,
          flexWrap: "wrap",
          width: "100%",
          padding: "6px 10px",
          background: "none",
          border: "none",
          color: "var(--text-muted)",
          cursor: "pointer",
          fontSize: 12,
          textAlign: "left",
          minWidth: 0,
        }}
      >
        <span style={{ color: isError ? "#f87171" : isPending ? "var(--text-muted)" : isPartialFailure ? "#df7136" : "#16a34a", fontFamily: "var(--font-mono)", fontWeight: 600, fontSize: 11, flexShrink: 0 }}>
          {block.toolName}
        </span>
        {block.argumentsError ? <span style={{ color: "#f87171", flex: 1 }}>{t("message.invalidArguments")}</span> : admissionMessage ? (
          <span style={{ color: "#f87171", flex: 1 }}>{t(admissionMessage)}</span>
        ) : isCodemode ? <NestedCallTrail group={group} /> : subagentDisplay ? (
          <SubagentToolSummary display={subagentDisplay} />
        ) : (
          <span style={{ color: "var(--text-dim)", fontFamily: "var(--font-mono)", fontSize: 11, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1, minWidth: 0 }}>
            {getToolPreview(block)}
          </span>
        )}
        {durationLabel !== undefined && (
          <span style={{ fontSize: 11, color: "var(--text-dim)", flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>{durationLabel}</span>
        )}
        <ChevronDown size={10} strokeWidth={1.6} aria-hidden="true" style={{ color: "var(--text-dim)", flexShrink: 0, transform: expanded ? "rotate(180deg)" : "none", transition: "transform 0.15s" }} />
        {hasNested && group && <span style={{ flexBasis: "100%" }}><NestedCallSummary group={group} /></span>}
        {usage && <span style={{ flexBasis: "100%", color: "var(--text-dim)", fontSize: 11 }}>
          {t("session.usage")} {usage.tokens.total.toLocaleString()} tokens · {t("session.recordedCost")} {cost === null ? t("session.unrecorded") : `$${cost.toFixed(4)}`}
        </span>}
      </button>

      {/* ── Expanded: input args ── */}
      {expanded && block.argumentsError && <pre style={{ margin: 0, padding: "8px 10px", borderTop: "1px solid var(--border)", color: "#f87171", whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: 360, overflow: "auto" }}>{block.argumentsError}</pre>}
      {expanded && !block.argumentsError && !isEditTool && (
        <details open={!hasNested}>
        <summary style={{ display: hasNested ? undefined : "none", padding: "8px 10px", color: "var(--text-muted)", borderTop: "1px solid var(--border)", cursor: "pointer" }}>{t("nested.input")}</summary>
        <pre
          style={{
            margin: 0,
            padding: "8px 10px",
            color: "var(--text-muted)",
            fontSize: 12,
            lineHeight: 1.5,
            overflow: "auto",
            background: isPending ? "var(--bg-panel)" : "var(--bg-subtle)",
            borderTop: isError ? "1px solid rgba(248,113,113,0.25)" : isPending ? "1px solid var(--border)" : isPartialFailure ? "1px solid rgba(234,113,54,0.2)" : "1px solid rgba(34,197,94,0.2)",
            whiteSpace: "pre-wrap",
            wordBreak: "break-all",
          }}
        >
          {inputStr}
        </pre>
        </details>
      )}

      {expanded && hasNested && group && <NestedToolCalls key={`${sessionId}:${block.toolCallId}`} rootId={block.toolCallId} group={group} sessionId={sessionId} liveTools={liveTools} subagentChildren={subagentChildren} renderResult={(preview) => <ToolResultOutput result={preview} sessionId={sessionId} />} />}

      {/* The parent output remains authoritative; children are never new messages. */}
      {expanded && result && (hasNested || isCodemode ? (
        <details open>
          <summary style={{ padding: "8px 10px", borderTop: "1px solid var(--border)", color: "var(--text-muted)", cursor: "pointer" }}>{t("nested.output")}</summary>
          <ToolResultOutput result={result} sessionId={sessionId} outputLayouts={isCodemode} />
        </details>
      ) : <ToolResultOutput result={result} sessionId={sessionId} />)}
    </div>
  );
}

function ToolResultOutput({ result, sessionId, outputLayouts = false }: { result: ToolResultView; sessionId?: string; outputLayouts?: boolean }) {
  // Codemode renders its ordered parent content, not inferred per-child results.
  if (outputLayouts) return <ToolResultContent result={result} sessionId={sessionId} outputLayouts />;
  const diff = !result.isError ? getResultDiff(result) : null;
  const hasImages = Boolean(result.deferredImages?.images.length) || result.content.some((block) => block.type === "image");
  return <>
    {(!diff || hasImages) && <ToolResultContent result={result} sessionId={sessionId} />}
    {diff && <PairedDiffResult diff={diff} />}
  </>;
}

interface ResultDiff {
  text: string;
}

function PairedDiffResult({ diff }: {
  diff: ResultDiff;
}) {
  return (
    <div
      style={{
        borderTop: "1px solid rgba(34,197,94,0.15)",
        background: "var(--bg)",
      }}
    >
      <SplitPatchView text={diff.text} />
    </div>
  );
}

function SplitPatchView({ text }: { text: string }) {
  const files = useMemo(() => parseUnifiedPatch(text), [text]);
  if (!files) return <PatchTextView text={text} />;
  const showFileHeaders = files.length > 1;

  return (
    <div style={{ maxHeight: 560, overflowY: "auto", overflowX: "hidden", background: "var(--bg)" }}>
      {files.map((file, fileIndex) => (
        <div
          key={fileIndex}
          style={{
            minWidth: 0,
            borderTop: fileIndex === 0 ? "none" : "1px solid var(--border)",
            fontFamily: "var(--font-mono)",
            fontSize: 12,
            lineHeight: 1.55,
          }}
        >
          {showFileHeaders && (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
                position: "sticky",
                top: 0,
                zIndex: 1,
                background: "var(--bg-panel)",
                borderBottom: "1px solid var(--border)",
              }}
            >
              <SplitDiffHeader title={file.oldPath || "Before"} side="left" />
              <SplitDiffHeader title={file.newPath || "After"} side="right" />
            </div>
          )}

          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)" }}>
            {file.rows.map((row, rowIndex) => {
              if (row.type === "hunk") {
                return null;
              }

              return (
                <div key={rowIndex} style={{ display: "contents" }}>
                  <SplitDiffCellView cell={row.left} side="left" />
                  <SplitDiffCellView cell={row.right} side="right" />
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

function SplitDiffHeader({ title, side }: { title: string; side: "left" | "right" }) {
  return (
    <div
      title={title}
      style={{
        padding: "5px 10px",
        color: "var(--text-dim)",
        borderRight: side === "left" ? "1px solid var(--border)" : "none",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
      }}
    >
      {title}
    </div>
  );
}

function SplitDiffCellView({ cell, side }: { cell: SplitDiffCell; side: "left" | "right" }) {
  const bg =
    cell.type === "added"
      ? "rgba(34,197,94,0.12)"
      : cell.type === "removed"
      ? "rgba(248,113,113,0.13)"
      : cell.type === "empty"
      ? "var(--bg-subtle)"
      : "transparent";
  const marker =
    cell.type === "added" ? "+" : cell.type === "removed" ? "-" : " ";
  const markerColor =
    cell.type === "added" ? "#22c55e" : cell.type === "removed" ? "#f87171" : "var(--text-dim)";

  return (
    <div
      style={{
        display: "flex",
        minWidth: 0,
        background: bg,
        borderRight: side === "left" ? "1px solid var(--border)" : "none",
      }}
    >
      <span
        style={{
          width: 42,
          padding: "0 6px",
          textAlign: "right",
          color: "var(--text-dim)",
          userSelect: "none",
          background: "var(--bg-panel)",
          borderRight: "1px solid var(--border)",
          flexShrink: 0,
        }}
      >
        {cell.lineNo ?? ""}
      </span>
      <span
        style={{
          width: 18,
          padding: "0 5px",
          color: markerColor,
          userSelect: "none",
          fontWeight: cell.type === "context" || cell.type === "empty" ? 400 : 700,
          flexShrink: 0,
        }}
      >
        {marker}
      </span>
      <span
        style={{
          flex: 1,
          minWidth: 0,
          padding: "0 10px 0 0",
          color: cell.type === "empty" ? "var(--text-dim)" : "var(--text)",
          whiteSpace: "pre-wrap",
          overflowWrap: "anywhere",
        }}
      >
        {cell.text || "\u00a0"}
      </span>
    </div>
  );
}

function PatchTextView({ text }: { text: string }) {
  const lines = text.split(/\r?\n/);

  return (
    <div style={{ maxHeight: 520, overflowY: "auto", overflowX: "hidden", fontFamily: "var(--font-mono)", fontSize: 12, lineHeight: 1.55, minWidth: 0 }}>
      {lines.map((line, i) => {
        const kind =
          line.startsWith("@@") ? "hunk" :
          line.startsWith("+") && !line.startsWith("+++") ? "added" :
          line.startsWith("-") && !line.startsWith("---") ? "removed" :
          "context";
        const bg =
          kind === "added" ? "rgba(34,197,94,0.12)" :
          kind === "removed" ? "rgba(248,113,113,0.13)" :
          kind === "hunk" ? "rgba(96,165,250,0.12)" :
          "transparent";
        const color =
          kind === "added" ? "#22c55e" :
          kind === "removed" ? "#f87171" :
          kind === "hunk" ? "var(--accent)" :
          "var(--text)";

        return (
          <div
            key={i}
            style={{
              display: "flex",
              background: bg,
              borderLeft: kind === "added"
                ? "3px solid #22c55e"
                : kind === "removed"
                ? "3px solid #f87171"
                : kind === "hunk"
                ? "3px solid var(--accent)"
                : "3px solid transparent",
            }}
          >
            <span
              style={{
                width: 48,
                padding: "0 8px",
                color: "var(--text-dim)",
                background: "var(--bg-panel)",
                borderRight: "1px solid var(--border)",
                textAlign: "right",
                userSelect: "none",
                flexShrink: 0,
              }}
            >
              {i + 1}
            </span>
            <span style={{ padding: "0 10px", whiteSpace: "pre-wrap", overflowWrap: "anywhere", color }}>
              {line || "\u00a0"}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function getResultDiff(result: ToolResultView): ResultDiff | null {
  const details = result.details;
  if (!isRecord(details)) return null;

  const patch = typeof details.patch === "string" ? details.patch : null;
  if (patch) return { text: patch };

  const diff = typeof details.diff === "string" ? details.diff : null;
  if (diff) return { text: diff };

  return null;
}

function isEditToolName(toolName: string): boolean {
  const name = toolName.toLowerCase();
  return name === "edit" ||
    name.startsWith("edit_") ||
    name.endsWith(".edit") ||
    name.endsWith("_edit") ||
    name.includes("str_replace") ||
    name.includes("replace_editor");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function CompactionMessageView({ message, hour12 }: { message: CustomMessage; hour12: boolean }) {
  const summary = getMessageText(message.content);
  const parsedSummary = useMemo(() => parseCompactionSummary(summary), [summary]);
  const time = formatTime(message.timestamp, hour12);

  return (
    <div style={{ marginBottom: 16 }}>
      <div
        style={{
          border: "1px solid var(--border)",
          borderRadius: 8,
          overflow: "hidden",
          background: "var(--bg)",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "7px 10px",
            borderBottom: "1px solid var(--border)",
            background: "var(--bg-panel)",
            color: "var(--text-muted)",
          }}
        >
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, fontWeight: 650 }}>
            compaction
          </span>
          {time && <span style={{ marginLeft: "auto", color: "var(--text-dim)", fontSize: 10 }}>{time}</span>}
        </div>

        <div style={{ padding: "11px 13px 12px" }}>
          <div style={{ color: "var(--text)", fontSize: 15, fontWeight: 700, lineHeight: 1.35 }}>
            Conversation compacted
          </div>
          <div style={{ marginTop: 3, marginBottom: 10, color: "var(--text)", fontSize: 14, lineHeight: 1.5 }}>
            The conversation history before this point was compacted into the following summary:
          </div>
          {parsedSummary.body ? (
            <MarkdownBody className="markdown-compaction-message">{parsedSummary.body}</MarkdownBody>
          ) : (
            <span style={{ color: "var(--text-dim)", fontSize: 12 }}>(no summary)</span>
          )}
          <CompactionFileMetadata readFiles={parsedSummary.readFiles} modifiedFiles={parsedSummary.modifiedFiles} />
        </div>
      </div>
    </div>
  );
}

function CompactionFileMetadata({ readFiles, modifiedFiles }: { readFiles: string[]; modifiedFiles: string[] }) {
  const total = readFiles.length + modifiedFiles.length;
  if (total === 0) return null;

  const parts = [];
  if (readFiles.length > 0) parts.push(`${readFiles.length} read`);
  if (modifiedFiles.length > 0) parts.push(`${modifiedFiles.length} modified`);

  return (
    <details className="compaction-file-details">
      <summary>File context: {parts.join(", ")}</summary>
      {modifiedFiles.length > 0 && <CompactionFileList title="Modified files" files={modifiedFiles} />}
      {readFiles.length > 0 && <CompactionFileList title="Read files" files={readFiles} />}
    </details>
  );
}

function CompactionFileList({ title, files }: { title: string; files: string[] }) {
  return (
    <div className="compaction-file-section">
      <div className="compaction-file-title">{title}</div>
      <ul className="compaction-file-list">
        {files.map((file) => (
          <li key={file}>{file}</li>
        ))}
      </ul>
    </div>
  );
}

function CustomMessageView({ message, cwd, onOpenFile, hour12 }: { message: CustomMessage; cwd?: string; onOpenFile?: (filePath: string) => void; hour12: boolean }) {
  const isHiddenDisplay = message.display === false;
  const [contentExpanded, setContentExpanded] = useState(!isHiddenDisplay);
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = getMessageText(message.content);
  const images = getMessageImages(message.content);
  const hasDetails = message.details !== undefined;
  const detailsText = hasDetails ? safeJson(message.details) : "";
  const title = formatCustomType(message.customType);
  const time = formatTime(message.timestamp, hour12);

  const copyContent = () => {
    copyText(text || detailsText).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div style={{ marginBottom: 16 }}>
      <div
        style={{
          border: "1px solid var(--border)",
          borderRadius: 8,
          overflow: "hidden",
          background: isHiddenDisplay ? "var(--bg-subtle)" : "var(--bg)",
          opacity: isHiddenDisplay && !contentExpanded ? 0.82 : 1,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "7px 10px",
            borderBottom: "1px solid var(--border)",
            background: "var(--bg-panel)",
            color: "var(--text-muted)",
            fontSize: 12,
          }}
        >
          <span style={{ color: "var(--text-muted)", fontFamily: "var(--font-mono)", fontSize: 11, fontWeight: 650 }}>
            {title}
          </span>
          {isHiddenDisplay && <span style={{ color: "var(--text-dim)", fontSize: 11 }}>hidden extension message</span>}
          {time && <span style={{ marginLeft: "auto", color: "var(--text-dim)", fontSize: 10 }}>{time}</span>}
        </div>

        {contentExpanded ? (
          <div style={{ padding: "6px 9px" }}>
            {images.length > 0 && (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: text ? 8 : 0 }}>
                {images.map((img, i) => {
                  const src = imageSource(img);
                  if (!src) return null;
                  return (
                    <ZoomableImage
                      key={i}
                      src={src}
                      alt=""
                      style={{ maxWidth: 240, maxHeight: 240, borderRadius: 6, objectFit: "contain", display: "block", border: "1px solid var(--border)" }}
                    />
                  );
                })}
              </div>
            )}
            {text ? <MarkdownBody className="markdown-custom-message" cwd={cwd} onOpenFile={onOpenFile}>{text}</MarkdownBody> : <span style={{ color: "var(--text-dim)", fontSize: 12 }}>(no message)</span>}
          </div>
        ) : (
          <button
            onClick={() => setContentExpanded(true)}
            style={{
              display: "block",
              width: "100%",
              padding: "8px 10px",
              border: "none",
              background: "transparent",
              color: "var(--text-dim)",
              cursor: "pointer",
              fontSize: 12,
              textAlign: "left",
            }}
          >
            {text ? previewText(text) : "Show extension message"}
          </button>
        )}

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "4px 9px",
            borderTop: "1px solid var(--border)",
            background: "var(--bg-subtle)",
          }}
        >
          {text || detailsText ? (
            <button
              onClick={copyContent}
              style={{
                padding: "3px 7px",
                border: "none",
                background: "none",
                color: copied ? "var(--accent)" : "var(--text-dim)",
                cursor: "pointer",
                fontSize: 11,
              }}
            >
              {copied ? "Copied" : "Copy"}
            </button>
          ) : null}
          {(hasDetails || isHiddenDisplay) && (
            <button
              onClick={() => {
                if (isHiddenDisplay) setContentExpanded((v) => !v);
                else setDetailsExpanded((v) => !v);
              }}
              style={{
                marginLeft: "auto",
                padding: "3px 7px",
                border: "none",
                background: "none",
                color: "var(--text-dim)",
                cursor: "pointer",
                fontSize: 11,
              }}
            >
              {isHiddenDisplay
                ? (contentExpanded ? "Collapse" : "Expand")
                : (detailsExpanded ? "Hide details" : "Show details")}
            </button>
          )}
        </div>

        {hasDetails && ((isHiddenDisplay && contentExpanded) || (!isHiddenDisplay && detailsExpanded)) && (
          <pre
            style={{
              margin: 0,
              padding: "9px 10px",
              borderTop: "1px solid var(--border)",
              background: "var(--bg)",
              color: "var(--text-muted)",
              fontSize: 12,
              lineHeight: 1.5,
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              maxHeight: 360,
              overflow: "auto",
              fontFamily: "var(--font-mono)",
            }}
          >
            {detailsText}
          </pre>
        )}
      </div>
    </div>
  );
}

function getMessageText(content: CustomMessage["content"] | UserMessage["content"]): string {
  if (typeof content === "string") return content;
  return content
    .filter((b): b is TextContent => b.type === "text")
    .map((b) => b.text)
    .join("\n");
}

function getMessageImages(content: CustomMessage["content"] | UserMessage["content"]): ImageContent[] {
  if (typeof content === "string") return [];
  return content.filter((b): b is ImageContent => b.type === "image");
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function formatCustomType(type: string): string {
  return type || "extension";
}

function previewText(text: string): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return "Show extension message";
  return normalized.length > 140 ? `${normalized.slice(0, 140)}...` : normalized;
}


function getToolPreview(block: ToolCallContent): string {
  const input = block.input;
  if (!input || typeof input !== "object") return "";
  const keys = Object.keys(input).filter((key) => key !== "args");
  if (keys.length === 0) return "";

  // Prefer tool, then path, then question; otherwise use the first non-args field.
  const previewKey = ["tool", "path", "question"].find((key) => keys.includes(key)) ?? keys[0];
  const value = input[previewKey];
  const preview = typeof value === "string" ? value : JSON.stringify(value);
  return (preview ?? "").slice(0, 120);
}

function formatUsage(usage: {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: { total: number };
}, showCost: boolean): string {
  const parts = [];
  if (usage.input) parts.push(`${usage.input.toLocaleString()} in`);
  if (usage.output) parts.push(`${usage.output.toLocaleString()} out`);
  if (usage.cacheRead) parts.push(`${usage.cacheRead.toLocaleString()} cache`);
  if (showCost && usage.cost?.total) parts.push(`$${usage.cost.total.toFixed(4)}`);
  return parts.join(" · ");
}
