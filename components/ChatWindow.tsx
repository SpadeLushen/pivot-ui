"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronRight, FileText, ImagePlus, X } from "lucide-react";
import type { AgentMessage, AssistantContentBlock, AssistantMessage, ExtensionStatusItem, ExtensionUiRequest, SessionInfo, SessionTreeNode, ToolResultMessage } from "@/lib/types";
import { normalizeCustomPanelLines, parseAnsiLine } from "@/lib/ansi";
import { countToolCallBlocks, getDisplayableAssistantBlocks, splitFinalAssistantBlocks } from "@/lib/message-display";
import { MessageView } from "./MessageView";
import { SessionLinkScope } from "./SessionLinks";
import { ChatInput, type ChatInputHandle } from "./ChatInput";
import { InteractionHeader, InteractionChoice } from "./InteractionSurface";
import { SessionInteractionDock } from "./SessionInteractionDock";
import { SessionDialog, SessionDialogScope } from "./SessionDialog";
import { ChatMinimap, useMessageRefs } from "./ChatMinimap";
import { useChatViewport } from "./useChatViewport";
import { ChatMessageSearch, type MessageSearchControl, type SearchRow } from "./ChatMessageSearch";
import searchStyles from "./ChatMessageSearch.module.css";
import { useAgentSession, type AgentPhase, type NoticeItem } from "@/hooks/useAgentSession";
import { useAudio } from "@/hooks/useAudio";
import { useDragDrop } from "@/hooks/useDragDrop";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useI18n } from "@/lib/i18n";
import { usePreferences } from "@/lib/preferences-context";
import type { EnterBehavior, TimeFormat } from "@/lib/preferences-types";
import type { SessionStatsInfo } from "@/lib/pi-types";
import type { SessionData } from "@/lib/session-detail";
import { getVisibleRenderWindow } from "@/lib/chat-lazy-load";
import { EXTENSION_STATUSLINE_WIDGET_KEY } from "@/lib/extension-statusline";
import { assistantTimingId, readTiming } from "@/lib/timing-store";
import { estimateGroupedTurnDuration, estimateTurnDuration, sumPreciseTurnDurations } from "@/lib/turn-duration";
import { buildSubagentChildMap } from "@/lib/subagent-tool-display";

export interface CompactionControls {
  isCompacting: boolean;
  isStreaming: boolean;
  error: string | null;
  compact: () => void;
  abort: () => void;
}

interface Props {
  embedded?: boolean;
  messageSearch?: MessageSearchControl;
  session: SessionInfo | null;
  subagentSessions?: readonly SessionInfo[];
  initialSessionData?: SessionData | null;
  newSessionCwd: string | null;
  newSessionDraftRoot: string | null;
  onAgentEnd?: () => void;
  onSessionCreated?: (session: SessionInfo) => void;
  onUserMessageSent?: (cwd: string, projectRoot?: string | null) => void;
  onSessionNameChange?: (sessionId: string, name: string | undefined) => void;
  onSessionForked?: (newSessionId: string) => void;
  modelsRefreshKey?: number;
  chatInputRef?: React.RefObject<ChatInputHandle | null>;
  onBranchDataChange?: (tree: SessionTreeNode[], activeLeafId: string | null, onLeafChange: (leafId: string | null) => void) => void;
  onSystemPromptChange?: (prompt: string | null) => void;
  onSessionStatsChange?: (stats: SessionStatsInfo | null) => void;
  onCompactionStateChange?: (controls: CompactionControls | null) => void;
  onExtensionStatusesChange?: (statuses: ExtensionStatusItem[] | null) => void;
  onSessionStatsPanelOpen?: () => void;
  onContextUsageChange?: (usage: { percent: number | null; contextWindow: number; tokens: number | null } | null) => void;
  showTps?: boolean;
  showTurnTps?: boolean;
  showCost?: boolean;
  timeFormat?: TimeFormat;
  enterBehavior?: EnterBehavior;
  onOpenFile?: (filePath: string) => void;
  onCwdChange?: (cwd: string, projectRoot: string) => void;
  packsRefreshKey?: number;
  onPacksChanged?: () => void;
}

function phaseLabel(phase: AgentPhase): string {
  if (phase?.kind === "running_tools") {
    const names = phase.tools.map((t) => t.name);
    if (names.length === 0) return "Running tool...";
    if (names.length === 1) return `Running ${names[0]}...`;
    if (names.length <= 3) return `Running ${names.join(", ")}...`;
    return `Running ${names.slice(0, 2).join(", ")} (+${names.length - 2})...`;
  }
  if (phase?.kind === "waiting_model") return "Waiting for model...";
  if (phase?.kind === "running_command") return "Running command...";
  return "Thinking...";
}

const CHAT_MINIMAP_WIDTH = 36;
const CHAT_COLUMN_PADDING = 16;
const CHAT_INPUT_RIGHT_PADDING = CHAT_COLUMN_PADDING + CHAT_MINIMAP_WIDTH;
const SUBAGENT_MAIN_BUILTIN_SLASH_COMMANDS = ["reload", "name", "session", "copy"] as const;
const SUBAGENT_EMBEDDED_BUILTIN_SLASH_COMMANDS = ["reload", "name", "copy"] as const;

function hasFinalAssistantAnswer(message: AgentMessage): boolean {
  if (message.role !== "assistant") return false;
  return splitFinalAssistantBlocks(message as AssistantMessage).answerBlocks.some((block) => (
    block.type === "image" || (block.type === "text" && block.text.trim().length > 0)
  ));
}

function findFinalAssistantIndex(messages: AgentMessage[], userIdx: number, endIdx: number): number {
  for (let candidateIdx = endIdx - 1; candidateIdx > userIdx; candidateIdx--) {
    if (hasFinalAssistantAnswer(messages[candidateIdx])) return candidateIdx;
  }
  for (let candidateIdx = endIdx - 1; candidateIdx > userIdx; candidateIdx--) {
    if (messages[candidateIdx]?.role === "assistant") return candidateIdx;
  }
  return -1;
}

function countToolCalls(messages: AgentMessage[], indices: number[]): number {
  let count = 0;
  for (const idx of indices) {
    const msg = messages[idx];
    if (msg?.role !== "assistant") continue;
    count += countToolCallBlocks(getDisplayableAssistantBlocks(msg as AssistantMessage));
  }
  return count;
}

function hasDisplayableProcessMessage(message: AgentMessage): boolean {
  if (message.role === "assistant") {
    return getDisplayableAssistantBlocks(message as AssistantMessage).length > 0;
  }
  return message.role === "custom";
}

function withAssistantBlocks(
  message: AssistantMessage,
  content: AssistantContentBlock[],
  options: { omitUsage?: boolean } = {},
): AssistantMessage {
  const next = { ...message, content };
  if (options.omitUsage) next.usage = undefined;
  return next;
}

function ProcessDetailsGroup({ messageCount, toolCallCount, expanded, onToggle, children }: { messageCount: number; toolCallCount: number; expanded: boolean; onToggle: () => void; children: ReactNode }) {
  const parts = ["Process details", `${messageCount} ${messageCount === 1 ? "message" : "messages"}`];
  if (toolCallCount > 0) parts.push(`${toolCallCount} ${toolCallCount === 1 ? "tool call" : "tool calls"}`);

  return (
    <div style={{ marginBottom: 14 }}>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          width: "auto",
          minHeight: 24,
          padding: "2px 0",
          border: "none",
          background: "transparent",
          color: "var(--text-muted)",
          cursor: "pointer",
          fontSize: 12,
          textAlign: "left",
        }}
        title={expanded ? "Collapse process details" : "Expand process details"}
      >
        <ChevronRight size={12} strokeWidth={1.6} aria-hidden="true" style={{ flexShrink: 0, transform: expanded ? "rotate(90deg)" : "none", transition: "transform 0.15s" }} />
        <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {parts.join(" · ")}
        </span>
      </button>
      {expanded && (
        <div style={{ marginTop: 8 }}>
          {children}
        </div>
      )}
    </div>
  );
}

export function ChatWindow({ embedded=false, messageSearch, session, subagentSessions, initialSessionData, newSessionCwd, newSessionDraftRoot, onAgentEnd, onSessionCreated, onUserMessageSent, onSessionNameChange, onSessionForked, modelsRefreshKey, chatInputRef, onBranchDataChange, onSystemPromptChange, onSessionStatsChange, onCompactionStateChange, onExtensionStatusesChange, onSessionStatsPanelOpen, onContextUsageChange, showTps = false, showTurnTps = false, showCost = true, timeFormat = "24", enterBehavior = "followUp", onOpenFile, onCwdChange, packsRefreshKey, onPacksChanged }: Props) {
  const [expandedProcessGroups, setExpandedProcessGroups] = useState<Set<string>>(() => new Set());
  const toggleProcessGroup = useCallback((key: string) => {
    setExpandedProcessGroups((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  const { t } = useI18n();
  const { preferences } = usePreferences();
  const guardLinks = preferences["session-links-require-ctrl"];
  const { soundEnabled, onSoundToggle, playDoneSound, unlockAudio } = useAudio();
  const isMobile = useIsMobile();
  // The dialog's background interaction includes both messages and their minimap.
  const messageListRegionRef = useRef<HTMLDivElement>(null);

  const hour12 = timeFormat === "12";

  // Wrap onAgentEnd to play the completion sound. This is more reliable than
  // wrapping handleAgentEventRef because useAgentSession overwrites that ref
  // on every render (it syncs the latest callback), which would blow away an
  // externally-installed wrapper after the first re-render.
  const playDoneSoundRef = useRef(playDoneSound);
  playDoneSoundRef.current = playDoneSound;
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;
  const wrappedOnAgentEnd = useCallback(() => {
    if (soundEnabledRef.current) {
      playDoneSoundRef.current();
    }
    onAgentEnd?.();
  }, [onAgentEnd]);

  const {
    loading, error, messages, entryIds, entryTimestamps, streamState,
    agentRunning, inputSending, modelSelectionPending, modelDefaultsPending, catalogLoading, promptGeneration, modelNames, modelProviders, modelList, modelThinkingLevels, modelThinkingLevelMaps, thinkingLevel,
    openRouterCatalog, modelCatalogError, modelScopeDiagnostics, modelsRefreshing, modelsRefreshError, refreshOpenRouterModels,
    retryInfo, contextUsage, forkingEntryId,
    isCompacting, compactError, compactResult, displayModel: displayModelValue, selectedModelInfo, routedModel, selectionNotice, sessionStats,
    slashCommands, slashCommandsLoading, slashCommandsError, queuedMessages,
    notices, dismissNotice, extensionDialog, extensionCustomUi, extensionInteraction, extensionInteractions, setExtensionInteractionValue,
    extensionStatuses, extensionWidgets, respondToExtensionUi, sendExtensionCustomInput, addNotice,
    isAutoModelSelection,
    agentPhase, timings, nestedCalls, partialToolResults,
    isNew,
    sessionIdRef,
    missingCwd, handleSend, handleAbort, handleFork, handleNavigate, handleModelChange,
    handleCompact, handleSteer, handleFollowUp, handlePromptWithStreamingBehavior, handleToggleQueuedMessage, handleAbortCompaction,
    handleRecallQueue,
    handleBuiltinSlashCommand,
    handleThinkingLevelChange, loadSlashCommands, loadSlashArgumentCompletions, prewarmForInput,
  } = useAgentSession({
    embedded, session, initialSessionData, newSessionCwd, onAgentEnd: wrappedOnAgentEnd, onSessionCreated, onUserMessageSent, onSessionNameChange, onSessionForked,
    modelsRefreshKey, packsRefreshKey, onPacksChanged, chatInputRef, onBranchDataChange, onSystemPromptChange, onSessionStatsPanelOpen,
  });

  // A new session starts without a message viewport; it mounts on the first
  // prompt even though loading stays false. Reattach selection listeners then.
  const isEmptyNew = isNew && messages.length === 0 && !streamState.isStreaming && !agentRunning;
  const showWelcome = isEmptyNew && !extensionInteraction;
  const {
    workspaceRef, visibleCount, pinnedVisibleStart, rememberVisibleStart, sentinelRef, loadEarlier,
    scrollContainerRef, markUserScrollIntent, jumpToMessage, revealSearchHit, searchHitKey, messagesEndRef, lastUserMessageRef,
  } = useChatViewport({
    messageCount: messages.length,
    streamingMessage: streamState.streamingMessage,
    agentRunning,
    loading,
    hasMessageViewport: !isEmptyNew,
    promptGeneration,
  });
  // Push session stats up to AppShell for the top bar.
  // Compare scalar fields to avoid loops from new object identity each render.
  const statsKey = sessionStats
    ? [
      sessionStats.sessionId,
      sessionStats.sessionFile ?? "",
      sessionStats.sessionName ?? "",
      sessionStats.userMessages,
      sessionStats.assistantMessages,
      sessionStats.toolCalls,
      sessionStats.toolResults,
      sessionStats.totalMessages,
      sessionStats.tokens.input,
      sessionStats.tokens.output,
      sessionStats.tokens.cacheRead,
      sessionStats.tokens.cacheWrite,
      sessionStats.tokens.total,
      sessionStats.cost ?? 0,
      JSON.stringify(sessionStats.accounting),
      JSON.stringify(sessionStats.contextUsage),
      sessionStats.statsUnavailable ?? false,
    ].join("|")
    : null;
  const sessionStatsRef = useRef(sessionStats);
  sessionStatsRef.current = sessionStats;
  useEffect(() => {
    onSessionStatsChange?.(sessionStatsRef.current);
  }, [statsKey, onSessionStatsChange]);
  useEffect(() => () => { onSessionStatsChange?.(null); }, [onSessionStatsChange]);

  // Expose current compaction actions to the top bar without tying them to the
  // composer UI. Refs keep the action wrappers current between state updates.
  const compactActionRef = useRef(handleCompact);
  compactActionRef.current = handleCompact;
  const abortCompactionActionRef = useRef(handleAbortCompaction);
  abortCompactionActionRef.current = handleAbortCompaction;
  useEffect(() => {
    onCompactionStateChange?.({
      isCompacting,
      isStreaming: agentRunning,
      error: compactError,
      compact: () => compactActionRef.current(),
      abort: () => abortCompactionActionRef.current(),
    });
  }, [agentRunning, isCompacting, compactError, onCompactionStateChange]);
  useEffect(() => () => { onCompactionStateChange?.(null); }, [onCompactionStateChange]);

  // Push extension statuses up to AppShell for the top bar. Keep the cleanup
  // separate from the value effect so updates do not briefly clear the header.
  const extensionStatusesKey = JSON.stringify(extensionStatuses);
  const extensionStatusesRef = useRef(extensionStatuses);
  extensionStatusesRef.current = extensionStatuses;
  useEffect(() => {
    onExtensionStatusesChange?.(extensionStatusesRef.current);
  }, [extensionStatusesKey, onExtensionStatusesChange]);
  useEffect(() => () => { onExtensionStatusesChange?.(null); }, [onExtensionStatusesChange]);

  // Push context usage up to AppShell as well.
  const ctxKey = contextUsage
    ? `${contextUsage.percent ?? "null"}|${contextUsage.contextWindow}|${contextUsage.tokens ?? "null"}`
    : null;
  const contextUsageRef = useRef(contextUsage);
  contextUsageRef.current = contextUsage;
  useEffect(() => {
    onContextUsageChange?.(contextUsageRef.current);
  }, [ctxKey, onContextUsageChange]);
  useEffect(() => () => { onContextUsageChange?.(null); }, [onContextUsageChange]);

  const onDrop = useCallback((files: File[]) => {
    if (agentRunning || extensionInteraction) return;
    chatInputRef?.current?.addFiles(files);
  }, [agentRunning, extensionInteraction, chatInputRef]);

  const { isDragOver, handleDragEnter, handleDragOver, handleDragLeave, handleDrop } = useDragDrop(onDrop);

  const visibleMessages = messages.filter((m) => m.role === "user" || m.role === "assistant");
  const messageRefs = useMessageRefs(visibleMessages.length + (streamState.streamingMessage ? 1 : 0));

  const messageCwd = session?.cwd ?? newSessionCwd ?? undefined;
  const currentSessionId = session?.id ?? sessionIdRef.current ?? undefined;

  // Final transcript results take precedence over live partial snapshots.
  const toolResultsMap = useMemo(() => {
    const map = new Map<string, ToolResultMessage>(partialToolResults);
    for (const msg of messages) {
      if (msg.role === "toolResult") {
        map.set((msg as ToolResultMessage).toolCallId, msg as ToolResultMessage);
      }
    }
    return map;
  }, [messages, partialToolResults]);

  const subagentChildren = useMemo(
    () => buildSubagentChildMap(subagentSessions, currentSessionId, messages, toolResultsMap),
    [subagentSessions, currentSessionId, messages, toolResultsMap],
  );

  const availableThinkingLevels = displayModelValue
    ? (modelThinkingLevels[`${displayModelValue.provider}:${displayModelValue.modelId}`] ?? null)
    : null;

  const currentThinkingLevelMap = displayModelValue
    ? (modelThinkingLevelMaps[`${displayModelValue.provider}:${displayModelValue.modelId}`] ?? null)
    : null;
  const errorNotices = notices.filter((notice) => notice.type === "error");
  const nonErrorNotices = notices.filter((notice) => notice.type !== "error");
  const latestErrorNotice = errorNotices[errorNotices.length - 1] ?? null;

  const subagentBuiltinSlashCommands = session?.subagent
    ? (onSessionStatsPanelOpen ? SUBAGENT_MAIN_BUILTIN_SLASH_COMMANDS : SUBAGENT_EMBEDDED_BUILTIN_SLASH_COMMANDS)
    : undefined;

  const chatInputElement = (
    <ChatInput
      ref={chatInputRef}
      suspended={!!extensionInteraction}
      onSend={handleSend}
      missingCwd={missingCwd}
      onAbort={handleAbort}
      onInputActivity={session?.subagent ? undefined : prewarmForInput}
      onSteer={agentRunning && !session?.subagent ? handleSteer : undefined}
      onFollowUp={agentRunning ? handleFollowUp : undefined}
      onToggleQueuedMessage={agentRunning && !session?.subagent ? handleToggleQueuedMessage : undefined}
      onPromptWithStreamingBehavior={agentRunning ? handlePromptWithStreamingBehavior : undefined}
      enterBehavior={session?.subagent ? "followUp" : enterBehavior}
      isStreaming={agentRunning}
      isInputSending={inputSending}
      isModelSelectionPending={modelSelectionPending}
      modelDefaultsPending={modelDefaultsPending}
      catalogLoading={catalogLoading}
      model={selectedModelInfo}
      routedModel={routedModel}
      selectionNotice={selectionNotice}
      isAutoModelSelection={isAutoModelSelection}
      modelNames={modelNames}
      modelList={modelList}
      onModelChange={session?.subagent ? undefined : handleModelChange}
      onRefreshModels={refreshOpenRouterModels}
      openRouterCatalog={openRouterCatalog}
      modelCatalogError={modelCatalogError}
      modelScopeDiagnostics={modelScopeDiagnostics}
      modelsRefreshing={modelsRefreshing}
      modelsRefreshError={modelsRefreshError}
      isCompacting={isCompacting}
      compactResult={compactResult}
      thinkingLevel={thinkingLevel}
      onThinkingLevelChange={!session?.subagent && (session || isNew) ? handleThinkingLevelChange : undefined}
      availableThinkingLevels={availableThinkingLevels}
      thinkingLevelMap={currentThinkingLevelMap}
      retryInfo={retryInfo}
      errorNotice={latestErrorNotice}
      onDismissError={latestErrorNotice ? () => dismissNotice(latestErrorNotice.id) : undefined}
      queuedMessages={queuedMessages}
      onRecallQueue={session?.subagent ? undefined : handleRecallQueue}
      slashCommands={slashCommands}
      slashCommandsLoading={slashCommandsLoading}
      slashCommandsError={slashCommandsError}
      slashEmptyMessage={session?.subagent ? t("slash.noSubagentCommands") : undefined}
      onLoadSlashCommands={loadSlashCommands}
      onLoadSlashArgumentCompletions={loadSlashArgumentCompletions}
      builtinSlashCommands={subagentBuiltinSlashCommands}
      onBuiltinCommand={handleBuiltinSlashCommand}
      soundEnabled={soundEnabled}
      onSoundToggle={onSoundToggle}
      onAudioUnlock={unlockAudio}
      onNotice={(message, type) => addNotice({ message, type })}
      draftKey={session?.id ?? (newSessionDraftRoot ? `new:${newSessionDraftRoot}` : undefined)}
      cwd={session?.cwd ?? newSessionCwd}
      onCwdChange={onCwdChange}
      packsRefreshKey={packsRefreshKey}
      onPacksChanged={onPacksChanged}
    />
  );

  const aboveEditorWidgets = extensionWidgets.filter((widget) => widget.key !== EXTENSION_STATUSLINE_WIDGET_KEY && widget.placement !== "belowEditor");
  const belowEditorWidgets = extensionWidgets.filter((widget) => widget.key !== EXTENSION_STATUSLINE_WIDGET_KEY && widget.placement === "belowEditor");

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-text-muted">
        Loading session...
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-full items-center justify-center text-red-400">
        {error}
      </div>
    );
  }

  // Collect destinations from the same render pass that splits answers and
  // groups process details, before paging removes any history from the DOM.
  const searchRows: SearchRow[] = [];
  let historyRowCount = 0;
  const streamKey = `stream-${promptGeneration}`;

  return (
    <SessionDialogScope messageListRef={messageListRegionRef}>
    <div
      ref={workspaceRef}
      className={`chat-workspace ${showWelcome ? "chat-empty-workspace" : "chat-session-workspace"} relative flex h-full flex-col overflow-hidden`}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDragOver && !agentRunning && !extensionInteraction && (
        <div className="pointer-events-none absolute inset-0 z-50 flex animate-[drop-zone-in_0.15s_ease_both] items-center justify-center bg-[rgba(37,99,235,0.06)] backdrop-blur-[1px]">
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            {[0, 0.8, 1.6].map((delay) => (
              <div
                key={delay}
                className="absolute h-[720px] w-[720px] rounded-full border-[1.5px] border-solid border-[rgba(37,99,235,0.5)] animate-[drop-ripple_2.4s_ease-out_infinite_backwards]"
                style={{ transformOrigin: "center", animationDelay: `${delay}s` }}
              />
            ))}
          </div>
          <ImagePlus size={116} strokeWidth={1.1} aria-hidden="true" className="drop-shadow-[0_6px_18px_rgba(37,99,235,0.18)] text-[rgba(37,99,235,0.68)]" />
        </div>
      )}

      {!isEmptyNew && (
      <div className="chat-scroll-region relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <div
          style={{
            position: "absolute",
            top: 12,
            left: 0,
            right: isMobile ? 0 : CHAT_MINIMAP_WIDTH,
            zIndex: 40,
            padding: `0 ${CHAT_COLUMN_PADDING}px`,
            pointerEvents: "none",
          }}
        >
          <div style={{ maxWidth: 820, margin: "0 auto" }}>
            <NoticeShelf notices={nonErrorNotices} floating align="right" />
          </div>
        </div>
        <div ref={messageListRegionRef} className="relative flex flex-1 overflow-hidden">
        <div
          ref={scrollContainerRef}
          className="chat-message-scroll flex-1 overflow-y-auto pt-4 [scrollbar-width:none]"
          data-guard-links={guardLinks || undefined}
        >
          <SessionLinkScope enabled={guardLinks} cwd={messageCwd} sessionId={currentSessionId} notify={addNotice}>
          <div style={{ padding: `0 ${CHAT_COLUMN_PADDING}px` }}>
            <div style={{ maxWidth: 820, margin: "0 auto" }}>
              <ExtensionWidgets widgets={aboveEditorWidgets} />

            {(() => {
              let lastUserIdx = -1;
              for (let i = messages.length - 1; i >= 0; i--) {
                if (messages[i].role === "user") { lastUserIdx = i; break; }
              }

              const visibleRefIndexByMessage = new Map<number, number>();
              let refIdx = 0;
              messages.forEach((msg, idx) => {
                if (msg.role === "user" || msg.role === "assistant") {
                  visibleRefIndexByMessage.set(idx, refIdx++);
                }
              });

              const attachVisibleRef = (idx: number, refIndex: number) => (el: HTMLDivElement | null) => {
                messageRefs.current[refIndex] = el;
                if (idx === lastUserIdx) lastUserMessageRef.current = el;
              };

              const renderMessage = (idx: number, options: { processGroupId?: string; keyPrefix?: string; messageOverride?: AgentMessage; showTimestamp?: boolean; allowFork?: boolean; turnDurationOverride?: { exact?: number; estimate?: number } } = {}): ReactNode => {
                const msg = options.messageOverride ?? messages[idx];
                const isVisible = msg.role === "user" || msg.role === "assistant";
                const currentRefIdx = visibleRefIndexByMessage.get(idx);
                const keyPrefix = options.keyPrefix ?? "message";
                let showTimestamp = false;
                if (msg.role === "assistant") {
                  showTimestamp = true;
                  for (let j = idx + 1; j < messages.length; j++) {
                    const r = messages[j].role;
                    if (r === "user") break;
                    if (r === "assistant") { showTimestamp = false; break; }
                  }
                  // Hide on the currently-streaming tail (the streaming bubble owns the live timestamp)
                  if (showTimestamp && streamState.isStreaming && idx === messages.length - 1) {
                    showTimestamp = false;
                  }
                }
                if (options.showTimestamp !== undefined) showTimestamp = options.showTimestamp;
                const timingMessageId = msg.role === "assistant" ? assistantTimingId(messages[idx] as AssistantMessage) : undefined;
                const isActiveTimingMessage = agentRunning && idx > lastUserIdx && timingMessageId !== undefined
                  && timingMessageId === timings.liveAssistantId;
                const view = (
                  <MessageView
                    key={`${keyPrefix}-view-${idx}`}
                    message={msg}
                    toolResults={toolResultsMap}
                    nestedCalls={nestedCalls}
                    subagentChildren={subagentChildren}
                    modelNames={modelNames}
                    modelProviders={modelProviders}
                    cwd={messageCwd}
                    onOpenFile={onOpenFile}
                    entryId={entryIds[idx]}
                    onFork={!isNew && options.allowFork ? handleFork : undefined}
                    forking={forkingEntryId === entryIds[idx]}
                    onNavigate={session?.subagent || agentRunning || inputSending || isCompacting ? undefined : handleNavigate}
                    showTimestamp={showTimestamp}
                    showTps={showTps}
                    showTurnTps={showTurnTps}
                    showCost={showCost}
                    hour12={hour12}
                    sessionId={currentSessionId}
                    timingMessageId={timingMessageId}
                    showTurnDuration={!options.messageOverride || Boolean((msg as AssistantMessage).usage)}
                    turnDurationOverride={options.turnDurationOverride}
                    estimatedTurnDuration={timingMessageId && (!agentRunning || idx < lastUserIdx)
                      ? estimateTurnDuration(messages, entryTimestamps, idx) : undefined}
                    timingBlockIndices={options.messageOverride && msg.role === "assistant"
                      ? (msg as AssistantMessage).content.map((block) => (messages[idx] as AssistantMessage).content.indexOf(block)) : undefined}
                    timingRevision={timings.revision}
                    liveThinking={isActiveTimingMessage ? timings.liveThinking : undefined}
                    runningThinking={isActiveTimingMessage ? timings.runningThinking : undefined}
                    liveTools={agentRunning && idx > lastUserIdx ? timings.liveTools : undefined}
                    runningTools={agentRunning && idx > lastUserIdx ? timings.runningTools : undefined}
                  />
                );
                if (!isVisible || currentRefIdx === undefined) return view;
                const key = `${keyPrefix}-${idx}`;
                if (messageSearch) {
                  searchRows.push({ key, rowIndex: rendered.length, processGroupId: options.processGroupId, message: msg });
                }
                return (
                  <div key={key} data-chat-message={key} className={searchHitKey === key ? searchStyles.target : undefined}
                    ref={options.processGroupId ? undefined : attachVisibleRef(idx, currentRefIdx)}>
                    {view}
                  </div>
                );
              };

              const rendered: ReactNode[] = [];
              for (let idx = 0; idx < messages.length;) {
                const msg = messages[idx];
                if (msg.role !== "user") {
                  rendered.push(renderMessage(idx));
                  idx += 1;
                  continue;
                }

                const userIdx = idx;
                let endIdx = userIdx + 1;
                while (endIdx < messages.length && messages[endIdx].role !== "user") endIdx += 1;

                const finalAssistantIdx = findFinalAssistantIndex(messages, userIdx, endIdx);

                if (finalAssistantIdx === -1) {
                  for (let renderIdx = userIdx; renderIdx < endIdx; renderIdx++) {
                    rendered.push(renderMessage(renderIdx));
                  }
                  idx = endIdx;
                  continue;
                }

                const isLiveTail = (agentRunning || streamState.isStreaming) && endIdx === messages.length && userIdx === lastUserIdx;
                if (isLiveTail) {
                  for (let renderIdx = userIdx; renderIdx < endIdx; renderIdx++) {
                    rendered.push(renderMessage(renderIdx));
                  }
                  idx = endIdx;
                  continue;
                }

                rendered.push(renderMessage(userIdx));

                const processIndices: number[] = [];
                for (let processIdx = userIdx + 1; processIdx < finalAssistantIdx; processIdx++) {
                  processIndices.push(processIdx);
                }
                const visibleProcessIndices = processIndices.filter((processIdx) => hasDisplayableProcessMessage(messages[processIdx]));
                const finalAssistant = messages[finalAssistantIdx] as AssistantMessage;
                const finalSplit = splitFinalAssistantBlocks(finalAssistant);
                const finalProcessMessage = finalSplit.processBlocks.length > 0
                  ? withAssistantBlocks(finalAssistant, finalSplit.processBlocks, { omitUsage: true })
                  : null;
                const finalAnswerMessage = finalSplit.answerBlocks.length > 0
                  ? withAssistantBlocks(finalAssistant, finalSplit.answerBlocks)
                  : null;

                const processCount = visibleProcessIndices.length + (finalProcessMessage ? 1 : 0);
                const processGroupId = `${entryIds[userIdx] ?? userIdx}:${entryIds[finalAssistantIdx] ?? finalAssistantIdx}`;
                const processExpanded = expandedProcessGroups.has(processGroupId);
                if (processCount > 0) {
                  const processRefIdx = visibleProcessIndices
                    .map((processIdx) => visibleRefIndexByMessage.get(processIdx))
                    .find((value): value is number => typeof value === "number")
                    ?? (finalAnswerMessage ? undefined : visibleRefIndexByMessage.get(finalAssistantIdx));
                  const processGroup = (
                    <ProcessDetailsGroup
                      messageCount={processCount}
                      toolCallCount={countToolCalls(messages, visibleProcessIndices) + countToolCallBlocks(finalSplit.processBlocks)}
                      expanded={processExpanded}
                      onToggle={() => toggleProcessGroup(processGroupId)}
                    >
                      {visibleProcessIndices.map((processIdx) => renderMessage(processIdx, { processGroupId, keyPrefix: "process" }))}
                      {finalProcessMessage && renderMessage(finalAssistantIdx, { processGroupId, keyPrefix: "process-final", messageOverride: finalProcessMessage, showTimestamp: false })}
                    </ProcessDetailsGroup>
                  );
                  rendered.push(
                    <div
                      key={`process-group-${userIdx}-${finalAssistantIdx}`}
                      ref={processRefIdx === undefined ? undefined : (el) => { messageRefs.current[processRefIdx] = el; }}
                    >
                      {processGroup}
                    </div>,
                  );
                }

                if (finalAnswerMessage) {
                  let turnDurationOverride: { exact?: number; estimate?: number } | undefined;
                  if (processCount > 0 && !processExpanded) {
                    const sid = session?.id ?? sessionIdRef.current;
                    const exact = sid ? sumPreciseTurnDurations(messages, userIdx, finalAssistantIdx,
                      (assistant) => readTiming(`turn:${sid}:${assistantTimingId(assistant)}`)) : undefined;
                    turnDurationOverride = { exact, estimate: exact === undefined
                      ? estimateGroupedTurnDuration(messages, entryTimestamps, userIdx, finalAssistantIdx) : undefined };
                  }
                  const allowFork = hasFinalAssistantAnswer(finalAssistant)
                    && !["toolUse", "error", "aborted"].includes(finalAssistant.stopReason ?? "")
                    && countToolCallBlocks(finalAssistant.content) === 0;
                  rendered.push(renderMessage(finalAssistantIdx, { messageOverride: finalAnswerMessage, turnDurationOverride, allowFork }));
                }
                for (let renderIdx = finalAssistantIdx + 1; renderIdx < endIdx; renderIdx++) {
                  rendered.push(renderMessage(renderIdx));
                }
                idx = endIdx;
              }
              historyRowCount = rendered.length;
              if (messageSearch && streamState.isStreaming && streamState.streamingMessage?.role === "assistant") {
                searchRows.push({ key: streamKey, rowIndex: historyRowCount, message: streamState.streamingMessage });
              }
              // Keep the selected history node mounted as the live tail grows.
              const { startIndex, hasMore } = getVisibleRenderWindow(rendered.length, visibleCount, pinnedVisibleStart);
              rememberVisibleStart(startIndex);
              return (
                <>
                  {hasMore && (
                    <div ref={sentinelRef} className="py-3 text-center text-xs text-text-muted">
                      Scroll up to load earlier messages ({startIndex} hidden)
                    </div>
                  )}
                  {rendered.slice(startIndex)}
                </>
              );
            })()}
            {streamState.isStreaming && streamState.streamingMessage && (
              <div key={streamKey} data-chat-message={streamKey} className={searchHitKey === streamKey ? searchStyles.target : undefined}
                ref={(el) => { messageRefs.current[visibleMessages.length] = el; }}>
                <MessageView message={streamState.streamingMessage as AgentMessage} isStreaming subagentChildren={subagentChildren} modelNames={modelNames} modelProviders={modelProviders} cwd={messageCwd} onOpenFile={onOpenFile} showTps={showTps} showCost={showCost} hour12={hour12} sessionId={currentSessionId} timingRevision={timings.revision} liveThinking={timings.liveThinking} runningThinking={timings.runningThinking} liveTools={timings.liveTools} runningTools={timings.runningTools} />
              </div>
            )}

            {agentRunning && !streamState.streamingMessage && (
              <div className="py-2 text-[13px] text-text-muted">
                <span className="animate-[pulse_1.5s_infinite]">{phaseLabel(agentPhase)}</span>
              </div>
            )}

            <div ref={messagesEndRef} />
            </div>
          </div>
          </SessionLinkScope>
        </div>
          {isMobile ? null : (
            <ChatMinimap
              messages={messages}
              streamingMessage={streamState.streamingMessage}
              scrollContainer={scrollContainerRef}
              visibleCount={visibleCount}
              onLoadEarlier={loadEarlier}
              onScrollIntent={markUserScrollIntent}
              onJumpToMessage={jumpToMessage}
              messageRefs={messageRefs}
            />
          )}
        </div>
      </div>
      )}

      <ChatMessageSearch control={messageSearch} rows={searchRows} hour12={hour12}
        onJump={({ key, processGroupId, rowIndex }, phrase) => {
          if (processGroupId && !expandedProcessGroups.has(processGroupId)) {
            setExpandedProcessGroups((previous) => new Set(previous).add(processGroupId));
          }
          revealSearchHit(key, phrase, historyRowCount - rowIndex);
        }}
      />
      {isEmptyNew && !showWelcome && <div className="min-h-0 flex-1" />}
      {/* Keep the composer mounted through welcome and interaction layout changes. */}
      <div className={showWelcome
        ? "chat-empty-layout relative flex flex-1 flex-col items-center justify-center overflow-y-auto px-4 py-8"
        : "relative shrink-0"}>
        <div className={showWelcome ? "chat-empty-content w-full max-w-[820px]" : undefined}>
          {showWelcome && (
            <>
              <div className="chat-empty-heading">
                <p>Hello, Developer</p>
                <div className="chat-empty-title">
                  <img className="chat-empty-brand-icon" src="/pi-agent-mark.svg" width={52} height={52} alt="" />
                  <h1>Pivot UI </h1>
                </div>
                <div className="chat-version-list">
                  <span>web v{process.env.NEXT_PUBLIC_APP_VERSION ?? "0.0.0"}</span>
                  <span>pi v{process.env.NEXT_PUBLIC_PI_VERSION ?? "0.0.0"}</span>
                </div>
              </div>
              <NoticeShelf notices={nonErrorNotices} align="right" />
            </>
          )}
        <div
          hidden={!!extensionInteraction}
          style={{
            padding: `0 ${CHAT_COLUMN_PADDING}px`,
            paddingRight: isMobile ? CHAT_COLUMN_PADDING : CHAT_INPUT_RIGHT_PADDING,
          }}
        >
          <div style={{ maxWidth: 820, margin: "0 auto" }}>
            <ExtensionWidgets widgets={belowEditorWidgets} />
          </div>
        </div>
        {chatInputElement}
        </div>
      </div>
      {extensionInteraction && <SessionInteractionDock
        requestId={extensionInteraction.request.id}
        title={extensionDialog?.title ?? t("interaction.panel")}
        pending={extensionInteractions.length}
        running={agentRunning || inputSending}
        compacting={isCompacting}
        onStop={isCompacting ? handleAbortCompaction : handleAbort}
        error={latestErrorNotice?.message}
        onDismissError={() => { if (latestErrorNotice) dismissNotice(latestErrorNotice.id); }}
        retry={retryInfo?.errorMessage}
        queued={queuedMessages.steering.length + queuedMessages.followUp.length}
      >
        {extensionDialog && <ExtensionDialog embedded
          request={extensionDialog} value={extensionInteraction.value}
          onValueChange={(value) => setExtensionInteractionValue(extensionDialog.id, value)}
          submitting={extensionInteraction.submitting} failed={extensionInteraction.failed}
          onRespond={respondToExtensionUi}
        />}
        {extensionCustomUi && <ExtensionCustomPanel embedded
          request={extensionCustomUi} failed={extensionInteraction.failed} onInput={sendExtensionCustomInput}
        />}
      </SessionInteractionDock>}
    </div>
    </SessionDialogScope>
  );
}

function ExtensionWidgets({ widgets }: { widgets: Array<{ key: string; lines: string[] }> }) {
  if (widgets.length === 0) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 10 }}>
      {widgets.map((widget) => (
        <div
          key={widget.key}
          style={{
            border: "1px solid var(--border)",
            borderRadius: 7,
            background: "var(--bg-panel)",
            overflow: "hidden",
          }}
        >
          <div style={{ padding: "5px 9px", borderBottom: "1px solid var(--border)", color: "var(--text-dim)", fontSize: 11, fontFamily: "var(--font-mono)" }}>
            {widget.key}
          </div>
          <pre style={{ margin: 0, padding: "8px 9px", color: "var(--text-muted)", fontSize: 12, lineHeight: 1.5, whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: "var(--font-mono)" }}>
            {widget.lines.join("\n")}
          </pre>
        </div>
      ))}
    </div>
  );
}

function noticeColor(type: NoticeItem["type"]): string {
  return type === "error"
    ? "#ef4444"
    : type === "warning"
      ? "#d97706"
      : type === "success"
        ? "#10b981"
        : "var(--accent)";
}

function NoticeShelfItem({ notice, isLast, floating, onShowDetails }: { notice: NoticeItem; isLast: boolean; floating: boolean; onShowDetails: (notice: NoticeItem) => void }) {
  const { t } = useI18n();

  return (
    <div
      className="notice-shelf-item"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        minHeight: 60,
        height: 60,
        maxHeight: 60,
        marginBottom: isLast ? 0 : 6,
        overflow: "hidden",
        borderRadius: 14,
        border: "1px solid color-mix(in srgb, var(--border) 70%, transparent)",
        background: "var(--bg)",
        color: "var(--text-muted)",
        width: "fit-content",
        maxWidth: "min(100%, 620px)",
        boxShadow: floating
          ? "0 1px 2px rgba(15,23,42,0.05), 0 10px 28px -14px rgba(15,23,42,0.24)"
          : "0 1px 2px rgba(15,23,42,0.04), 0 8px 24px -12px rgba(15,23,42,0.10)",
        fontSize: 18,
        lineHeight: 1.45,
        transformOrigin: "top center",
        animation: notice.exiting
          ? "notice-shelf-out 0.18s ease-in forwards"
          : "notice-shelf-in 0.18s ease-out both",
        padding: "0 12px",
        // The floating shelf disables pointer events so it does not block the
        // chat; the notice itself opts back in to make the details button usable.
        pointerEvents: "auto",
      }}
    >
      <span
        style={{
          width: 7,
          height: 7,
          borderRadius: "50%",
          background: noticeColor(notice.type),
          flexShrink: 0,
        }}
      />
      <span style={{ padding: "14px 0", minWidth: 0, maxWidth: "100%", flex: "1 1 auto", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {notice.message}
      </span>
      <button
        type="button"
        className="notice-details-button"
        aria-label={t("chat.noticeDetails")}
        title={t("chat.noticeDetails")}
        onClick={() => onShowDetails(notice)}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 3,
          flexShrink: 0,
          padding: "4px 2px",
          border: "none",
          borderRadius: 4,
          background: "transparent",
          color: "var(--text-dim)",
          cursor: "pointer",
          fontSize: 11,
          lineHeight: 1.2,
          whiteSpace: "nowrap",
        }}
      >
        <FileText size={12} strokeWidth={1.8} aria-hidden="true" />
        <span>{t("chat.noticeDetails")}</span>
      </button>
    </div>
  );
}

function NoticeDetailsDialog({ notice, onClose }: { notice: NoticeItem; onClose: () => void }) {
  const { t } = useI18n();
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeButtonRef.current?.focus();
  }, []);

  if (typeof document === "undefined") return null;

  return (
      <SessionDialog
        role="dialog"
        aria-labelledby="notice-details-title"
        onKeyDown={(event) => {
          if (event.key === "Escape") { event.stopPropagation(); onClose(); }
        }}
        onClick={(event) => event.stopPropagation()}
        style={{
          width: "min(720px, calc(100vw - 32px))",
          maxHeight: "calc(100dvh - 32px)",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          border: "1px solid var(--border)",
          borderRadius: 10,
          background: "var(--bg)",
          boxShadow: "0 20px 60px rgba(0,0,0,0.28)",
        }}
      >
        <div data-dialog-drag-handle style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 14px", borderBottom: "1px solid var(--border)" }}>
          <span style={{ width: 8, height: 8, borderRadius: "50%", background: noticeColor(notice.type), flexShrink: 0 }} />
          <div id="notice-details-title" style={{ flex: 1, minWidth: 0, color: "var(--text)", fontSize: 14, fontWeight: 650 }}>
            {t("chat.noticeDetailsTitle")}
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            aria-label={t("general.close")}
            title={t("general.close")}
            onClick={onClose}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              width: 28,
              height: 28,
              padding: 0,
              border: "none",
              borderRadius: 5,
              background: "transparent",
              color: "var(--text-muted)",
              cursor: "pointer",
            }}
          >
            <X size={16} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>
        <div
          style={{
            flex: "1 1 auto",
            minHeight: 0,
            padding: "16px 18px",
            overflowY: "auto",
            color: "var(--text)",
            fontSize: 14,
            lineHeight: 1.6,
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
            wordBreak: "break-word",
          }}
        >
          {notice.message}
        </div>
      </SessionDialog>
  );
}

function NoticeShelf({ notices, floating = false, align = "left" }: { notices: NoticeItem[]; floating?: boolean; align?: "left" | "right" }) {
  const [detailNotice, setDetailNotice] = useState<NoticeItem | null>(null);
  const showDetails = useCallback((notice: NoticeItem) => setDetailNotice(notice), []);
  const closeDetails = useCallback(() => setDetailNotice(null), []);

  if (notices.length === 0 && !detailNotice) return null;
  return (
    <>
      {notices.length > 0 && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: align === "right" ? "flex-end" : "stretch",
            marginBottom: floating ? 0 : 10,
          }}
        >
          {notices.map((notice, index) => (
            <NoticeShelfItem
              key={notice.id}
              notice={notice}
              isLast={index === notices.length - 1}
              floating={floating}
              onShowDetails={showDetails}
            />
          ))}
        </div>
      )}
      {detailNotice && <NoticeDetailsDialog notice={detailNotice} onClose={closeDetails} />}
    </>
  );
}

type ExtensionDialogRequest = Extract<ExtensionUiRequest, { method: "select" | "confirm" | "input" | "editor" }>;

export function ExtensionDialog({
  request, onRespond, value: controlledValue, onValueChange, submitting = false, failed = false, embedded = false,
}: {
  request: ExtensionDialogRequest;
  embedded?: boolean;
  value?: string;
  onValueChange?: (value: string) => void;
  submitting?: boolean;
  failed?: boolean;
  onRespond: (request: ExtensionDialogRequest, response: { value: string } | { confirmed: boolean } | { cancelled: true }) => void;
}) {
  const { t } = useI18n();
  const [localValue, setLocalValue] = useState(request.method === "editor" ? request.prefill ?? "" : "");
  const Surface = embedded ? "div" : SessionDialog;
  const value = controlledValue ?? localValue;
  const setValue = onValueChange ?? setLocalValue;
  const compositionEndedAt = useRef(0);
  useEffect(() => {
    setLocalValue(request.method === "editor" ? request.prefill ?? "" : "");
  }, [request.id, request.method, request.method === "editor" ? request.prefill : undefined]);

  const submitValue = () => {
    if (submitting) return;
    if (request.method === "confirm") {
      onRespond(request, { confirmed: true });
    } else {
      onRespond(request, { value });
    }
  };

  return (
      <Surface key={request.id} className={embedded ? "session-question" : undefined}
        aria-label={request.title} aria-busy={submitting}
        onCompositionEndCapture={() => { compositionEndedAt.current = Date.now(); }}
        onKeyDownCapture={(event) => {
          if (event.key === "Enter" && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
              Date.now() - compositionEndedAt.current < 100)) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || submitting) return;
          if (event.key === "Escape") {
            event.stopPropagation();
            onRespond(request, { cancelled: true });
          }
        }}>
        {embedded ? <div className="session-question-heading" data-interaction-scroll><h2>{request.title}</h2>
          {submitting && <span role="status">{t("interaction.submitting")}</span>}
        </div> : <InteractionHeader title={request.title} subtitle={submitting ? t("interaction.submitting") : t("interaction.request")} />}
        {failed && <div role="alert" style={{ padding: 12, color: "var(--text-muted)" }}>{t("interaction.submitFailed")}</div>}

        <div data-interaction-scroll className={request.method === "select" ? "session-question-choices" : undefined} style={{ padding: 14, minHeight: 0, overflowY: "auto" }}>
          {request.method === "confirm" && (
            <div style={{ color: "var(--text-muted)", fontSize: 13, lineHeight: 1.6, whiteSpace: "pre-wrap" }}>{request.message}</div>
          )}
          {request.method === "select" && (
            <div style={{ display: "grid", gap: 8 }}>
              {request.options.map((option) => (
                <InteractionChoice key={option} disabled={submitting} onClick={() => onRespond(request, { value: option })}>
                  {option}
                </InteractionChoice>
              ))}
            </div>
          )}
          {request.method === "input" && (
            <input
              data-interaction-focus
              autoFocus={!embedded}
              readOnly={submitting}
              value={value}
              placeholder={request.placeholder}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (!e.nativeEvent.isComposing && e.key === "Enter") { e.preventDefault(); submitValue(); }
              }}
              style={{
                width: "100%",
                padding: "9px 10px",
                borderRadius: 7,
                border: "1px solid var(--border)",
                background: "var(--bg-panel)",
                color: "var(--text)",
                outline: "none",
                fontSize: 13,
              }}
            />
          )}
          {request.method === "editor" && (
            <textarea
              data-interaction-focus
              autoFocus={!embedded}
              readOnly={submitting}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (!e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); submitValue(); }
              }}
              style={{
                width: "100%",
                minHeight: 220,
                padding: 10,
                borderRadius: 7,
                border: "1px solid var(--border)",
                background: "var(--bg-panel)",
                color: "var(--text)",
                outline: "none",
                resize: "vertical",
                fontSize: 13,
                lineHeight: 1.55,
                fontFamily: "var(--font-mono)",
              }}
            />
          )}
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, padding: "10px 14px", borderTop: "1px solid var(--border)", background: "var(--bg-panel)" }}>
          <button
            data-interaction-focus
            disabled={submitting}
            onClick={() => onRespond(request, { cancelled: true })}
            style={{
              padding: "6px 10px",
              borderRadius: 6,
              border: "1px solid var(--border)",
              background: "var(--bg)",
              color: "var(--text-muted)",
              cursor: "pointer",
            }}
          >
            {t("interaction.cancel")}
          </button>
          {request.method === "confirm" ? (
            <button
              disabled={submitting}
              onClick={submitValue}
              style={{
                padding: "6px 10px",
                borderRadius: 6,
                border: "1px solid var(--accent)",
                background: "var(--accent)",
                color: "#fff",
                cursor: "pointer",
              }}
            >
              {t("interaction.confirm")}
            </button>
          ) : request.method !== "select" ? (
            <button
              disabled={submitting}
              onClick={submitValue}
              style={{
                padding: "6px 10px",
                borderRadius: 6,
                border: "1px solid var(--accent)",
                background: "var(--accent)",
                color: "#fff",
                cursor: "pointer",
              }}
            >
              {t("interaction.submit")}
            </button>
          ) : null}
        </div>
      </Surface>
  );
}

type ExtensionCustomRequest = Extract<ExtensionUiRequest, { method: "custom" }>;

function toTerminalKeyData(e: KeyboardEvent): string | null {
  if (e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1) {
    const ch = e.key.toLowerCase();
    if (ch >= "a" && ch <= "z") {
      return String.fromCharCode(ch.charCodeAt(0) - 96);
    }
  }

  switch (e.key) {
    case "ArrowUp":
      return "\x1b[A";
    case "ArrowDown":
      return "\x1b[B";
    case "ArrowRight":
      return "\x1b[C";
    case "ArrowLeft":
      return "\x1b[D";
    case "Enter":
      return "\r";
    case "Escape":
      return "\x1b";
    case "Backspace":
      return "\x7f";
    case "Tab":
      return "\t";
    case " ":
      return " ";
    default:
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1) return e.key;
      return null;
  }
}

function renderAnsiLine(line: string, keyPrefix: string): ReactNode[] {
  return parseAnsiLine(line).map((segment, index) => (
    Object.keys(segment.style).length > 0
      ? <span key={`${keyPrefix}-${index}`} style={segment.style}>{segment.text}</span>
      : segment.text
  ));
}

function ExtensionCustomPanel({
  request, onInput, embedded = false, failed = false,
}: {
  request: ExtensionCustomRequest;
  embedded?: boolean;
  failed?: boolean;
  onInput: (request: ExtensionCustomRequest, data: string) => void;
}) {
  const { t } = useI18n();
  const panelRef = useRef<HTMLDivElement>(null);
  const displayLines = normalizeCustomPanelLines(request.lines);
  const Surface = embedded ? "div" : SessionDialog;

  useEffect(() => {
    if (!embedded) panelRef.current?.focus();
  }, [request.id, embedded]);

  return (
      <Surface
        key={request.id}
        ref={panelRef}
        data-interaction-focus
        className={embedded ? "session-custom-question" : "extension-custom-surface"}
        tabIndex={0}
        role={embedded ? undefined : "dialog"}
        aria-label={t("interaction.panel")}
        onKeyDown={(e) => {
          if ((e.target as Element).closest("button") || e.nativeEvent.isComposing) return;
          const data = toTerminalKeyData(e);
          if (!data) return;
          e.preventDefault();
          e.stopPropagation();
          onInput(request, data);
        }}
        style={{
          width: embedded ? "100%" : "min(920px, 100%)",
          maxHeight: embedded ? undefined : "min(760px, calc(100vh - 40px))",
          border: embedded ? "none" : "1px solid var(--border)",
          borderRadius: embedded ? 0 : 8,
          background: "var(--bg)",
          boxShadow: embedded ? "none" : "0 20px 60px rgba(0,0,0,0.28)",
          overflow: "hidden",
          outline: "none",
        }}
      >
        <div data-dialog-drag-handle={!embedded || undefined} style={{ display: "flex", flexShrink: 0, alignItems: "center", justifyContent: "space-between", gap: 12, padding: "10px 12px", borderBottom: "1px solid var(--border)" }}>
          <div style={{ color: "var(--text)", fontSize: 13, fontWeight: 650 }}>{t("interaction.panel")}</div>
          <button
            onClick={() => onInput(request, "\x03")}
            style={{
              padding: "5px 9px",
              borderRadius: 6,
              border: "1px solid var(--border)",
              background: "var(--bg-panel)",
              color: "var(--text-muted)",
              cursor: "pointer",
              fontSize: 12,
            }}
          >
            {t("general.close")}
          </button>
        </div>
        {failed && <div role="alert" className="session-interaction-status">{t("interaction.customInputFailed")}</div>}
        <pre
          data-interaction-scroll
          style={{
            margin: 0,
            padding: 14,
            maxHeight: embedded ? undefined : "calc(min(760px, 100vh - 40px) - 48px)",
            overflow: "auto",
            background: "var(--bg-panel)",
            color: "var(--text)",
            fontFamily: "var(--font-mono)",
            fontSize: 13,
            lineHeight: 1.45,
            whiteSpace: "pre",
          }}
        >
          {(displayLines.length ? displayLines : [""]).map((line, index, allLines) => (
            <Fragment key={index}>
              {renderAnsiLine(line, `line-${index}`)}
              {index < allLines.length - 1 ? "\n" : null}
            </Fragment>
          ))}
        </pre>
      </Surface>
  );
}
