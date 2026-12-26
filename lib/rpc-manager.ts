import { createAgentSessionFromServices, getAgentDir, initTheme, SessionManager, Theme } from "@earendil-works/pi-coding-agent";
import { PlainTextTheme } from "./plain-text-theme";
import { normalizeTerminalLine } from "./ansi";
import { KeybindingsManager as TuiKeybindingsManager, TUI_KEYBINDINGS } from "@earendil-works/pi-tui";
import { bindModelHttpTransport } from "./model-http-transport";
import { httpSettingsRevision } from "./model-http-settings";
import { subscribeIdlePolicy } from "./preferences";
import { resolveChildCommand, composerCommands } from "./subagents/commands";
import { childIdentity } from "./subagents/identity";
import { roleSnapshot, childProfile, childServices, type ChildServices } from "./subagents/profile";
import { parentTools, inbox } from "./subagents/tools";
import { activeChildIds, busyChild, priorChildReceipt, queuedChild, submitChild, stopChild } from "./subagents/runs";
import { randomUUID } from "crypto";
import { MissingWorkingDirectoryError } from "./missing-working-directory";
import { sessionDirectoryMissing } from "./session-working-directory";
import { existsSync } from "node:fs";
import { invalidateModelsCache } from "./models-cache";
import { cacheSessionPath, invalidateSessionListCache } from "./session-reader";
import { requestSessionSearchSync } from "./session-search";
import { branchModelSelection } from "./session-models";
import { knownModelLimit, VIRTUAL_CHAT_API } from "./response-model";
import { sessionStatistics } from "./session-statistics";
import type { SlashCommandInfo } from "@earendil-works/pi-coding-agent";
import type { AgentSessionLike, ExtensionUiContextLike, ToolInfo } from "./pi-types";
import type { ExtensionUiInteraction, ExtensionUiSnapshot, ExtensionUiRequest, ExtensionUiResponse, ExtensionWidgetItem } from "./types";
import { EXTENSION_STATUSLINE_WIDGET_KEY } from "./extension-statusline";
import type { ToolPreset } from "./tool-presets";
import { activateAllSessionTools } from "./active-tools";
import { readWorkspaceTools, subscribeWorkspaceTools } from "./workspace-tools";
import { appliedToolRulesRevision, toolRulesFailed } from "./tool-application";
import { codemodeValues, readOrchestration } from "./tool-orchestration";
import type { OrchestrationSnapshot, ToolApplicationState } from "./tool-settings-types";
import { workspaceKey } from "./workspace-pack-files";
import { resourceRevision, subscribeResourceChanges } from "./session-resource-events";
import { persistEmptySession } from "./session-persistence";
import { readWorkspaceState } from "./workspace-packs";
import { subscribeWorkspacePacks } from "./workspace-pack-events";
import { reconcileWorkspacePackMcp } from "./workspace-pack-mcp-sync";
import { createPivotAgentSessionServices, enableLegacyAzure, LEGACY_AZURE_PROVIDER } from "./model-runtime";
import { nativeProjectTrusted, publishMcpLoad } from "./native-mcp-runtime";
import { dirname, join } from "node:path";
import { resolveEnabledModels } from "./model-scope";
import { ensureModelMigration } from "./model-config-store";
import { isThinkingLevelOption } from "./thinking-levels";
import { readUnreadSnapshot, setUnreadSession, type UnreadStatus } from "./session-unread";

// ============================================================================
// Types
// ============================================================================

export interface AgentEvent {
  type: string;
  [key: string]: unknown;
}

export class AgentBusyError extends Error {
  constructor() {
    super("Agent is already running");
    this.name = "AgentBusyError";
  }
}

type EventListener = (event: AgentEvent) => void;
type InputReceipt = import("./pi-types").InputReceipt;

type PendingUiResponse = {
  resolve: (response: ExtensionUiResponse) => void;
  cancel: () => void;
};

type CustomUiComponent = {
  render: (width: number) => readonly string[];
  handleInput?: (data: string) => void;
  dispose?: () => void;
  invalidate?: () => void;
};

type ActiveCustomUi = {
  component: CustomUiComponent;
  width: number;
  resolve: (value: unknown) => void;
  settled: boolean;
};

type ExtensionUiRequestBody = Record<string, unknown> & {
  method: ExtensionUiRequest["method"];
  timeout?: number;
  expiresAt?: number;
};

type ExtensionCommandContextActionsLike = {
  waitForIdle: () => Promise<void>;
  newSession: () => Promise<{ cancelled: boolean }>;
  fork: () => Promise<{ cancelled: boolean }>;
  navigateTree: (targetId: string, options?: { summarize?: boolean }) => Promise<{ cancelled: boolean }>;
  switchSession: () => Promise<{ cancelled: boolean }>;
  reload: () => Promise<void>;
};


type QueueStorageLike = {
  messages: unknown[];
};

type AgentSessionQueueInternals = AgentSessionLike & {
  _steeringMessages: string[];
  _followUpMessages: string[];
  _emitQueueUpdate: () => void;
  agent: AgentSessionLike["agent"] & {
    steeringQueue: QueueStorageLike;
    followUpQueue: QueueStorageLike;
  };
};

function queueMessageText(message: unknown): string {
  if (!message || typeof message !== "object") return "";
  const content = (message as { content?: unknown }).content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => (
      block && typeof block === "object"
        && (block as { type?: unknown }).type === "text"
        && typeof (block as { text?: unknown }).text === "string"
        ? (block as { text: string }).text
        : ""
    ))
    .filter(Boolean)
    .join("\n");
}

function findTrackedQueueMessageIndex(messages: unknown[], tracked: readonly string[], targetIndex: number): number {
  const targetText = tracked[targetIndex];
  if (targetText === undefined) return -1;
  let trackedIndex = 0;
  for (let messageIndex = 0; messageIndex < messages.length && trackedIndex < tracked.length; messageIndex += 1) {
    if (queueMessageText(messages[messageIndex]) !== tracked[trackedIndex]) continue;
    if (trackedIndex === targetIndex) return messageIndex;
    trackedIndex += 1;
  }
  return -1;
}

const MODEL_START_TIMEOUT_MS = 300_000;
const MODEL_ABORT_GRACE_MS = 10_000;

// Pivot UI provides a browser-backed implementation of the extension UI
// protocol (including dialogs and custom components). Expose it as the
// interactive mode so extensions that gate commands on ctx.mode === "tui"
// can use the UI instead of incorrectly treating the browser as headless.
const EXTENSION_MODE = "tui" as const;

// Each wrapper owns a complete, stable bridge independent of browser theme.
const CUSTOM_UI_KEYBINDINGS = new TuiKeybindingsManager(TUI_KEYBINDINGS);
const EXTENSION_STATUSLINE_RENDER_WIDTH = 120;

type ExtensionWidgetComponent = {
  render: (width: number) => unknown;
};

function renderStatuslineWidget(content: unknown, theme: Theme): string[] | null {
  if (typeof content !== "function") return null;

  try {
    const component = (content as (tui: unknown, theme: Theme) => unknown)({}, theme);
    if (!component || typeof component !== "object" || typeof (component as ExtensionWidgetComponent).render !== "function") {
      return null;
    }
    const lines = (component as ExtensionWidgetComponent).render(EXTENSION_STATUSLINE_RENDER_WIDTH);
    if (!Array.isArray(lines) || !lines.every((line) => typeof line === "string")) return null;
    return (lines as string[]).map(normalizeTerminalLine);
  } catch (error) {
    console.error("[pivot-ui] failed to render extension statusline:", error instanceof Error ? error.message : error);
    return null;
  }
}

// ============================================================================
// AgentSessionWrapper
// Wraps AgentSession with the same interface the rest of the app expects
// ============================================================================

export class AgentSessionWrapper {
  private listeners: EventListener[] = [];
  private pendingUiResponses = new Map<string, PendingUiResponse>();
  private pendingUiRequests = new Map<string, AgentEvent>();
  private unreadWaiting = false;

  private recordUnread(status: UnreadStatus | null, only?: UnreadStatus): void {
    try { setUnreadSession(this.sessionId, status, only); }
    catch (error) { console.error("[pivot-ui] failed to save unread state:", error); }
  }
  private uiRuntimeId = randomUUID();
  private uiRevision = 0;
  private uiOrder = new Map<string, number>();
  private nextUiOrder = 0;
  private pendingCustomFinishes = new Map<string, () => void>();
  private activeCustomUis = new Map<string, ActiveCustomUi>();
  private extensionStatuses = new Map<string, string>();
  private extensionWidgets = new Map<string, ExtensionWidgetItem>();
  private hasExtensionTitle = false;
  private extensionTitle = "";
  private promptRunning = false;
  private autoThinkingSelection: { provider: string; modelId: string; effectiveLevel: string } | null = null;
  private pendingInputRejections = new Set<(error: Error) => void>();
  private settledInputCompletions = new Set<() => void>();
  private extensionsBound = false;
  private extensionBindingPromise: Promise<void> | null = null;
  private extensionBindingError: unknown = null;
  private unsubscribe: (() => void) | null = null;
  private idleTimeoutMs = 0;
  private lastActivity = Date.now();
  private unsubscribeIdlePolicy?: () => void;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private modelStartTimer: ReturnType<typeof setTimeout> | null = null;
  private onDestroyCallback: (() => void) | null = null;
  private _alive = true;
  private readonly closed = Promise.withResolvers<void>();
  /** Settles after extension teardown and pending credential writes, not just registry removal. */
  readonly whenClosed = this.closed.promise;
  private sessionPersisted: boolean;

  private workspacePackRevision: number;
  private workspacePackReload: Promise<void> | null = null;
  private resourceReloadPromise: Promise<void> | null = null;
  private unsubscribeWorkspacePacks: (() => void) | null = null;
  private unsubscribeWorkspaceTools: (() => void) | null = null;
  private unsubscribeResourceChanges: (() => void) | null = null;
  private workspaceResourceRevision: string;
  private resourceReloadFailed = false;

  private readonly plainTextTheme = new PlainTextTheme();

  constructor(public readonly inner: AgentSessionLike, initialPackRevision = 0, private startupWarning?: string,
    private appliedHttpRevision = httpSettingsRevision(), private releaseHttpTransport?: () => void, readonly child?: ChildServices) {
    this.sessionPersisted = Boolean(inner.sessionFile && existsSync(inner.sessionFile));
    this.workspacePackRevision = initialPackRevision;
    this.workspaceResourceRevision = resourceRevision(inner.sessionManager.getCwd());
  }

  private retireChildAtIdle=false;
  retireChildProfile(){
    if(!this.child)return;
    if(this.isRunning()||this.hasPendingInteraction())this.retireChildAtIdle=true;
    else this.destroy();
  }
  private partialMessage?: AgentEvent;
  get streamingMessage(): unknown {
    return this.partialMessage?.message;
  }
  private childToolEvents = new Map<string,AgentEvent>();
  hasPendingInteraction() {return this.pendingUiRequests.size>0 || this.activeCustomUis.size>0;}
  notifyChildQueue() {this.emit({type:"queue_update",steering:[],followUp:queuedChild(this.sessionId)});}
  abortChildInput() {this.cancelExtensionUi();void this.inner.abort().catch(()=>{});}
  async prepareChildRun() {
    if(!this.child)throw Error("Child profile unavailable");
    await this.ensureExtensionsBound();
    activateAllSessionTools(this.inner);
    await this.child.prepare(this.inner,roleSnapshot(this.inner.sessionManager));
    this.resetIdleTimer();notifyRunningChange();
  }
  async finishChildReload() {
    await this.waitForExtensionsBound();
    if (this.child?.guards.failure) throw new Error(this.child.guards.failure);
    if (!this.isAlive()) throw new Error("Child session closed during reload");
    return { success: true };
  }
  childSettled(error?:string) {
    this.notifyChildQueue();
    if(error)this.emit({type:"prompt_error",errorMessage:error});
    this.emit({type:"prompt_done"});this.resetIdleTimer();notifyRunningChange();
    if(this.retireChildAtIdle)this.destroy();
  }
  private workspaceCwd(): string | undefined { return this.inner.sessionManager?.getCwd?.(); }

  private refreshWorkspacePacksInBackground(): void {
    if (!this._alive || this.isRunning()) return;
    // Keep persisted changes pending on failure; background notifications must not throw.
    void this.refreshWorkspaceTools().catch((error) => {
      this.emit({ type: "workspace_packs_reload_error", errorMessage: String(error) });
    });
  }

  getExtensionApplicationState() {
    const cwd = this.workspaceCwd();
    const pending = cwd !== undefined && (resourceRevision(cwd) !== this.workspaceResourceRevision
      || readWorkspaceState({ cwd }).revision !== this.workspacePackRevision);
    const state = this.resourceReloadFailed || this.extensionBindingError ? "failed" as const
      : this.resourceReloadPromise || !this.extensionsBound ? "applying" as const
      : pending ? "pending" as const : "applied" as const;
    return { sessionId: this.sessionId, running: this.isRunning(), state };
  }

  getToolApplicationState(desired: OrchestrationSnapshot): ToolApplicationState {
    const cwd = this.workspaceCwd();
    const current = codemodeValues(this.inner.settingsManager.getSettings());
    const rules = cwd ? readWorkspaceTools(cwd, this.inner.settingsManager.isProjectTrusted()).revision : undefined;
    const pending = appliedToolRulesRevision(this.inner) !== rules ||
      current.mode !== desired.mode || current.inlineBudget !== desired.inlineBudget ||
      this.inner.settingsManager.isProjectTrusted() !== desired.trusted ||
      (cwd !== undefined && resourceRevision(cwd) !== this.workspaceResourceRevision);
    const state = this.resourceReloadFailed || this.extensionBindingError || toolRulesFailed(this.inner) ? "failed"
      : this.resourceReloadPromise || !this.extensionsBound ? "applying" : pending ? "pending" : "applied";
    return { sessionId: this.sessionId, running: this.isRunning(), codemode: current, state };
  }

  async refreshWorkspaceTools(): Promise<void> {
    if (!this._alive || this.isRunning()) return;
    try {
      if (this.resourceReloadPromise) await this.resourceReloadPromise;
      await this.ensureWorkspacePacksReloaded();
      if (!this._alive || this.isRunning()) return;
      const cwd = this.workspaceCwd();
      if (this.child) {
        // Rebuild a child's validated entrypoints rather than reloading the parent's resource set.
        if (cwd && resourceRevision(cwd) !== this.workspaceResourceRevision) this.retireChildProfile();
        else activateAllSessionTools(this.inner);
        return;
      }
      if (cwd) {
        const desired = readOrchestration(cwd);
        const current = codemodeValues(this.inner.settingsManager.getSettings());
        if (this.resourceReloadFailed || this.extensionBindingError || desired.mode !== current.mode ||
            desired.inlineBudget !== current.inlineBudget || desired.trusted !== this.inner.settingsManager.isProjectTrusted()) {
          await this.reloadResources();
        }
      }
      if (!this._alive || this.isRunning()) return;
      activateAllSessionTools(this.inner);
      this.resourceReloadFailed = false;
    } catch (error) { this.resourceReloadFailed = true; throw error; }
  }

  async ensureWorkspacePacksReloaded(): Promise<void> {
    if(this.child)return;
    if (this.workspacePackReload) return this.workspacePackReload;
    const cwd = this.workspaceCwd();
    if (!cwd || !this._alive || this.isRunning()) return;
    // Set the shared promise before reconciliation can emit notifications back to this wrapper.
    const task = Promise.resolve().then(async () => {
      try { await reconcileWorkspacePackMcp(cwd); }
      catch (error) { this.emit({ type: "workspace_packs_reload_error", errorMessage: String(error) }); }
      while (this._alive && !this.isRunning()) {
        const revision = readWorkspaceState({ cwd }).revision;
        if (revision === this.workspacePackRevision && resourceRevision(cwd) === this.workspaceResourceRevision) return;
        await this.reloadResources();
        this.emit({ type: "workspace_packs_reloaded", revision: this.workspacePackRevision });
      }
    });
    this.workspacePackReload = task;
    try { await task; } finally { this.workspacePackReload = null; }
  }

  private async reloadResources(fromExtensionCommand = false): Promise<void> {
    if(this.child)throw Error("Child resources are fixed for the lifetime of its wrapper");
    if (this.resourceReloadPromise) return this.resourceReloadPromise;
    const task = (async () => {
      // An extension command owns its pending prompt but may reload before an agent run starts.
      const assertIdle = () => {
        if (!this._alive || this.inner.isStreaming || this.inner.isCompacting || (!fromExtensionCommand && this.promptRunning)) throw new AgentBusyError();
      };
      assertIdle();
      // A failed binding must be recoverable through reload, not block every retry forever.
      await this.extensionBindingPromise?.catch(() => undefined);
      assertIdle();
      const cwd = this.workspaceCwd();
      const revision = cwd ? readWorkspaceState({ cwd }).revision : this.workspacePackRevision;
      const resources = cwd ? resourceRevision(cwd) : this.workspaceResourceRevision;
      this.cancelExtensionUi();
      this.extensionStatuses.clear();
      this.extensionWidgets.clear();
      // SDK reload preserves its initial trust flag; refresh saved trust only at this idle boundary.
      const settings = this.inner.settingsManager;
      if (cwd && typeof settings.setProjectTrusted === "function" && typeof settings.getDefaultProjectTrust === "function") {
        settings.setProjectTrusted(nativeProjectTrusted(cwd, getAgentDir(), settings));
      }
      await ensureModelMigration(join(getAgentDir(), "models.json"));
      await this.inner.modelRuntime.refresh({ allowNetwork: false });
      assertIdle();
      let sdkRestartedExtensions = false;
      await this.inner.reload({ beforeSessionStart: async () => {
        sdkRestartedExtensions = true;
      } });
      // A bound SDK runner already applied our bindings and emitted start/discover.
      // The hook also runs when the original bind reached the SDK but later failed.
      this.extensionsBound = sdkRestartedExtensions;
      this.extensionBindingPromise = null;
      this.extensionBindingError = null;
      if (!sdkRestartedExtensions) await this.ensureExtensionsBound();
      publishMcpLoad(cwd ?? this.inner.sessionManager.getCwd(), getAgentDir(), this.inner.resourceLoader.getExtensions(), true);
      if (settings.drainErrors().length) throw new Error("Unable to apply workspace settings");
      activateAllSessionTools(this.inner);
      this.workspacePackRevision = revision;
      this.workspaceResourceRevision = resources;
    })();
    this.resourceReloadPromise = task;
    try { await task; this.resourceReloadFailed = false; }
    catch (error) { this.resourceReloadFailed = true; throw error; }
    finally { this.resourceReloadPromise = null; }
  }

  get sessionId(): string {
    return this.inner.sessionId;
  }

  get sessionFile(): string {
    return this.inner.sessionFile ?? "";
  }

  isAlive(): boolean {
    return this._alive;
  }

  isRunning(): boolean {
    return this._alive && ((!!this.child && busyChild(this.sessionId)) || this.promptRunning || this.inner.isStreaming || this.inner.isCompacting);
  }

  start(): void {
    this.unsubscribeIdlePolicy = subscribeIdlePolicy(prefs => {
      this.idleTimeoutMs = prefs["idle-timeout-enabled"] ? prefs["idle-timeout-minutes"] * 60_000 : 0;
      this.scheduleIdleTimeout();
    });
    const cwd = this.workspaceCwd();
    if (cwd) this.unsubscribeResourceChanges = subscribeResourceChanges(cwd, () => {
      if (this.child) this.retireChildProfile();
      else this.refreshWorkspacePacksInBackground();
    });
    if (cwd) this.unsubscribeWorkspaceTools = subscribeWorkspaceTools(cwd, () => {
      this.refreshWorkspacePacksInBackground();
    });
    if (cwd) this.unsubscribeWorkspacePacks = subscribeWorkspacePacks(cwd, () => {
      this.emit({ type: "workspace_packs_changed" });
      if (this.child) this.retireChildProfile();
      else this.refreshWorkspacePacksInBackground();
    });
    this.unsubscribe = this.inner.subscribe((event: AgentEvent) => {
      // Late subscribers can join an in-progress reply without replaying raw tool or UI events.
      if (event.type === "message_update" || event.type === "message_start") this.partialMessage = event;
      if (event.type === "message_end" || event.type === "agent_start" || event.type === "agent_settled") this.partialMessage = undefined;
      if(this.child) {
        if(event.type==="agent_start"||event.type==="agent_settled")this.childToolEvents.clear();
        if(event.type==="tool_execution_start"||event.type==="tool_execution_update")this.childToolEvents.set(String(event.toolCallId)+event.type,event);
        if(event.type==="tool_execution_end")for(const type of ["tool_execution_start","tool_execution_update"])this.childToolEvents.delete(String(event.toolCallId)+type);
      }
      if (event.type === "thinking_level_changed") this.autoThinkingSelection = null;
      const entry = event.type === "entry_appended" ? event.entry as { type?: string; kind?: string } | undefined : undefined;
      if (!(entry?.type === "usage" && entry.kind === "cache_warm")) this.resetIdleTimer();
      if (this.isModelProgress(event)) this.clearModelStartTimer();
      if (event.type === "agent_end" || event.type === "session_info_changed" ||
          (event.type === "message_end" && (event.message as { role?: string } | undefined)?.role === "user")) {
        invalidateSessionListCache();
      }
      if (event.type === "agent_end") requestSessionSearchSync(true);
      this.emit(event);
      if (event.type === "message_end" && !this.sessionPersisted) {
        // Pi notifies listeners before appending the message to its manager.
        // Announce only after that synchronous append has actually created the file.
        queueMicrotask(() => this.announcePersistedSession());
      }
      if (event.type === "agent_settled") for (const complete of this.settledInputCompletions) complete();
      // Streaming / compaction / tool events flow through here; re-broadcast
      // the running-status snapshot so the sidebar can update live.
      notifyRunningChange();
    });
    this.resetIdleTimer();
    notifyRunningChange();
  }

  beginExtensionBinding(): void {
    void this.ensureExtensionsBound().catch((err) => {
      console.error("[pivot-ui] failed to dispatch session_start to extensions:", err instanceof Error ? err.message : err);
    });
  }

  private ensureExtensionsBound(): Promise<void> {
    if (this.extensionsBound) {
      if (!this.isRunning()) activateAllSessionTools(this.inner);
      return Promise.resolve();
    }
    if (this.extensionBindingPromise) return this.extensionBindingPromise;

    this.extensionBindingError = null;
    this.extensionBindingPromise = (async () => {
      if (!this._alive) return;
      const uiContext = this.createExtensionUiContext();
      if (typeof this.inner.bindExtensions === "function") {
        const bindExtensions = this.inner.bindExtensions as (bindings: {
          uiContext?: ExtensionUiContextLike;
          mode?: "tui" | "rpc";
          commandContextActions?: ExtensionCommandContextActionsLike;
          shutdownHandler?: () => void;
          onError?: (error: { extensionPath: string; event: string; error: string }) => void;
        }) => Promise<void>;
        await bindExtensions.call(this.inner, {
          uiContext,
          mode: EXTENSION_MODE,
          commandContextActions: this.createExtensionCommandContextActions(),
          shutdownHandler: () => this.emit({
            type: "extension_ui_request",
            id: randomUUID(),
            method: "notify",
            notifyType: "warning",
            message: "Extension requested shutdown, but shutdown is not supported in pivot-ui.",
          } as ExtensionUiRequest as AgentEvent),
          onError: (error) => {if(this.child)this.child.guards.failure=error.error;this.emit({
            type: "extension_error",
            extensionPath: error.extensionPath,
            event: error.event,
            error: error.error,
          });},
        });
      } else {
        this.inner.extensionRunner.setUIContext?.(uiContext, EXTENSION_MODE);
      }
      this.extensionsBound = true;
      activateAllSessionTools(this.inner);
      console.log(`[pivot-ui] session_start dispatched to extensions for session ${this.inner.sessionId}`);
    })().catch((err) => {
      this.extensionBindingError = err;
      throw err;
    });

    return this.extensionBindingPromise;
  }

  private async waitForExtensionsBound(): Promise<void> {
    try {
      if (this.extensionBindingPromise) await this.extensionBindingPromise;
    } catch (err) {
      throw err instanceof Error ? err : new Error(String(err));
    }
    if (this.extensionBindingError) {
      throw this.extensionBindingError instanceof Error
        ? this.extensionBindingError
        : new Error(String(this.extensionBindingError));
    }
  }

  private shouldWaitForExtensions(type: string): boolean {
    return type === "prompt" || type === "steer" || type === "follow_up" || type === "get_commands" || type === "get_command_completions";
  }

  private async withFinalRunningNotification<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } finally {
      notifyRunningChange();
      this.refreshWorkspacePacksInBackground();
    }
  }

  private toggleQueuedMessageMode(
    mode: "steer" | "followUp",
    index: number,
    expectedText: string,
  ): { steering: string[]; followUp: string[] } {
    // AgentSession exposes queue contents but not a single-item move API. Its
    // underlying Agent queues are ordinary (non-#) fields in the pi 0.84
    // runtime, so mutate both layers synchronously. Doing this without an
    // await prevents the agent loop from draining between removal and insert.
    const inner = this.inner as unknown as AgentSessionQueueInternals;
    if (
      !Array.isArray(inner._steeringMessages)
      || !Array.isArray(inner._followUpMessages)
      || typeof inner._emitQueueUpdate !== "function"
      || !inner.agent
    ) {
      throw new Error("Queued message switching is unavailable with this pi version");
    }

    const sourceTracked = mode === "steer" ? inner._steeringMessages : inner._followUpMessages;
    const destinationTracked = mode === "steer" ? inner._followUpMessages : inner._steeringMessages;
    const sourceQueue = mode === "steer" ? inner.agent.steeringQueue : inner.agent.followUpQueue;
    const destinationQueue = mode === "steer" ? inner.agent.followUpQueue : inner.agent.steeringQueue;

    if (!Number.isInteger(index) || index < 0 || sourceTracked[index] !== expectedText) {
      throw new Error("Queued message is stale; refresh and try again");
    }
    if (!Array.isArray(sourceQueue?.messages) || !Array.isArray(destinationQueue?.messages)) {
      throw new Error("Queued message switching is unavailable with this pi version");
    }

    const coreIndex = findTrackedQueueMessageIndex(sourceQueue.messages, sourceTracked, index);
    if (coreIndex < 0) throw new Error("Queued message is no longer pending");
    const [queuedMessage] = sourceQueue.messages.splice(coreIndex, 1);
    if (!queuedMessage) throw new Error("Queued message is no longer pending");

    destinationQueue.messages.push(queuedMessage);
    sourceTracked.splice(index, 1);
    destinationTracked.push(expectedText);
    inner._emitQueueUpdate();
    return {
      steering: [...inner._steeringMessages],
      followUp: [...inner._followUpMessages],
    };
  }

  private emit(event: AgentEvent): void {
    // Native children publish one outcome per round, not per queued input.
    if (!this.child && event.type === "prompt_error") {
      markRpcSessionError(this.sessionId);
      this.recordUnread("error");
    } else if (!this.child && event.type === "agent_end" && event.willRetry !== true) {
      const messages = event.messages as Array<{ role?: string; stopReason?: string }> | undefined;
      const failed = messages?.some((message) => message.role === "assistant" && message.stopReason === "error");
      if (failed) markRpcSessionError(this.sessionId);
      this.recordUnread(failed ? "error" : "success");
    }
    for (const l of this.listeners) l(event);
  }

  private announcePersistedSession(): void {
    if (!this._alive || this.sessionPersisted || !this.inner.sessionFile || !existsSync(this.inner.sessionFile)) return;
    this.sessionPersisted = true;
    cacheSessionPath(this.sessionId, this.inner.sessionFile);
    invalidateSessionListCache();
    this.emit({ type: "session_persisted", sessionId: this.sessionId });
  }

  private resetIdleTimer(): void {
    this.lastActivity = Date.now();
    this.scheduleIdleTimeout();
  }

  private scheduleIdleTimeout(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    if (!this._alive || !this.idleTimeoutMs) return;
    const remaining = Math.max(0, this.lastActivity + this.idleTimeoutMs - Date.now());
    this.idleTimer = setTimeout(() => {
      if (this.isRunning() || (this.child && this.hasPendingInteraction())) this.resetIdleTimer();
      else this.destroy();
    }, remaining);
  }

  private isModelProgress(event: AgentEvent): boolean {
    if (event.type === "tool_execution_start" || event.type === "agent_end") return true;
    if (event.type !== "message_start" && event.type !== "message_update") return false;
    const message = event.message as { role?: string } | undefined;
    return message?.role === "assistant";
  }

  private clearModelStartTimer(): void {
    if (!this.modelStartTimer) return;
    clearTimeout(this.modelStartTimer);
    this.modelStartTimer = null;
  }

  private startModelStartTimer(): void {
    this.clearModelStartTimer();
    this.modelStartTimer = setTimeout(() => {
      this.modelStartTimer = null;
      if (!this.isRunning()) return;
      this.emit({ type: "prompt_error", errorMessage: "Model did not start responding in time; stopping this run." });
      void this.inner.abort().catch(() => {});
      setTimeout(() => {
        if (this.isRunning()) this.destroy();
      }, MODEL_ABORT_GRACE_MS);
    }, MODEL_START_TIMEOUT_MS);
  }

  onEvent(listener: EventListener): () => void {
    this.listeners.push(listener);
    if (this.startupWarning) {
      listener({ type: "extension_ui_request", method: "notify", id: randomUUID(), notifyType: "warning", message: this.startupWarning });
      this.startupWarning = undefined;
    }
    if (this.sessionPersisted) listener({ type: "session_persisted", sessionId: this.sessionId });
    else this.announcePersistedSession();
    listener(this.getExtensionUiSnapshot() as unknown as AgentEvent);
    for (const event of this.pendingUiRequests.values()) listener(event);
    if(this.child && this.inner.isStreaming) {
      listener({type:"agent_start"});
      if(this.partialMessage) listener(this.partialMessage);
      for(const e of this.childToolEvents.values())listener(e);
    }
    // Extension startup can finish before the SSE route has attached its
    // listener. Replay the latest fire-and-forget UI state so a newly selected
    // session can restore statuses, widgets, and browser titles in that race.
    for (const [statusKey, statusText] of this.extensionStatuses) {
      listener({
        type: "extension_ui_request",
        id: randomUUID(),
        method: "setStatus",
        statusKey,
        statusText,
      } as ExtensionUiRequest as AgentEvent);
    }
    for (const widget of this.extensionWidgets.values()) {
      listener({
        type: "extension_ui_request",
        id: randomUUID(),
        method: "setWidget",
        widgetKey: widget.key,
        widgetLines: widget.lines,
        widgetPlacement: widget.placement,
      } as ExtensionUiRequest as AgentEvent);
    }
    if (this.hasExtensionTitle) {
      listener({
        type: "extension_ui_request",
        id: randomUUID(),
        method: "setTitle",
        title: this.extensionTitle,
      } as ExtensionUiRequest as AgentEvent);
    }
    return () => {
      const i = this.listeners.indexOf(listener);
      if (i !== -1) this.listeners.splice(i, 1);
    };
  }

  onDestroy(cb: () => void): void {
    this.onDestroyCallback = cb;
  }

  async send(command: Record<string, unknown>, beforePrompt?: () => void): Promise<unknown> {
    this.resetIdleTimer();
    const type = command.type as string;
    if(this.child){
      if(["prompt","steer","follow_up"].includes(type)){
        requireWorkingDirectory(this.inner.sessionManager.getCwd());
        const requestId = typeof command.requestId === "string" ? command.requestId : undefined;
        const prior = requestId && priorChildReceipt(this.inner.sessionManager, requestId);
        if (prior) return prior;
        const message = command.message as string;
        const images = command.images as Parameters<typeof submitChild>[1]["images"];
        const slash = typeof message === "string" && message.startsWith("/") && !images?.length && !command.literalInput
          ? { expected: typeof command.expectedExtensionCommand === "string" ? command.expectedExtensionCommand : undefined }
          : undefined;
        // Pin a live registration while queued. On cold start, session_start
        // can still register commands; resolve after binding in the FIFO.
        if (slash && this.extensionsBound) slash.expected = resolveChildCommand(message, this.inner, slash.expected)?.invocationName;
        beforePrompt?.();
        return submitChild(this.inner.sessionManager, { text: message, parent: false, images, slash, requestId });
      }
      if(type==="abort"){await stopChild(this.sessionId,"user_stop");return null;}
      if(type==="reload_workspace_packs")return {};
      if(!["get_state","get_tools","get_session_stats","get_last_assistant_text","get_extension_ui","extension_ui_response","extension_ui_input","set_session_name","get_commands","get_command_completions","fork"].includes(type))throw Error("Command unavailable in a role-bound child session");
    }
    if (type === "prompt" || type === "steer" || type === "follow_up") {
      requireWorkingDirectory(this.inner.sessionManager.getCwd());
    }
    const revision = httpSettingsRevision();
    if (this.appliedHttpRevision !== revision && ["prompt", "compact", "steer", "follow_up", "navigate_tree"].includes(type)) {
      await this.inner.settingsManager.reload();
      const failure = this.inner.settingsManager.drainErrors()[0];
      if (failure) throw failure.error;
      this.appliedHttpRevision = revision;
    }
    if (this.shouldWaitForExtensions(type)) await this.waitForExtensionsBound();
    if (!this.isRunning() && (this.shouldWaitForExtensions(type) || type === "get_tools" || type === "reload_workspace_packs")) {
      await this.refreshWorkspaceTools();
    }
    // Refresh dynamic registrations without changing an in-flight run's loadout.
    if (!this.isRunning() && (this.shouldWaitForExtensions(type) || type === "get_tools")) {
      activateAllSessionTools(this.inner);
    }

    switch (type) {
      case "prompt": {
        // Recheck any temporary authority after extension and tool loading.
        beforePrompt?.();
        const promptImages = command.images as Array<{ type: "image"; data: string; mimeType: string }> | undefined;
        const streamingBehavior = command.streamingBehavior === "steer" || command.streamingBehavior === "followUp"
          ? command.streamingBehavior : undefined;
        if (command.streamingBehavior != null && !streamingBehavior) throw new Error("Invalid streaming behavior");
        const ownsPrompt = !this.isRunning();
        // pi 1.2 also counts before_agent_start as streaming: explicit steering /
        // follow-up may queue into that starting run. Ordinary duplicate prompts
        // and dispatch during earlier input hooks (before SDK busy) still reject.
        if (!ownsPrompt && (!streamingBehavior || !this.inner.isStreaming)) throw new AgentBusyError();
        const requestId = typeof command.requestId === "string" ? command.requestId : undefined;
        if (ownsPrompt) {
          this.promptRunning = true;
          clearRpcSessionError(this.sessionId);
          notifyRunningChange();
        }
        return new Promise<InputReceipt>((resolve, reject) => {
          let disposition: InputReceipt["disposition"] | undefined;
          let replied = false;
          let returned = false;
          const fail = (error: Error) => {
            if (replied) return;
            replied = true;
            this.pendingInputRejections.delete(fail);
            reject(error);
          };
          const reply = () => {
            if (replied || !disposition || !this._alive) return;
            replied = true;
            this.pendingInputRejections.delete(fail);
            this.announcePersistedSession();
            resolve({ disposition });
          };
          this.pendingInputRejections.add(fail);
          const complete = () => {
            this.settledInputCompletions.delete(onSettled);
            if (!ownsPrompt) return;
            this.promptRunning = false;
            this.clearModelStartTimer();
            this.refreshWorkspacePacksInBackground();
            notifyRunningChange();
          };
          const onSettled = () => {
            // SDK can defer prompt() from an async agent_settled extension.
            // Its original promise resolves before the deferred dispatch.
            if (!returned || disposition !== "started") return;
            complete();
            if (ownsPrompt && this._alive) this.emit({ type: "prompt_done", requestId });
          };
          this.settledInputCompletions.add(onSettled);
          // Only the preflight acknowledgement is awaited by HTTP. The SDK
          // promise remains observed until its run/command actually completes.
          void Promise.resolve().then(() => this.inner.prompt(command.message as string, {
            ...(command.literalInput === true ? { expandPromptTemplates: false } : {}),
            ...(promptImages?.length ? { images: promptImages } : {}),
            ...(streamingBehavior ? { streamingBehavior } : {}),
            source: "rpc",
            preflightResult: (value) => {
              if (!this._alive) return;
              disposition = value;
              if (value === "started") {
                if (ownsPrompt) this.startModelStartTimer();
                reply();
              } else if (returned) {
                complete();
                reply();
                if (ownsPrompt) this.emit({ type: "prompt_done", requestId });
              }
            },
          })).then(() => {
            returned = true;
            if (!disposition) return; // Deferred: the callback will acknowledge.
            complete();
            reply();
            if (ownsPrompt && this._alive) this.emit({ type: "prompt_done", requestId });
          }).catch((error: unknown) => {
            complete();
            const failure = error instanceof Error ? error : new Error(String(error));
            if (!replied) {
              fail(failure); // Rejection before acceptance belongs to HTTP.
            } else if (this._alive) {
              invalidateSessionListCache();
              this.emit({ type: "prompt_error", requestId, errorMessage: failure.message });
              if (ownsPrompt) this.emit({ type: "prompt_done", requestId });
            }
          });
        });
      }

      case "abort":
        this.cancelExtensionUi();
        await this.withFinalRunningNotification(() => this.inner.abort());
        return null;

      case "get_state": {
        const model = this.inner.model;
        const contextUsage = this.inner.getContextUsage();
        const routed = this.inner.routedModel;
        const history = branchModelSelection(this.inner.sessionManager.getBranch() as never);
        const routedModel = routed ? {
          provider: routed.model.provider, modelId: routed.model.id, api: routed.model.api,
          thinkingLevel: routed.thinkingLevel,
          contextWindow: knownModelLimit(routed.model.contextWindow), maxTokens: knownModelLimit(routed.model.maxTokens),
        } : history.routedModel;
        return {
          sessionId: this.inner.sessionId,
          sessionFile: this.inner.sessionFile ?? "",
          isStreaming: this.inner.isStreaming,
          isPromptRunning: this.promptRunning || (!!this.child && busyChild(this.sessionId)),
          isCompacting: this.inner.isCompacting,
          autoCompactionEnabled: this.inner.autoCompactionEnabled,
          autoRetryEnabled: this.inner.autoRetryEnabled,
          model: model ? { id: model.id, provider: model.provider } : undefined,
          selectedModel: model ? { provider: model.provider, modelId: model.id,
            virtual: model.api === VIRTUAL_CHAT_API, contextWindow: knownModelLimit(model.contextWindow),
            maxTokens: knownModelLimit(model.maxTokens) } : null,
          routedModel,
          messageCount: 0,
          pendingMessageCount: this.child?queuedChild(this.sessionId).length:this.inner.pendingMessageCount,
          queuedMessages: {
            steering: [...this.inner.getSteeringMessages()],
            followUp: this.child?queuedChild(this.sessionId):[...this.inner.getFollowUpMessages()],
          },
          contextUsage: contextUsage
            ? { percent: contextUsage.percent, contextWindow: contextUsage.contextWindow, tokens: contextUsage.tokens }
            : null,
          systemPrompt: this.inner.systemPrompt ?? this.inner.agent.state?.systemPrompt ?? "",
          thinkingLevel: this.inner.agent.state?.thinkingLevel ?? "off",
          selectedThinkingLevel: model && this.autoThinkingSelection?.provider === model.provider
            && this.autoThinkingSelection.modelId === model.id
            && this.autoThinkingSelection.effectiveLevel === this.inner.agent.state?.thinkingLevel ? "auto" : undefined,
          extensionStatuses: this.getExtensionStatuses(),
          extensionWidgets: this.getExtensionWidgets(),
          extensionUi: this.getExtensionUiSnapshot(),
        };
      }

      case "set_model": {
        const { provider, modelId } = command as { provider: string; modelId: string };
        if (command.thinkingLevel !== undefined && !isThinkingLevelOption(command.thinkingLevel)) {
          throw new Error("Invalid thinking level");
        }
        // A newly configured router may still be joining this idle session's registry.
        if (provider === "llama.cpp" && !this.isRunning()) await this.ensureWorkspacePacksReloaded();
        const registry = this.inner.modelRuntime;
        if (provider === LEGACY_AZURE_PROVIDER) await enableLegacyAzure(registry, true);
        const model = registry.getModel(provider, modelId);
        if (!model) throw new Error(`Model not found: ${provider}/${modelId}`);
        await this.inner.setModel(model, { persist: command.persist === true });
        this.autoThinkingSelection = null;
        if (command.persist === true) {
          await this.inner.settingsManager.flush();
          const errors = this.inner.settingsManager.drainErrors();
          if (errors.length) throw errors[0];
          invalidateModelsCache({ catalogChanged: false });
        }
        invalidateSessionListCache();
        if (command.thinkingLevel !== undefined) {
          const result = await this.send({ type: "set_thinking_level", level: command.thinkingLevel, returnEffective: true }) as { level: string };
          return { id: model.id, provider: model.provider, thinkingLevel: result.level };
        }
        return { id: model.id, provider: model.provider };
      }

      case "fork": {
        const entryId = command.entryId as string;
        const sessionManager = this.inner.sessionManager;
        const currentSessionFile = this.inner.sessionFile;

        if (!sessionManager.isPersisted()) return { cancelled: true };
        if (!currentSessionFile) throw new Error("Persisted session is missing a session file");

        const entry = sessionManager.getEntry(entryId);
        if (!entry || entry.type !== "message" || (entry.message.role !== "user" && entry.message.role !== "assistant")) {
          throw new Error("Fork requires a user message or assistant message entry");
        }

        // Assistant forks include the selected reply. Preserve the original
        // before-user behavior for existing command callers.
        const forkLeafId = entry.message.role === "assistant" ? entry.id : entry.parentId;
        const sessionDir = sessionManager.getSessionDir();
        let newSessionFile: string;

        if (!forkLeafId) {
          // Fork before the first message: create an empty session linked to this one
          const newManager = SessionManager.create(sessionManager.getCwd(), sessionDir);
          newManager.newSession({ parentSession: currentSessionFile });
          persistEmptySession(newManager);
          newSessionFile = newManager.getSessionFile() as string;
        } else {
          // Branch only the separately opened manager, never the live source.
          const sourceManager = SessionManager.open(currentSessionFile, sessionDir);
          const forkedPath = sourceManager.createBranchedSession(forkLeafId);
          if (!forkedPath) throw new Error("Failed to create forked session");
          // pi defers branches containing only setup entries until a user
          // message; Pivot exposes these empty forks immediately as before.
          persistEmptySession(sourceManager);
          newSessionFile = forkedPath;
        }

        const newSessionId = SessionManager.open(newSessionFile, sessionDir).getSessionId();
        cacheSessionPath(newSessionId, newSessionFile);
        invalidateSessionListCache();
        // Only the separately opened sourceManager is branched. Keep this
        // wrapper alive so an in-flight source run continues unaffected.
        return { cancelled: false, newSessionId };
      }

      case "navigate_tree": {
        if (this.isRunning()) throw new AgentBusyError();
        const result = await this.inner.navigateTree(command.targetId as string, {});
        return {
          cancelled: result.cancelled,
          editorText: result.editorText,
          leafId: this.inner.sessionManager.getLeafId(),
        };
      }

      case "set_thinking_level": {
        const requestedLevel = command.level as string;
        const model = this.inner.model;
        const level = requestedLevel === "auto"
          ? (model ? this.inner.settingsManager.getModelThinkingLevel(model.provider, model.id) : undefined)
            ?? this.inner.settingsManager.getDefaultThinkingLevel() ?? "medium"
          : requestedLevel;
        this.inner.setThinkingLevel(level, { persist: command.persist === true && requestedLevel !== "auto" });
        // setThinkingLevel clamps xhigh→high for models where supportsXhigh()===false.
        // If the model has DeepSeek thinking compat (reasoningEffortMap maps xhigh→max),
        // force the state back so the compat layer can use it correctly.
        if (level === "xhigh" && (this.inner.model as { compat?: { thinkingFormat?: string } } | null)?.compat?.thinkingFormat === "deepseek" && this.inner.agent?.state) {
          this.inner.agent.state.thinkingLevel = "xhigh";
        }
        const effectiveLevel = this.inner.agent.state?.thinkingLevel ?? level;
        this.autoThinkingSelection = requestedLevel === "auto" && model
          ? { provider: model.provider, modelId: model.id, effectiveLevel } : null;
        if (command.persist === true && requestedLevel !== "auto") {
          await this.inner.settingsManager.flush();
          const errors = this.inner.settingsManager.drainErrors();
          if (errors.length) throw errors[0];
          invalidateModelsCache({ catalogChanged: false });
        }
        invalidateSessionListCache();
        return command.returnEffective === true ? { level: effectiveLevel } : null;
      }

      case "compact": {
        try {
          return await this.withFinalRunningNotification(() =>
            this.inner.compact(command.customInstructions as string | undefined)
          );
        } finally {
          invalidateSessionListCache();
        }
      }

      case "set_session_name": {
        const name = (command.name as string | undefined)?.trim();
        if (!name) throw new Error("Session name cannot be empty");
        this.inner.setSessionName(name);
        // Explicitly naming a new chat is an intentional empty session.
        if (this.inner.sessionFile && !existsSync(this.inner.sessionFile)) persistEmptySession(this.inner.sessionManager);
        this.announcePersistedSession();
        invalidateSessionListCache();
        return null;
      }

      case "get_session_stats": {
        return sessionStatistics(this.inner.sessionManager, this.inner);
      }

      case "get_last_assistant_text": {
        return { text: this.inner.getLastAssistantText() ?? "" };
      }

      case "set_auto_compaction": {
        this.inner.setAutoCompactionEnabled(command.enabled as boolean);
        return null;
      }

      case "toggle_queue_message": {
        const mode = command.mode;
        const index = command.index;
        const message = command.message;
        if (mode !== "steer" && mode !== "followUp") throw new Error("Invalid queued message mode");
        if (typeof index !== "number" || !Number.isInteger(index) || index < 0) {
          throw new Error("Invalid queued message index");
        }
        if (typeof message !== "string") throw new Error("Invalid queued message text");
        return this.toggleQueuedMessageMode(mode, index, message);
      }

      case "clear_queue": {
        // Full clear only: pi has no single-item dequeue, and clear+requeue
        // races against the agent loop pulling messages mid-flight.
        return this.inner.clearQueue();
      }

      case "steer": {
        const steerImages = command.images as Array<{ type: "image"; data: string; mimeType: string }> | undefined;
        const disposition = await this.inner.steer(command.message as string, steerImages?.length ? steerImages : undefined, { source: "rpc" });
        return { disposition } satisfies InputReceipt;
      }

      case "follow_up": {
        const followImages = command.images as Array<{ type: "image"; data: string; mimeType: string }> | undefined;
        const disposition = await this.inner.followUp(command.message as string, followImages?.length ? followImages : undefined, { source: "rpc" });
        return { disposition } satisfies InputReceipt;
      }

      case "get_tools": {
        const all: ToolInfo[] = this.inner.getAllTools();
        const active = new Set<string>(this.inner.getActiveToolNames());
        return all.map((t) => ({
          name: t.name,
          description: t.description,
          sourceInfo: { source: t.sourceInfo.source },
          active: active.has(t.name),
        }));
      }

      case "get_commands": {
        const commands: (SlashCommandInfo & { hasArgumentCompletions?: boolean })[] = [];
        for (const registered of this.inner.extensionRunner.getRegisteredCommands()) {
          if (this.child && composerCommands.has(registered.invocationName)) continue;
          commands.push({
            name: registered.invocationName,
            description: registered.description,
            source: "extension",
            sourceInfo: registered.sourceInfo,
            hasArgumentCompletions: typeof registered.getArgumentCompletions === "function",
          });
        }
        if (this.child) return { commands };
        for (const template of this.inner.promptTemplates) {
          commands.push({
            name: template.name,
            description: template.description,
            source: "prompt",
            sourceInfo: template.sourceInfo,
          });
        }
        for (const skill of this.inner.resourceLoader.getSkills().skills) {
          const key = skill.baseDir.split(/[\\/]/).pop() ?? "";
          const displayName = skill.name || key;
          commands.push({
            name: `skill:${displayName}`,
            description: skill.description || key,
            source: "skill",
            sourceInfo: skill.sourceInfo,
          });
        }
        return { commands };
      }

      case "get_command_completions": {
        if (typeof command.name !== "string" || typeof command.argumentPrefix !== "string") {
          throw new Error("Invalid command completion request");
        }
        if (this.child && composerCommands.has(command.name)) return { items: [] };
        const registered = this.inner.extensionRunner.getRegisteredCommands()
          .find((item) => item.invocationName === command.name);
        const items = await registered?.getArgumentCompletions?.(command.argumentPrefix);
        // Only plain completion data crosses the API boundary, never callbacks.
        return { items: (items ?? []).map(({ value, label, description }) => ({ value, label, description })) };
      }

      case "set_tools": {
        // Legacy clients may still submit a preset. Ignore it; do not persist
        // replacement metadata or change a loadout in the middle of a run.
        if (!this.isRunning()) activateAllSessionTools(this.inner);
        return null;
      }

      case "reload_workspace_packs":
        return { success: true, workspaceRevision: this.workspacePackRevision };

      case "reload": {
        if (this.isRunning()) throw new AgentBusyError();
        await this.reloadResources();
        invalidateModelsCache();
        return { success: true };
      }

      case "abort_compaction": {
        this.inner.abortCompaction();
        return null;
      }

      case "get_extension_ui":
        return this.getExtensionUiSnapshot();

      case "extension_ui_response": {
        this.resolveExtensionUiResponse(command as ExtensionUiResponse);
        return this.getExtensionUiSnapshot();
      }

      case "extension_ui_input": {
        this.handleExtensionUiInput(command.id as string, command.data as string);
        return this.getExtensionUiSnapshot();
      }

      case "set_auto_retry": {
        this.inner.setAutoRetryEnabled(command.enabled as boolean);
        return null;
      }

      default:
        throw new Error(`Unsupported command: ${type}`);
    }
  }

  destroy(): void {
    if (!this._alive) return;
    if(this.child && busyChild(this.sessionId))void stopChild(this.sessionId,"shutdown");
    this._alive = false;
    for (const reject of this.pendingInputRejections) reject(new Error("Session closed before input was accepted"));
    this.pendingInputRejections.clear();
    this.settledInputCompletions.clear();
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.clearModelStartTimer();
    this.unsubscribe?.();
    this.unsubscribeWorkspacePacks?.();
    this.unsubscribeWorkspaceTools?.();
    this.unsubscribeResourceChanges?.();
    this.unsubscribeIdlePolicy?.();
    this.cancelExtensionUi();
    void this.finishShutdown().finally(() => {
      this.onDestroyCallback?.();
      this.closed.resolve();
    });
    notifyRunningChange();
  }

  private async finishShutdown(): Promise<void> {
    // Even a failed extension must not skip provider disposal or credential settlement.
    try {
      await this.inner.abort();
    } catch { console.warn("[pivot-ui] Session abort failed during shutdown"); }
    await Promise.allSettled([this.extensionBindingPromise, this.resourceReloadPromise]);
    try {
      await this.inner.extensionRunner?.emit?.({ type: "session_shutdown", reason: "quit" });
    } catch { console.warn("[pivot-ui] Extension shutdown failed"); }
    try { this.inner.dispose(); }
    catch { console.warn("[pivot-ui] Session disposal failed"); }
    try { this.releaseHttpTransport?.(); }
    catch { console.warn("[pivot-ui] Model transport cleanup failed"); }
    try { await this.inner.modelRuntime.dispose(); }
    catch { console.warn("[pivot-ui] Could not settle credential writes"); }
  }

  destroyAndWait(): Promise<void> {
    this.destroy();
    return this.whenClosed;
  }

  private getExtensionUiSnapshot(): ExtensionUiSnapshot {
    const requests = [...this.pendingUiRequests.values()].sort((a, b) =>
      (this.uiOrder.get(a.id as string) ?? 0) - (this.uiOrder.get(b.id as string) ?? 0));
    return { type: "extension_ui_snapshot", sessionId: this.sessionId, runtimeId: this.uiRuntimeId,
      revision: this.uiRevision, requests: requests as unknown as ExtensionUiInteraction[] };
  }

  private publishExtensionUi(): void {
    const waiting = this.pendingUiRequests.size > 0;
    if (waiting !== this.unreadWaiting) {
      this.unreadWaiting = waiting;
      this.recordUnread(waiting ? "waiting" : null, waiting ? undefined : "waiting");
    }
    this.uiRevision++;
    this.emit(this.getExtensionUiSnapshot() as unknown as AgentEvent);
  }

  private cancelExtensionUi(): void {
    for (const pending of this.pendingUiResponses.values()) pending.cancel();
    for (const id of [...this.activeCustomUis.keys()]) this.closeCustomUi(id, undefined);
    for (const finish of this.pendingCustomFinishes.values()) finish();
  }

  private resolveExtensionUiResponse(response: ExtensionUiResponse): void {
    const pending = this.pendingUiResponses.get(response.id);
    if (!pending) return; // Already answered/expired: no duplicate side effects.
    const request = this.pendingUiRequests.get(response.id);
    if (this.getExtensionUiSnapshot().requests.at(-1)?.id !== response.id) throw new Error("This question is not active");
    const cancelled = "cancelled" in response && response.cancelled === true;
    if (!cancelled) {
      if (request?.method === "confirm") {
        if (!("confirmed" in response) || typeof response.confirmed !== "boolean") throw new Error("Invalid confirmation");
      } else {
        if (!("value" in response) || typeof response.value !== "string") throw new Error("Invalid question response");
        if (request?.method === "select" && !(request.options as string[]).includes(response.value)) throw new Error("Invalid choice");
      }
    }
    if (cancelled) pending.cancel();
    else pending.resolve(response);
  }

  private getExtensionStatuses(): Array<{ key: string; text: string }> {
    return Array.from(this.extensionStatuses, ([key, text]) => ({ key, text }));
  }

  private getExtensionWidgets(): ExtensionWidgetItem[] {
    return Array.from(this.extensionWidgets.values());
  }

  private getCustomUiWidth(options: unknown): number {
    if (!options || typeof options !== "object") return 92;
    const overlayOptions = (options as { overlayOptions?: unknown }).overlayOptions;
    const resolved = typeof overlayOptions === "function" ? overlayOptions() : overlayOptions;
    if (!resolved || typeof resolved !== "object") return 92;
    const width = (resolved as { width?: unknown }).width;
    return typeof width === "number" && Number.isFinite(width)
      ? Math.max(40, Math.min(140, Math.round(width)))
      : 92;
  }

  private emitCustomUiRender(id: string, custom: ActiveCustomUi): void {
    let lines: string[];
    try {
      lines = custom.component.render(custom.width).map(normalizeTerminalLine);
    } catch (error) {
      lines = [`Extension custom UI render failed: ${error instanceof Error ? error.message : String(error)}`];
    }
    const event = {
      type: "extension_ui_request",
      id,
      method: "custom",
      lines,
    } as ExtensionUiRequest as AgentEvent;
    this.pendingUiRequests.set(id, event);
    this.publishExtensionUi();
    this.emit(event);
  }

  private closeCustomUi(id: string, value: unknown): void {
    const custom = this.activeCustomUis.get(id);
    if (!custom || custom.settled) return;
    custom.settled = true;
    this.activeCustomUis.delete(id);
    this.pendingUiRequests.delete(id);
    this.uiOrder.delete(id);
    this.publishExtensionUi();
    try {
      custom.component.dispose?.();
    } catch {
      // Ignore dispose errors from extension UI components.
    }
    this.emit({
      type: "extension_ui_request",
      id,
      method: "custom",
      lines: [],
      closed: true,
    } as ExtensionUiRequest as AgentEvent);
    custom.resolve(value);
  }

  private handleExtensionUiInput(id: string, data: string): void {
    const custom = this.activeCustomUis.get(id);
    if (!custom || typeof data !== "string") return;
    if (this.getExtensionUiSnapshot().requests.at(-1)?.id !== id) throw new Error("This panel is not active");
    try {
      custom.component.handleInput?.(data);
      if (this.activeCustomUis.has(id)) this.emitCustomUiRender(id, custom);
    } catch (error) {
      this.closeCustomUi(id, undefined);
      this.emit({
        type: "extension_error",
        extensionPath: `custom-ui:${id}`,
        event: "custom_ui_input",
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private requestExtensionCustomUi<T>(
    factory: unknown,
    options?: unknown,
  ): Promise<T> {
    if (!this._alive || typeof factory !== "function") return Promise.resolve(undefined as T);

    const id = randomUUID();
    this.uiOrder.set(id, ++this.nextUiOrder);
    const width = this.getCustomUiWidth(options);

    return new Promise<T>((resolve) => {
      let completed = false;
      const tui = {
        requestRender: () => {
          const custom = this.activeCustomUis.get(id);
          if (custom) this.emitCustomUiRender(id, custom);
        },
      };
      const finish = (value: T) => {
        if (completed) return;
        completed = true;
        this.pendingCustomFinishes.delete(id);
        this.uiOrder.delete(id);
        resolve(value);
      };
      this.pendingCustomFinishes.set(id, () => finish(undefined as T));
      const done = (value: T) => {
        if (this.activeCustomUis.has(id)) {
          this.closeCustomUi(id, value);
        } else {
          finish(value);
        }
      };

      Promise.resolve()
        .then(() => factory(tui, this.plainTextTheme, CUSTOM_UI_KEYBINDINGS, done))
        .then((component) => {
          if (completed) {
            try {
              (component as CustomUiComponent | undefined)?.dispose?.();
            } catch {
              // Ignore dispose errors from a component completed before mounting.
            }
            return;
          }
          if (!component || typeof component !== "object" || typeof (component as CustomUiComponent).render !== "function") {
            finish(undefined as T);
            return;
          }
          const custom: ActiveCustomUi = {
            component: component as CustomUiComponent,
            width,
            resolve: (value) => finish(value as T),
            settled: false,
          };
          this.activeCustomUis.set(id, custom);
          this.emitCustomUiRender(id, custom);
        })
        .catch((error) => {
          if (completed) return;
          this.emit({
            type: "extension_error",
            extensionPath: `custom-ui:${id}`,
            event: "custom_ui",
            error: error instanceof Error ? error.message : String(error),
          });
          finish(undefined as T);
        });
    });
  }

  private requestExtensionUi<T>(
    request: ExtensionUiRequestBody,
    defaultValue: T,
    parseResponse: (response: ExtensionUiResponse) => T,
    timeout?: number,
    signal?: AbortSignal,
  ): Promise<T> {
    if (!this._alive || signal?.aborted) return Promise.resolve(defaultValue);

    const id = randomUUID();
    this.uiOrder.set(id, ++this.nextUiOrder);
    const fullRequest = {
      type: "extension_ui_request",
      id,
      ...request,
      ...(timeout ? { timeout, expiresAt: Date.now() + timeout } : {}),
    };

    return new Promise((resolve) => {
      let settled = false;
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      const cleanup = () => {
        if (timeoutId) clearTimeout(timeoutId);
        signal?.removeEventListener("abort", onAbort);
        this.pendingUiRequests.delete(id);
        this.pendingUiResponses.delete(id);
        this.uiOrder.delete(id);
      };
      const settle = (value: T) => {
        if (settled) return;
        settled = true;
        cleanup();
        this.publishExtensionUi();
        resolve(value);
      };
      const onAbort = () => settle(defaultValue);

      if (timeout) timeoutId = setTimeout(() => settle(defaultValue), timeout);
      signal?.addEventListener("abort", onAbort, { once: true });

      this.pendingUiRequests.set(id, fullRequest as AgentEvent);
      this.pendingUiResponses.set(id, {
        resolve: (response) => settle(parseResponse(response)),
        cancel: () => settle(defaultValue),
      });
      this.publishExtensionUi();
      this.emit(fullRequest as AgentEvent);
    });
  }

  private createExtensionUiContext(): ExtensionUiContextLike {
    return {
      select: (title, options, opts) => this.requestExtensionUi(
        { method: "select", title, options, ...(opts?.timeout ? { timeout: opts.timeout } : {}) },
        undefined,
        (response) => "value" in response ? response.value : undefined,
        opts?.timeout,
        opts?.signal,
      ),
      confirm: (title, message, opts) => this.requestExtensionUi(
        { method: "confirm", title, message, ...(opts?.timeout ? { timeout: opts.timeout } : {}) },
        false,
        (response) => "confirmed" in response ? response.confirmed : false,
        opts?.timeout,
        opts?.signal,
      ),
      input: (title, placeholder, opts) => this.requestExtensionUi(
        { method: "input", title, ...(placeholder !== undefined ? { placeholder } : {}), ...(opts?.timeout ? { timeout: opts.timeout } : {}) },
        undefined,
        (response) => "value" in response ? response.value : undefined,
        opts?.timeout,
        opts?.signal,
      ),
      editor: (title, prefill, opts) => this.requestExtensionUi(
        { method: "editor", title, ...(prefill !== undefined ? { prefill } : {}), ...(opts?.timeout ? { timeout: opts.timeout } : {}) },
        undefined,
        (response) => "value" in response ? response.value : undefined,
        opts?.timeout,
        opts?.signal,
      ),
      notify: (message, type) => {
        this.emit({
          type: "extension_ui_request",
          id: randomUUID(),
          method: "notify",
          message,
          notifyType: type,
        } as ExtensionUiRequest as AgentEvent);
      },
      onTerminalInput: () => () => {},
      setStatus: (key, text) => {
        if(this.child && key==="pi-automode") this.child.guards.autoStatus=!/\bOFF\b/.test(text??"");
        if (text === undefined) this.extensionStatuses.delete(key);
        else this.extensionStatuses.set(key, text);
        this.emit({
          type: "extension_ui_request",
          id: randomUUID(),
          method: "setStatus",
          statusKey: key,
          statusText: text,
        } as ExtensionUiRequest as AgentEvent);
      },
      setWorkingMessage: () => {},
      setWorkingVisible: () => {},
      setWorkingIndicator: () => {},
      setHiddenThinkingLabel: () => {},
      setWidget: (key, content, options) => {
        let lines: string[] | undefined;
        if (content === undefined) {
          this.extensionWidgets.delete(key);
        } else if (Array.isArray(content)) {
          lines = content;
          this.extensionWidgets.set(key, {
            key,
            lines,
            placement: options?.placement ?? "aboveEditor",
          });
        } else if (key === EXTENSION_STATUSLINE_WIDGET_KEY) {
          // The shared pi-plugins statusline is a TUI component factory. It
          // cannot cross SSE as a function, so render its text once using the
          // same plain theme used by the rest of the RPC UI bridge.
          const rendered = renderStatuslineWidget(content, this.plainTextTheme);
          if (!rendered) {
            this.extensionWidgets.delete(key);
            this.emit({
              type: "extension_ui_request",
              id: randomUUID(),
              method: "setWidget",
              widgetKey: key,
            } as ExtensionUiRequest as AgentEvent);
            return;
          }
          lines = rendered;
          this.extensionWidgets.set(key, {
            key,
            lines,
            placement: options?.placement ?? "aboveEditor",
          });
        } else {
          // Arbitrary TUI factories are not serializable in the browser
          // protocol. String-array widgets remain supported as before.
          return;
        }
        this.emit({
          type: "extension_ui_request",
          id: randomUUID(),
          method: "setWidget",
          widgetKey: key,
          ...(lines ? { widgetLines: lines } : {}),
          ...(options?.placement ? { widgetPlacement: options.placement } : {}),
        } as ExtensionUiRequest as AgentEvent);
      },
      setFooter: () => {},
      setHeader: () => {},
      setTitle: (title) => {
        this.hasExtensionTitle = true;
        this.extensionTitle = title;
        this.emit({
          type: "extension_ui_request",
          id: randomUUID(),
          method: "setTitle",
          title,
        } as ExtensionUiRequest as AgentEvent);
      },
      custom: <T = unknown>(factory: unknown, options?: unknown) => this.requestExtensionCustomUi<T>(factory, options),
      pasteToEditor: (text) => {
        this.emit({
          type: "extension_ui_request",
          id: randomUUID(),
          method: "set_editor_text",
          text,
        } as ExtensionUiRequest as AgentEvent);
      },
      setEditorText: (text) => {
        this.emit({
          type: "extension_ui_request",
          id: randomUUID(),
          method: "set_editor_text",
          text,
        } as ExtensionUiRequest as AgentEvent);
      },
      getEditorText: () => "",
      addAutocompleteProvider: () => {},
      setEditorComponent: () => {},
      getEditorComponent: () => undefined,
      theme: this.plainTextTheme,
      getAllThemes: () => [],
      getTheme: () => undefined,
      setTheme: () => ({ success: false, error: "Theme switching is not supported in pivot-ui extension UI yet" }),
      getToolsExpanded: () => false,
      setToolsExpanded: () => {},
    };
  }

  private createExtensionCommandContextActions(): ExtensionCommandContextActionsLike {
    return {
      waitForIdle: async () => {
        const agent = this.inner.agent as { waitForIdle?: () => Promise<void> };
        await agent.waitForIdle?.();
      },
      newSession: async () => ({ cancelled: true }),
      fork: async () => ({ cancelled: true }),
      navigateTree: async (targetId, options) => {
        if (this.child) return { cancelled: true };
        const result = await this.inner.navigateTree(targetId, { summarize: options?.summarize });
        return { cancelled: result.cancelled };
      },
      switchSession: async () => ({ cancelled: true }),
      reload: () => this.reloadResources(true),
    };
  }
}

// ============================================================================
// Session registry
// ============================================================================

type SessionStart = { session: AgentSessionWrapper; realSessionId: string; catalogChanged?: boolean };
type RpcSessionStatusListener = (runningSessionIds: string[], errorSessionIds: string[]) => void;

declare global {
  var __piStopping: boolean | undefined;
  var __piSessions: Map<string, AgentSessionWrapper> | undefined;
  var __piStartLocks: Map<string, Promise<SessionStart>> | undefined;
  var __piErrorSessionIds: Set<string> | undefined;
  var __piRunningListeners: Set<RpcSessionStatusListener> | undefined;
}

function getRegistry(): Map<string, AgentSessionWrapper> {
  if (!globalThis.__piSessions) {
    globalThis.__piSessions = new Map();
    // Pending extension interactions cannot survive a server process restart.
    try {
      for (const [id, status] of Object.entries(readUnreadSnapshot().unreadSessions)) {
        if (status === "waiting") setUnreadSession(id, null, "waiting");
      }
    } catch (error) { console.error("[pivot-ui] failed to reconcile unread state:", error); }
    const cleanup = () => {
      globalThis.__piStopping = true;
      globalThis.__piSessions?.forEach((s) => s.destroy());
    };
    process.once("SIGINT", cleanup);
    process.once("SIGTERM", cleanup);
  }
  return globalThis.__piSessions;
}

function getLocks(): Map<string, Promise<SessionStart>> {
  if (!globalThis.__piStartLocks) globalThis.__piStartLocks = new Map();
  return globalThis.__piStartLocks;
}

export function retireChildProfiles() {
  for(const w of getRegistry().values())w.retireChildProfile?.();
}
export function childStarting(id:string){return getLocks().has(id)||busyChild(id);}
export function getRpcSession(sessionId: string): AgentSessionWrapper | undefined {
  return getRegistry().get(sessionId);
}

/** Read existing registries only; opening Tools must not create a session or connect MCP. */
export function getToolManagementSession(cwd: string, preferredId?: string): AgentSessionWrapper | undefined {
  const matches = (session: AgentSessionWrapper) => session.isAlive() && workspaceKey(session.inner.sessionManager.getCwd()) === workspaceKey(cwd);
  const preferred = preferredId ? globalThis.__piSessions?.get(preferredId) : undefined;
  // Runtime facts must belong to the explicitly selected session, never a same-cwd sibling.
  return preferred && matches(preferred) ? preferred : undefined;
}

/** Read existing sessions only; polling Pack status must never create an AgentSession. */
export function getWorkspacePackApplication(cwd: string): "applied" | "pending" | "failed" {
  let application: "applied" | "pending" = "applied";
  for (const session of globalThis.__piSessions?.values() ?? []) {
    if (!session.isAlive() || workspaceKey(session.inner.sessionManager.getCwd()) !== workspaceKey(cwd)) continue;
    const state = session.getExtensionApplicationState().state;
    if (state === "failed") return "failed";
    if (state !== "applied") application = "pending";
  }
  return application;
}

export function getRunningRpcSessionIds(): string[] {
  // A child starts before its RPC wrapper is registered.
  const ids = new Set(activeChildIds());
  for (const [sessionId, session] of getRegistry()) {
    if (session.isRunning()) ids.add(session.sessionId || sessionId);
  }
  return [...ids];
}

function getErrorSessionIdStore(): Set<string> {
  if (!globalThis.__piErrorSessionIds) globalThis.__piErrorSessionIds = new Set();
  return globalThis.__piErrorSessionIds;
}

export function getErrorRpcSessionIds(): string[] {
  return [...getErrorSessionIdStore()];
}

export function markRpcSessionError(sessionId: string): void {
  if (!sessionId || getErrorSessionIdStore().has(sessionId)) return;
  getErrorSessionIdStore().add(sessionId);
  notifyRunningChange();
}

export function clearRpcSessionError(sessionId: string): void {
  if (!getErrorSessionIdStore().delete(sessionId)) return;
  notifyRunningChange();
}

// ----------------------------------------------------------------------------
// Running-status broadcaster
//
// Pushes the current set of running session ids to subscribers whenever any
// session's running state may have changed. This lets the sidebar receive live
// updates over SSE instead of polling. Listeners live on globalThis so they
// survive Next.js hot-reload.
// ----------------------------------------------------------------------------

function getRunningListeners(): Set<RpcSessionStatusListener> {
  if (!globalThis.__piRunningListeners) globalThis.__piRunningListeners = new Set();
  return globalThis.__piRunningListeners;
}

/** Subscribe to running/error session changes. Returns an unsubscribe function. */
export function subscribeRunningSessions(listener: RpcSessionStatusListener): () => void {
  const listeners = getRunningListeners();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

let lastSessionStatusSnapshot = "";

/**
 * Recompute running/error session ids and, if either set changed since the
 * last notification, broadcast them to subscribers. Cheap to call often.
 */
export function notifyRunningChange(force=false): void {
  const runningSessionIds = getRunningRpcSessionIds();
  const errorSessionIds = getErrorRpcSessionIds();
  const snapshot = JSON.stringify({
    runningSessionIds: [...runningSessionIds].sort(),
    errorSessionIds: [...errorSessionIds].sort(),
  });
  if (!force && snapshot === lastSessionStatusSnapshot) return;
  lastSessionStatusSnapshot = snapshot;
  for (const listener of getRunningListeners()) {
    try { listener(runningSessionIds, errorSessionIds); } catch { /* ignore listener errors */ }
  }
}

function requireWorkingDirectory(cwd: string) {
  if (sessionDirectoryMissing(cwd)) {
    throw new MissingWorkingDirectoryError(`Session working directory no longer exists: ${cwd}`);
  }
}

/**
 * Get or create an AgentSession for the given session.
 * For new sessions (sessionFile === ""), pi generates its own id.
 * Legacy toolNames/preset arguments are accepted but ignored until presets are redesigned.
 */
export async function startRpcSession(
  sessionId: string,
  sessionFile: string,
  cwd: string,
  toolNames?: string[],
  toolPreset?: ToolPreset,
  requestedModel?: { provider: string; modelId: string },
  preparedManager?: SessionManager,
): Promise<SessionStart> {
  const registry = getRegistry();
  const locks = getLocks();

  if (globalThis.__piStopping) throw new Error("Agent runtime is shutting down");
  const existing = registry.get(sessionId);
  if (existing?.isAlive()) {
    if (!existing.isRunning()) {
      // globalThis can retain pre-change wrappers across development hot reload.
      const legacy = existing as AgentSessionWrapper & { setForceEmptySystemPrompt?: (force: boolean) => void };
      legacy.setForceEmptySystemPrompt?.(false);
      activateAllSessionTools(existing.inner);
    }
    return { session: existing, realSessionId: sessionId };
  }

  const inflight = locks.get(sessionId);
  if (inflight) return inflight;

  const starting = (async () => {
    if (existing) await existing.destroyAndWait();
    requireWorkingDirectory(cwd);
    // Initialize the legacy SDK singleton once, never from browser appearance.
    const themeState = globalThis as typeof globalThis & { __pivotSdkThemeInitialized?: boolean };
    if (!themeState.__pivotSdkThemeInitialized) {
      initTheme(undefined, false);
      themeState.__pivotSdkThemeInitialized = true;
    }
    const agentDir = getAgentDir();

    const sessionManager = preparedManager ?? (sessionFile
      ? SessionManager.open(sessionFile, dirname(sessionFile))
      : SessionManager.create(cwd, undefined));
    const identity=childIdentity(sessionManager.getEntries()[0],sessionManager.getSessionId());
    const snapshot=identity?roleSnapshot(sessionManager):undefined;
    const profile=snapshot?await childProfile(cwd,snapshot):undefined;
    if(profile){
      const [provider,...rest]=profile.role.model.split("/");
      requestedModel={provider,modelId:rest.join("/")};
    }

    // Keep the full registry and ignore historical Pivot preset metadata.
    // Build services first so extension-registered providers are available
    // before the SDK restores the saved model from the session file.
    const savedModel = sessionManager.buildSessionContext().model;
    const legacyAzure = savedModel?.provider === LEGACY_AZURE_PROVIDER;
    // Offline workspaces catch up before any project resources are loaded. Failures remain retryable.
    try { await reconcileWorkspacePackMcp(cwd); }
    catch (error) { console.warn("[packs] MCP synchronization deferred", cwd, String(error)); }
    const initialPackRevision = readWorkspaceState({ cwd }).revision;
    const httpRevision = httpSettingsRevision();
    const child=profile?await childServices(cwd,profile):undefined;
    const services = child?.services ?? await createPivotAgentSessionServices({ cwd, agentDir }, legacyAzure || requestedModel?.provider === LEGACY_AZURE_PROVIDER);
    let catalogChanged = false;
    let wrapper: AgentSessionWrapper;
    let created: AgentSessionLike | undefined;
    let releaseTransport: (() => void) | undefined;
    try {
      // Report the configuration failure without echoing SDK parser details.
      const configWarning = services.modelRuntime.getError() ? "Invalid models.json configuration." : undefined;
      let scopedDefault: typeof requestedModel;
      // Direct API callers and failed picker loads may not supply a resolved scope.
      const settings = services.settingsManager;
      const patterns = settings.getEnabledModels();
      if (!requestedModel && !sessionFile && patterns?.length) {
        const scope = await resolveEnabledModels(services.modelRuntime, patterns, true);
        const scoped = scope.models.find(m => m.provider === settings.getDefaultProvider() && m.id === settings.getDefaultModel())
          ?? scope.models[0];
        if (scoped) scopedDefault = { provider: scoped.provider, modelId: scoped.id };
      }
      const desired = requestedModel ?? (legacyAzure ? savedModel : scopedDefault);
      const startupModel = desired ? services.modelRuntime.getModel(desired.provider, desired.modelId) : undefined;
      if (desired && (!startupModel || !services.modelRuntime.getAvailableSnapshot().some(
        (model) => model.provider === desired.provider && model.id === desired.modelId,
      ))) {
        if (configWarning) throw new Error(configWarning);
        if (!legacyAzure || requestedModel) throw new Error(`Model unavailable: ${desired.provider}/${desired.modelId}`);
        throw new Error("Saved Azure model could not be restored. Configure its credentials/model before continuing.");
      }
      const beforeSelection = services.modelRuntime.getAvailableSnapshot();
      const { session: inner, modelFallbackMessage } = await createAgentSessionFromServices({
        services,
        sessionManager,
        model: startupModel,
        customTools:child?[inbox(sessionManager)]:parentTools(sessionManager),
        ...(profile?{thinkingLevel:profile.role.thinkingLevel==="auto"?undefined:profile.role.thinkingLevel}:{}),
      });
      created = inner;
      const selectedCatalog = inner.modelRuntime.getAvailableSnapshot();
      catalogChanged = beforeSelection.length !== selectedCatalog.length
        || beforeSelection.some((model, i) => model !== selectedCatalog[i]);
      if (catalogChanged) invalidateModelsCache({ catalogChanged: false });
      if(profile && profile.role.thinkingLevel!=="auto" && inner.thinkingLevel!==profile.role.thinkingLevel) {
        throw Error("Unsupported role thinking level: "+profile.role.thinkingLevel);
      }
      // Never silently continue an old Azure conversation on a fallback provider/model.
      if (legacyAzure && !requestedModel && (inner.model?.provider !== savedModel.provider || inner.model?.id !== savedModel.modelId)) {
        throw new Error("Saved Azure model could not be restored. Configure its credentials/model before continuing.");
      }

      // Pi 1.3 restores transcript tools first; Pivot policy remains authoritative.
      // Keep restored indirect tools active only while their owner/exposure rules allow it.
      activateAllSessionTools(inner);

      // New sessions retain pi's deferred persistence until a conversation starts.
      releaseTransport = bindModelHttpTransport(inner.modelRuntime, inner.settingsManager);
      const defaultUnavailable = !desired && !savedModel && settings.getDefaultProvider() && settings.getDefaultModel()
        && (inner.model?.provider !== settings.getDefaultProvider() || inner.model?.id !== settings.getDefaultModel());
      const fallback = (modelFallbackMessage || defaultUnavailable) && (inner.model
        ? `Could not restore the model or refresh its catalog. Using ${inner.model.provider}/${inner.model.id}.`
        : "No model available. Check your model configuration and credentials.");
      const warning = [configWarning, fallback].filter(Boolean).join(" ");
      wrapper = new AgentSessionWrapper(inner, initialPackRevision, warning || undefined, httpRevision, releaseTransport, child);
    } catch (error) {
      try { created?.dispose(); }
      finally {
        releaseTransport?.();
        await services.modelRuntime.dispose();
      }
      throw error;
    }
    const inner = wrapper.inner;
    try {
      if (globalThis.__piStopping) throw new Error("Agent runtime is shutting down");
      wrapper.start();

      const realSessionId = inner.sessionId as string;
      const realSessionFile = inner.sessionFile as string | undefined;
      if (realSessionFile && existsSync(realSessionFile)) cacheSessionPath(realSessionId, realSessionFile);

      wrapper.onDestroy(() => {registry.delete(realSessionId);if(child)notifyRunningChange(true);});
      registry.set(realSessionId, wrapper);
      if(child)notifyRunningChange(true);
      wrapper.beginExtensionBinding();

      return { session: wrapper, realSessionId, catalogChanged };
    } catch (error) {
      await wrapper.destroyAndWait();
      throw error;
    }
  })().finally(() => locks.delete(sessionId));

  locks.set(sessionId, starting);
  return starting;
}
