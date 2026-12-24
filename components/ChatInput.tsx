"use client";

import { ZoomableImage } from "./ZoomableImage";

import React, { useRef, useState, useCallback, useEffect, useLayoutEffect, useMemo, useImperativeHandle, forwardRef, KeyboardEvent } from "react";
import type { BuiltinSlashCommandResult, CompactResultInfo, QueuedMessages, SlashCommandInfo } from "@/hooks/useAgentSession";
import type { SlashArgumentCompletion } from "@/lib/pi-types";
import type { EnterBehavior } from "@/lib/preferences-types";
import { usePreferences } from "@/lib/preferences-context";
import { modelVisibilityKey } from "@/lib/model-visibility";
import { buildAmbiguousModelProviders } from "@/lib/model-display";
import { ModelLabel } from "./ModelLabel";
import { ModelLabel as SourceLabel, ModelSearch } from "./PiModelControls";
import { searchModels, type ModelMetadata } from "@/lib/model-search";
import { clearDraft, getDraft, setDraft, type ChatDraftAttachment } from "@/lib/draft-store";
import {
  buildEntriesFromFiles, buildAtInsertText, fileCompletionAt, filterFileEntries,
  type FileCompletion, type FileIndexEntry,
} from "@/lib/file-fuzzy";
import { FolderIcon, getFileIcon } from "./FileIcons";
import { DEFAULT_MAX_ATTACHMENT_BYTES, formatBytes, type ChatAttachment } from "@/lib/types";
import { useIsMobile } from "@/hooks/useIsMobile";
import type { ModelPickerEntry, RoutedModel, SelectedModel } from "@/lib/session-models";
import { useI18n } from "@/lib/i18n";
import { prioritizeChatModels } from "@/lib/chat-models";
import { WorktreeSwitcher } from "./WorktreeSwitcher";
import { ChatPackSelector } from "./ChatPackSelector";
import { ModelCatalogRefreshNotice } from "./ModelCatalogRefreshNotice";
import { ModelScopeNotice } from "./ModelScopeNotice";
import type { ModelScopeDiagnosticDto } from "@/lib/models-cache";
import type { ModelCatalogRefreshStatus } from "@/lib/model-refresh-types";
import { AlertCircle, ArrowRight, Check, CornerUpLeft, CornerUpRight, Cpu, File as FileIcon, Lightbulb, Loader2, Paperclip, RefreshCw, SendHorizontal, Square, Volume2, VolumeX, X } from "lucide-react";

export interface Props {
  onSend: (message: string, attachments?: ChatAttachment[]) => Promise<boolean> | boolean | void;
  onAbort: () => void;
  onInputActivity?: () => void;
  onSteer?: (message: string, attachments?: ChatAttachment[]) => boolean | void | Promise<boolean | void>;
  onFollowUp?: (message: string, attachments?: ChatAttachment[]) => boolean | void | Promise<boolean | void>;
  onPromptWithStreamingBehavior?: (message: string, behavior: "steer" | "followUp", attachments?: ChatAttachment[]) => boolean | void | Promise<boolean | void>;
  isStreaming: boolean;
  isInputSending?: boolean;
  missingCwd?: boolean;
  isModelSelectionPending?: boolean;
  modelDefaultsPending?: boolean;
  catalogLoading?: boolean;
  /** Keep draft/upload state mounted while an extension owns the composer slot. */
  suspended?: boolean;
  model?: SelectedModel | null;
  routedModel?: RoutedModel | null;
  selectionNotice?: "unknown" | "missing" | null;
  isAutoModelSelection?: boolean;
  modelNames?: Record<string, string>;
  modelList?: ModelPickerEntry[];
  onModelChange?: (provider: string, modelId: string) => void;
  onRefreshModels?: (force?: boolean) => Promise<boolean>;
  modelsRefreshing?: boolean;
  modelsRefreshError?: string | null;
  modelCatalogError?: string | null;
  modelScopeDiagnostics?: ModelScopeDiagnosticDto[];
  openRouterCatalog?: ModelCatalogRefreshStatus | null;
  isCompacting?: boolean;
  compactResult?: CompactResultInfo | null;
  thinkingLevel?: "auto" | "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
  onThinkingLevelChange?: (level: "auto" | "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max") => void;
  availableThinkingLevels?: string[] | null;
  thinkingLevelMap?: Record<string, string | null> | null;
  retryInfo?: { attempt: number; maxAttempts: number; errorMessage?: string } | null;
  errorNotice?: { message: string } | null;
  onDismissError?: () => void;
  queuedMessages?: QueuedMessages | null;
  onRecallQueue?: () => void;
  onToggleQueuedMessage?: (mode: "steer" | "followUp", index: number, text: string) => void | Promise<void>;
  enterBehavior?: EnterBehavior;
  slashCommands?: SlashCommandInfo[];
  slashCommandsLoading?: boolean;
  slashCommandsError?: string | null;
  slashEmptyMessage?: string;
  onLoadSlashCommands?: () => Promise<SlashCommandInfo[]> | SlashCommandInfo[];
  onLoadSlashArgumentCompletions?: (name: string, prefix: string) => Promise<SlashArgumentCompletion[]>;
  builtinSlashCommands?: readonly BuiltinSlashCommandName[];
  onBuiltinCommand?: (message: string) => Promise<BuiltinSlashCommandResult>;
  soundEnabled?: boolean;
  onSoundToggle?: () => void;
  onAudioUnlock?: () => void;
  /** Surface attachment errors (e.g. file too large) as notices in the chat. */
  onNotice?: (message: string, type?: "info" | "success" | "warning" | "error") => void;
  draftKey?: string;
  /** Session working directory — enables the @ file autocomplete menu */
  cwd?: string | null;
  /** Starts a new chat in the selected worktree. */
  onCwdChange?: (cwd: string, projectRoot: string) => void;
  packsRefreshKey?: number;
  onPacksChanged?: () => void;
}

interface ModelOption extends ModelMetadata {
  provider: string;
  modelId: string;
  name: string;
  virtual?: boolean;
}

export interface ChatInputHandle {
  insertText: (text: string) => void;
  insertIfEmpty: (text: string) => void;
  prependText: (text: string) => void;
  addFiles: (files: File[]) => void;
  /** Clears the composer and its current draft. */
  clearInput: () => void;
  /** Preserve edits while a new chat acquires its real session id. */
  promoteDraft?: (draftKey: string) => void;
  /** @deprecated use addFiles — accepts any file, not just images */
  addImages: (files: File[]) => void;
}

// Hold the field's layout height during measurement so the chat viewport
// cannot briefly grow and clamp its bottom scroll position.
function resizeComposerTextarea(textarea: HTMLTextAreaElement): void {
  const field = textarea.parentElement;
  const previousMinHeight = field?.style.minHeight ?? "";
  if (field) field.style.minHeight = getComputedStyle(field).height;
  try {
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`;
  } finally {
    if (field) field.style.minHeight = previousMinHeight;
  }
}

const COMPOSITION_END_ENTER_GRACE_MS = 100;
const DRAFT_SAVE_DEBOUNCE_MS = 500;
const MODEL_OPTION_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function compareModelOptions(a: ModelOption, b: ModelOption): number {
  return MODEL_OPTION_COLLATOR.compare(a.name || a.modelId, b.name || b.modelId)
    || MODEL_OPTION_COLLATOR.compare(a.provider, b.provider)
    || MODEL_OPTION_COLLATOR.compare(a.modelId, b.modelId);
}

const THINKING_LEVELS = ["auto", "off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
const THINKING_LEVEL_DESC: Record<typeof THINKING_LEVELS[number], string> = {
  auto: "Use pi default",
  off: "Reasoning off",
  minimal: "Minimal reasoning",
  low: "Low reasoning",
  medium: "Medium reasoning",
  high: "High reasoning",
  xhigh: "Extra-high reasoning",
  max: "Max reasoning",
};

function formatTokenCount(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`;
  return tokens.toLocaleString();
}

export type BuiltinSlashCommandName = "compact" | "reload" | "name" | "session" | "copy";

type SlashCommandPaletteItem = (SlashCommandInfo | {
  name: BuiltinSlashCommandName;
  description: string;
  source: "builtin";
}) & { argumentCompletion?: SlashArgumentCompletion };

type SlashCommandSource = SlashCommandPaletteItem["source"];

const BUILTIN_SLASH_COMMANDS: SlashCommandPaletteItem[] = [
  { name: "compact", description: "Compress context, optionally with instructions", source: "builtin" },
  { name: "reload", description: "Reload extensions, skills, prompts, and tools", source: "builtin" },
  { name: "name", description: "Set the session display name", source: "builtin" },
  { name: "session", description: "Show session message, token, and cost stats", source: "builtin" },
  { name: "copy", description: "Copy the last assistant message", source: "builtin" },
];

const SLASH_SOURCES: SlashCommandSource[] = ["builtin", "extension", "prompt", "skill"];

const SLASH_SOURCE_GROUP_LABEL: Record<SlashCommandSource, string> = {
  builtin: "Built-in",
  extension: "Extensions",
  prompt: "Prompts",
  skill: "Skills",
};

const SLASH_SOURCE_ORDER: Record<SlashCommandSource, number> = {
  builtin: 0,
  extension: 1,
  prompt: 2,
  skill: 3,
};

function slashMatchRank(command: SlashCommandPaletteItem, query: string): number {
  const name = command.name.toLowerCase();
  const description = command.description?.toLowerCase() ?? "";
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  if (name.includes(query)) return 2;
  if (description.includes(query)) return 3;
  return 4;
}

function attachmentToDraft(attachment: ChatAttachment): ChatDraftAttachment {
  // Only persisted, ready attachments go into drafts (uploading/error ones
  // are transient and would be restored without their source File).
  if (attachment.status !== "ready" || !attachment.savedPath) {
    return { name: attachment.name, size: attachment.size, mimeType: attachment.mimeType, savedPath: undefined };
  }
  return {
    name: attachment.name,
    size: attachment.size,
    mimeType: attachment.mimeType,
    savedPath: attachment.savedPath,
  };
}

function draftToAttachment(draft: ChatDraftAttachment): ChatAttachment {
  return {
    id: crypto.randomUUID(),
    name: draft.name,
    size: draft.size,
    mimeType: draft.mimeType,
    status: "ready",
    savedPath: draft.savedPath,
  };
}

function revokeAttachmentPreview(attachment: ChatAttachment): void {
  if (attachment.previewUrl && attachment.previewUrl.startsWith("blob:")) {
    URL.revokeObjectURL(attachment.previewUrl);
  }
}

function QueuedMessageRow({ kind, text, onToggle }: { kind: "steer" | "follow-up"; text: string; onToggle?: () => void }) {
  const { t } = useI18n();
  const switchTitle = kind === "steer" ? t("chat.switchToFollowUp") : t("chat.switchToSteer");
  return (
    <div
      title={text}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "3px 10px",
        fontSize: 12,
        color: "var(--text-muted)",
        minWidth: 0,
      }}
    >
      <button
        type="button"
        onClick={() => onToggle?.()}
        disabled={!onToggle}
        title={switchTitle}
        aria-label={switchTitle}
        style={{
          flexShrink: 0,
          fontSize: 10,
          fontFamily: "var(--font-mono)",
          padding: "1px 7px",
          borderRadius: 999,
          border: `1px solid ${kind === "steer" ? "color-mix(in srgb, var(--accent) 45%, transparent)" : "var(--border)"}`,
          color: kind === "steer" ? "var(--accent)" : "var(--text-dim)",
          background: "transparent",
          cursor: onToggle ? "pointer" : "default",
        }}
      >
        {kind}
      </button>
      <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{text}</span>
    </div>
  );
}

export const ChatInput = forwardRef<ChatInputHandle, Props>(function ChatInput({
  onSend, onAbort, onInputActivity, onSteer, onFollowUp, isStreaming, isInputSending = false, missingCwd = false, isModelSelectionPending = false, modelDefaultsPending = false, catalogLoading = false, suspended = false, model, isAutoModelSelection, modelNames, modelList, onModelChange,
  isCompacting, compactResult, routedModel, selectionNotice,
  onRefreshModels, modelsRefreshing = false, modelsRefreshError, modelCatalogError, modelScopeDiagnostics = [], openRouterCatalog,
  thinkingLevel, onThinkingLevelChange, availableThinkingLevels, thinkingLevelMap,
  retryInfo, errorNotice, onDismissError, queuedMessages, onRecallQueue, onToggleQueuedMessage, enterBehavior = "followUp",
  slashCommands, slashCommandsLoading, slashCommandsError, slashEmptyMessage, onLoadSlashCommands, onLoadSlashArgumentCompletions,
  builtinSlashCommands, onBuiltinCommand,
  soundEnabled, onSoundToggle, onAudioUnlock,
  onPromptWithStreamingBehavior,
  onNotice,
  draftKey,
  cwd,
  onCwdChange,
  packsRefreshKey,
  onPacksChanged,
}: Props, ref) {
  const isMobile = useIsMobile();
  const { t } = useI18n();
  const { preferences } = usePreferences();
  const modelPickerDisabled = missingCwd || isStreaming || isInputSending || isModelSelectionPending;
  const modelControlsDisabled = modelPickerDisabled || modelDefaultsPending;
  const [value, setValue] = useState(() => (draftKey ? getDraft(draftKey)?.value ?? "" : ""));
  const [modelDropdownOpen, setModelDropdownOpen] = useState(false);
  const [modelQuery, setModelQuery] = useState("");
  const [modelDropdownRect, setModelDropdownRect] = useState<{ top: number; left: number; width: number } | null>(null);
  const hasOpenRouterCatalog = !!openRouterCatalog;
  useEffect(() => {
    if (modelDropdownOpen && hasOpenRouterCatalog) void onRefreshModels?.(false);
  }, [modelDropdownOpen, hasOpenRouterCatalog, onRefreshModels]);
  const [thinkingDropdownOpen, setThinkingDropdownOpen] = useState(false);
  const [controlsMenuOpen, setControlsMenuOpen] = useState(false);
  const [attachments, setAttachments] = useState<ChatAttachment[]>(() => (
    draftKey ? getDraft(draftKey)?.attachments.map(draftToAttachment) ?? [] : []
  ));
  const [maxAttachmentBytes, setMaxAttachmentBytes] = useState(DEFAULT_MAX_ATTACHMENT_BYTES);
  const [slashInteractive, setSlashInteractive] = useState(false);
  const [slashMenuOpen, setSlashMenuOpen] = useState(false);
  const [slashActiveIndex, setSlashActiveIndex] = useState(0);
  const [slashArgumentResult, setSlashArgumentResult] = useState<{
    input: string; draftKey?: string; cwd?: string | null;
    items: SlashArgumentCompletion[]; error?: boolean;
  } | null>(null);
  const [atQuery, setAtQuery] = useState<FileCompletion | null>(null);
  const [atMenuOpen, setAtMenuOpen] = useState(false);
  const [atActiveIndex, setAtActiveIndex] = useState(0);
  const [fileIndex, setFileIndex] = useState<{ cwd: string; entries: FileIndexEntry[]; truncated: boolean } | null>(null);
  const [fileIndexLoading, setFileIndexLoading] = useState(false);
  const [atServerResult, setAtServerResult] = useState<{ cwd: string; query: string; matches: FileIndexEntry[] } | null>(null);

  const shellRef = useRef<HTMLDivElement>(null);
  const suspendedRef = useRef(suspended);
  suspendedRef.current = suspended;
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const modelDropdownPanelRef = useRef<HTMLDivElement>(null);
  const thinkingDropdownRef = useRef<HTMLDivElement>(null);
  const controlsMenuRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isComposingRef = useRef(false);
  const lastCompositionEndAtRef = useRef(0);
  const slashCommandsRequestedRef = useRef(false);
  const slashAcceptedValueRef = useRef<string | null>(null);
  const slashItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const atItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const fileIndexMetaRef = useRef<{ cwd: string; fetchedAt: number } | null>(null);
  const fileIndexFetchingRef = useRef<AbortController | null>(null);
  const draftKeyRef = useRef(draftKey);
  const valueRef = useRef(value);
  const composerSendRef = useRef(false);
  const submittedInputRef = useRef<{ value: string; attachments: ChatAttachment[]; draftKey?: string } | null>(null);
  const attachmentsRef = useRef(attachments);
  const clearInputRef = useRef<(() => void) | null>(null);
  valueRef.current = value;
  attachmentsRef.current = attachments;

  // Capture focus before hiding; keep the same DOM and all upload/draft state alive.
  useLayoutEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    if (suspended) {
      const active = document.activeElement;
      restoreFocusRef.current = active instanceof HTMLElement && shell.contains(active) ? active : null;
      shell.hidden = true;
      shell.inert = true;
      shell.setAttribute("aria-hidden", "true");
      setModelDropdownOpen(false);
      setThinkingDropdownOpen(false);
      setControlsMenuOpen(false);
      setSlashMenuOpen(false);
      setAtMenuOpen(false);
      setAtQuery(null);
    } else {
      shell.hidden = false;
      shell.inert = false;
      shell.removeAttribute("aria-hidden");
      if (textareaRef.current) resizeComposerTextarea(textareaRef.current);
      const target = restoreFocusRef.current;
      restoreFocusRef.current = null;
      const active = document.activeElement;
      if (target?.isConnected && !window.getSelection()?.toString() &&
          (!active || active === document.body || active.closest("[data-session-interaction]"))) {
        target.focus({ preventScroll: true });
      }
    }
  }, [suspended]);

  useEffect(() => {
    if (!suspended) return;
    const moved = (event: Event) => {
      if (event.target instanceof Element && !event.target.closest("[data-session-interaction]")) restoreFocusRef.current = null;
    };
    document.addEventListener("pointerdown", moved, true);
    document.addEventListener("focusin", moved, true);
    return () => {
      document.removeEventListener("pointerdown", moved, true);
      document.removeEventListener("focusin", moved, true);
    };
  }, [suspended]);

  useImperativeHandle(ref, () => ({
    insertIfEmpty(text: string) {
      if (missingCwd) return;
      const ta = textareaRef.current;
      const current = ta ? ta.value : value;
      if (current.trim()) return;
      setValue(text);
      setAtQuery(null);
      requestAnimationFrame(() => {
        if (!ta || suspendedRef.current) return;
        ta.focus();
        resizeComposerTextarea(ta);
      });
    },
    prependText(text: string) {
      if (missingCwd) return;
      if (!text.trim()) return;
      const ta = textareaRef.current;
      const current = ta ? ta.value : value;
      // Mirrors the TUI's queue restore: queued text first, then whatever
      // the user already typed, separated by a blank line.
      const combined = [text, current].filter((t) => t.trim()).join("\n\n");
      setValue(combined);
      setAtQuery(null);
      requestAnimationFrame(() => {
        if (!ta) return;
        if (!suspendedRef.current) ta.focus();
        ta.setSelectionRange(combined.length, combined.length);
        if (!suspendedRef.current) resizeComposerTextarea(ta);
      });
    },
    insertText(text: string) {
      if (missingCwd) return;
      const ta = textareaRef.current;
      if (!ta) {
        setValue((v) => v + (v ? " " : "") + text);
        return;
      }
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      const before = ta.value.slice(0, start);
      const after = ta.value.slice(end);
      const sep = before.length > 0 && !before.endsWith(" ") ? " " : "";
      const newVal = before + sep + text + after;
      setValue(newVal);
      setAtQuery(null);
      requestAnimationFrame(() => {
        if (!ta) return;
        const pos = start + sep.length + text.length;
        ta.setSelectionRange(pos, pos);
        if (!suspendedRef.current) { ta.focus(); resizeComposerTextarea(ta); }
      });
    },
    addFiles(files: File[]) {
      void addFiles(files);
    },
    clearInput() {
      clearInputRef.current?.();
    },
    promoteDraft(nextKey: string) {
      const submitted = submittedInputRef.current;
      if (submitted && submitted.draftKey === draftKeyRef.current
        && submitted.value === valueRef.current && submitted.attachments === attachmentsRef.current) {
        clearInputRef.current?.();
      }
      if (draftKeyRef.current) clearDraft(draftKeyRef.current);
      setDraft(nextKey, {
        value: valueRef.current,
        attachments: attachmentsRef.current.map(attachmentToDraft),
      });
      // Avoid the prop-transition effect saving the accepted old submission
      // back to the new-session draft or loading over newly edited text.
      draftKeyRef.current = nextKey;
    },
    addImages(files: File[]) {
      void addFiles(files);
    },
  }));

  // Files selected for upload, keyed by attachment id — kept so an errored
  // upload can be retried (the File is not persisted in attachment state).
  const uploadFilesRef = useRef(new Map<string, File>());

  // Read a File into a base64 string (no data: prefix) — used for images,
  // which are sent to the model as image content blocks (not uploaded).
  const readFileAsBase64 = useCallback((file: File) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = reader.result as string;
        // result is "data:<mime>;base64,<data>"
        resolve(result.split(",")[1] ?? "");
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    }), []);

  // Turn an image File into a ready attachment (base64 payload + local
  // preview). No upload — images travel as image content blocks.
  const imageFileToAttachment = useCallback(async (file: File): Promise<ChatAttachment | null> => {
    try {
      const data = await readFileAsBase64(file);
      return {
        id: crypto.randomUUID(),
        name: file.name || "image",
        size: file.size,
        mimeType: file.type || "image/png",
        status: "ready",
        data,
        previewUrl: URL.createObjectURL(file),
      };
    } catch {
      return null;
    }
  }, [readFileAsBase64]);

  // Upload a File as-is (multipart/form-data) to /api/attachments and return
  // the resulting attachment. Returns a "ready" attachment on success and an
  // "error" attachment otherwise — the caller updates the placeholder card.
  const uploadFile = useCallback(async (id: string, file: File): Promise<ChatAttachment> => {
    const base = {
      id,
      name: file.name || "attachment",
      size: file.size,
      mimeType: file.type || "application/octet-stream",
    };
    try {
      const form = new FormData();
      form.append("file", file, file.name || "attachment");
      const res = await fetch("/api/attachments", { method: "POST", body: form });
      const body = (await res.json().catch(() => ({}))) as { path?: string; size?: number; error?: string };
      if (!res.ok || !body.path) {
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      return {
        ...base,
        status: "ready",
        savedPath: body.path,
      };
    } catch (e) {
      return {
        ...base,
        status: "error",
        error: e instanceof Error ? e.message : String(e),
      };
    }
  }, []);

  // Add files: images become base64 attachments immediately; other files
  // insert an "uploading" placeholder card and upload as-is, then swap in
  // the result. Send stays disabled until every attachment is ready.
  const addFiles = useCallback(async (files: File[]) => {
    if (missingCwd || isStreaming || suspendedRef.current) return;
    for (const file of files) {
      if (!file || file.size === 0) continue;
      if (file.size > maxAttachmentBytes) {
        onNotice?.(t("chat.attachTooLarge", { limit: formatBytes(maxAttachmentBytes), name: file.name || "attachment" }), "error");
        continue;
      }
      if (file.type.startsWith("image/")) {
        const attachment = await imageFileToAttachment(file);
        if (attachment) setAttachments((prev) => [...prev, attachment]);
        continue;
      }
      const id = crypto.randomUUID();
      uploadFilesRef.current.set(id, file);
      setAttachments((prev) => [
        ...prev,
        { id, name: file.name || "attachment", size: file.size, mimeType: file.type || "application/octet-stream", status: "uploading" },
      ]);
      const result = await uploadFile(id, file);
      setAttachments((prev) => prev.map((a) => (a.id === id ? result : a)));
    }
  }, [missingCwd, isStreaming, maxAttachmentBytes, onNotice, imageFileToAttachment, uploadFile, t]);

  // Retry a failed upload (uses the original File kept in uploadFilesRef).
  const retryAttachment = useCallback((id: string) => {
    const file = uploadFilesRef.current.get(id);
    if (!file) return;
    setAttachments((prev) => prev.map((a) => (a.id === id ? { ...a, status: "uploading", error: undefined } : a)));
    void uploadFile(id, file).then((result) => {
      setAttachments((prev) => prev.map((a) => (a.id === id ? result : a)));
    });
  }, [uploadFile]);

  const removeAttachment = useCallback((id: string) => {
    uploadFilesRef.current.delete(id);
    setAttachments((prev) => {
      const removed = prev.find((a) => a.id === id);
      if (removed) revokeAttachmentPreview(removed);
      return prev.filter((a) => a.id !== id);
    });
  }, []);

  const clearAttachments = useCallback(() => {
    uploadFilesRef.current.clear();
    setAttachments((prev) => {
      prev.forEach(revokeAttachmentPreview);
      return [];
    });
  }, []);

  const clearInput = useCallback(() => {
    // Keep the refs in sync immediately. A successful first send promotes a
    // new session and changes draftKey before React runs the key-transition
    // effect; that effect must not persist the just-sent message again.
    valueRef.current = "";
    attachmentsRef.current = [];
    setValue("");
    setSlashInteractive(false);
    setAtQuery(null);
    if (draftKey) clearDraft(draftKey);
    if (draftKeyRef.current && draftKeyRef.current !== draftKey) clearDraft(draftKeyRef.current);
    clearAttachments();
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
  }, [clearAttachments, draftKey]);
  clearInputRef.current = clearInput;

  useEffect(() => {
    if (!draftKey || draftKeyRef.current !== draftKey) return;
    const timer = window.setTimeout(() => {
      if (draftKeyRef.current !== draftKey) return;
      // Read current refs so accepting a send cannot resurrect its old text,
      // even before React has cleaned up this pending timer.
      setDraft(draftKey, {
        value: valueRef.current,
        attachments: attachmentsRef.current.map(attachmentToDraft),
      });
    }, DRAFT_SAVE_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [attachments, draftKey, value]);

  useEffect(() => {
    const previousDraftKey = draftKeyRef.current;
    if (previousDraftKey === draftKey) return;

    if (previousDraftKey) {
      setDraft(previousDraftKey, {
        value: valueRef.current,
        attachments: attachmentsRef.current.map(attachmentToDraft),
      });
    }

    const draft = draftKey ? getDraft(draftKey) : null;
    draftKeyRef.current = draftKey;
    setValue(draft?.value ?? "");
    setSlashInteractive(false);
    setSlashMenuOpen(false);
    slashCommandsRequestedRef.current = false;
    slashAcceptedValueRef.current = null;
    setAtQuery(null);
    setAttachments((prev) => {
      prev.forEach(revokeAttachmentPreview);
      return draft?.attachments.map(draftToAttachment) ?? [];
    });
  }, [draftKey]);

  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta || suspendedRef.current) return;
    resizeComposerTextarea(ta);
  }, [value]);

  // Load the configured attachment size limit.
  useEffect(() => {
    let cancelled = false;
    fetch("/api/attachments")
      .then((res) => res.json() as Promise<{ maxBytes?: number }>)
      .then((data) => {
        if (cancelled) return;
        if (typeof data.maxBytes === "number" && data.maxBytes > 0) setMaxAttachmentBytes(data.maxBytes);
      })
      .catch(() => {
        // keep the default
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const flushDraft = useCallback(() => {
    const key = draftKeyRef.current;
    if (key) setDraft(key, {
      value: valueRef.current,
      attachments: attachmentsRef.current.map(attachmentToDraft),
    });
  }, []);

  useEffect(() => {
    window.addEventListener("pagehide", flushDraft);
    return () => {
      window.removeEventListener("pagehide", flushDraft);
      flushDraft();
      attachmentsRef.current.forEach(revokeAttachmentPreview);
    };
  }, [flushDraft]);

  // All attachments must finish uploading before the message can be sent.
  const attachmentsReady = attachments.length === 0 || attachments.every((a) => a.status === "ready");

  const canSend = !missingCwd && !isInputSending && !isModelSelectionPending && !modelDefaultsPending && attachmentsReady && (!!value.trim() || attachments.length > 0);
  const handleSend = useCallback(async () => {
    const msg = value.trim();
    if (!canSend || suspendedRef.current || isStreaming || composerSendRef.current) return;
    composerSendRef.current = true;
    const submittedValue = valueRef.current;
    const submittedAttachments = attachmentsRef.current;
    const submittedDraftKey = draftKeyRef.current;
    submittedInputRef.current = { value: submittedValue, attachments: submittedAttachments, draftKey: submittedDraftKey };
    const clearAcceptedInput = () => {
      if (draftKeyRef.current === submittedDraftKey && valueRef.current === submittedValue
        && attachmentsRef.current === submittedAttachments) clearInput();
    };
    try {
      onAudioUnlock?.();
      if (!attachments.length && msg.startsWith("/") && onBuiltinCommand) {
        const result = await onBuiltinCommand(msg);
        if (result.handled) {
          if (!result.error) clearAcceptedInput();
          return;
        }
      }
      const ok = await onSend(msg, attachments.length ? attachments : undefined);
      if (ok !== false) clearAcceptedInput();
    } finally {
      submittedInputRef.current = null;
      composerSendRef.current = false;
    }
  }, [value, attachments, canSend, isStreaming, onBuiltinCommand, onSend, clearInput, onAudioUnlock]);

  const slashNameQuery = slashInteractive && value.startsWith("/") && !/\s/.test(value.slice(1))
    ? value.slice(1).toLowerCase()
    : null;
  const slashArgumentMatch = slashInteractive ? /^\/(\S+) ([^\r\n]*)$/.exec(value) : null;
  const slashArgumentCommand = onLoadSlashArgumentCompletions && slashArgumentMatch
    ? slashCommands?.find((command) => command.source === "extension"
      && command.name === slashArgumentMatch[1] && command.hasArgumentCompletions)
    : undefined;
  const slashArgumentName = slashArgumentCommand?.name ?? null;
  const slashArgumentPrefix = slashArgumentName ? slashArgumentMatch![2] : null;
  const slashQuery = slashNameQuery ?? (slashArgumentName ? value : null);
  const slashDiscoveryActive = slashNameQuery !== null || slashArgumentMatch !== null;
  const currentArgumentResult = slashArgumentResult?.input === value
    && slashArgumentResult.draftKey === draftKey && slashArgumentResult.cwd === cwd
    ? slashArgumentResult : null;
  const slashSuggestionsLoading = slashArgumentName ? !currentArgumentResult : slashCommandsLoading;

  useEffect(() => {
    if (suspended || !slashArgumentName || slashArgumentPrefix === null || !onLoadSlashArgumentCompletions) return;
    let cancelled = false;
    const input = value;
    // Providers own filtering and ordering, including multi-level arguments.
    const timer = setTimeout(() => {
      onLoadSlashArgumentCompletions(slashArgumentName, slashArgumentPrefix).then((items) => {
        if (!cancelled) setSlashArgumentResult({ input, draftKey, cwd, items });
      }).catch(() => {
        if (!cancelled) setSlashArgumentResult({ input, draftKey, cwd, items: [], error: true });
      });
    }, 100);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [suspended, slashArgumentName, slashArgumentPrefix, value, draftKey, cwd, onLoadSlashArgumentCompletions, slashCommands]);

  const allowedBuiltinSlashCommands = useMemo(() => {
    if (!onBuiltinCommand) return [];
    if (!builtinSlashCommands) return BUILTIN_SLASH_COMMANDS;
    const allowed = new Set<string>(builtinSlashCommands);
    return BUILTIN_SLASH_COMMANDS.filter((command) => allowed.has(command.name));
  }, [onBuiltinCommand, builtinSlashCommands]);

  const filteredSlashCommands: SlashCommandPaletteItem[] = (() => {
    if (slashQuery === null) return [];
    if (slashArgumentName) {
      return (currentArgumentResult?.items ?? []).map((item) => ({
        name: `${slashArgumentName} ${item.value}`,
        description: item.description,
        source: "extension",
        argumentCompletion: item,
      }));
    }
    const commands = [
      ...(isStreaming ? [] : allowedBuiltinSlashCommands),
      ...(slashCommands ?? []),
    ];
    return [...commands]
      .filter((command) => {
        const name = command.name.toLowerCase();
        const description = command.description?.toLowerCase() ?? "";
        return name.includes(slashQuery) || description.includes(slashQuery);
      })
      .sort((a, b) => {
        const rankDelta = slashMatchRank(a, slashQuery) - slashMatchRank(b, slashQuery);
        if (rankDelta !== 0) return rankDelta;
        return SLASH_SOURCE_ORDER[a.source] - SLASH_SOURCE_ORDER[b.source]
          || MODEL_OPTION_COLLATOR.compare(a.name, b.name);
      });
  })();

  const groupedSlashCommands = (() => {
    const groups = new Map<SlashCommandSource, { source: SlashCommandSource; items: { command: SlashCommandPaletteItem; index: number }[] }>();
    for (const source of SLASH_SOURCES) {
      groups.set(source, { source, items: [] });
    }
    filteredSlashCommands.forEach((command, index) => {
      groups.get(command.source)?.items.push({ command, index });
    });
    return SLASH_SOURCES
      .map((source) => groups.get(source)!)
      .filter((group) => group.items.length > 0);
  })();

  const slashCommandCountLabel = filteredSlashCommands.length === 1
    ? (slashQuery ? "1 match" : "1 command")
    : `${filteredSlashCommands.length} ${slashQuery ? "matches" : "commands"}`;
  const hasInputText = Boolean(value.trim());
  const canQueueStreamingMessage = !missingCwd && !suspended && hasInputText && attachments.length === 0 && !isInputSending;

  // ── @ file autocomplete ──────────────────────────────────────────────────
  useLayoutEffect(() => {
    setAtQuery(null);
    setAtServerResult(null);
    setFileIndexLoading(false);
    return () => {
      fileIndexFetchingRef.current?.abort();
      fileIndexFetchingRef.current = null;
    };
  }, [cwd]);

  const updateAtQuery = useCallback((el: HTMLTextAreaElement) => {
    if (!cwd || suspendedRef.current || el.selectionStart !== el.selectionEnd) {
      setAtQuery(null);
      return;
    }
    const { value, selectionStart } = el;
    setAtQuery(previous => fileCompletionAt(value, selectionStart, previous));
  }, [cwd]);

  const atQueryText = atQuery?.query ?? null;
  const atLocalMatches: FileIndexEntry[] = React.useMemo(() => (
    atQueryText !== null && fileIndex && fileIndex.cwd === cwd
      ? filterFileEntries(fileIndex.entries, atQueryText)
      : []
  ), [atQueryText, fileIndex, cwd]);

  // When the client index is truncated (repo larger than the index cap),
  // local filtering cannot see deep files, so queries are also ranked
  // server-side against the full listing. Local matches render immediately
  // and are replaced when the (debounced) server result for the current
  // query arrives; stale responses are ignored via the query/cwd tag.
  const needsServerSearch = Boolean(atQueryText && fileIndex?.truncated && fileIndex.cwd === cwd);
  useEffect(() => {
    if (!needsServerSearch || !cwd || !atQueryText) return;
    const fetchCwd = cwd;
    const query = atQueryText;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/file-index?cwd=${encodeURIComponent(fetchCwd)}&q=${encodeURIComponent(query)}`, { signal: controller.signal })
        .then((res) => {
          if (!res.ok) throw new Error(`file search failed: ${res.status}`);
          return res.json() as Promise<{ matches?: FileIndexEntry[] }>;
        })
        .then((data) => setAtServerResult({ cwd: fetchCwd, query, matches: data.matches ?? [] }))
        .catch(() => {
          // Keep showing local matches; the next keystroke retries.
        });
    }, 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [needsServerSearch, atQueryText, cwd]);

  const serverResultInUse = needsServerSearch
    && atServerResult !== null
    && atServerResult.cwd === cwd
    && atServerResult.query === atQueryText;
  const atMatches: FileIndexEntry[] = serverResultInUse ? atServerResult.matches : atLocalMatches;

  // Open/reset the menu whenever the @token appears or changes (mirrors the
  // slash menu: Escape closes it, the next keystroke re-opens it).
  const atTokenKey = atQuery === null ? null : `${atQuery.start}:${atQuery.quoted ? 1 : 0}:${atQuery.query}`;
  useEffect(() => {
    if (atTokenKey === null) {
      setAtMenuOpen(false);
      setAtActiveIndex(0);
      return;
    }
    setAtMenuOpen(true);
    setAtActiveIndex(0);
  }, [atTokenKey]);

  // Fetch the file index when the menu opens. The server caches per cwd for
  // ~10s, so re-opening refreshes cheaply; while typing nothing refetches.
  const atTokenActive = atQuery !== null;
  useEffect(() => {
    if (!atTokenActive || !cwd) return;
    const meta = fileIndexMetaRef.current;
    if (meta && meta.cwd === cwd && Date.now() - meta.fetchedAt < 10_000) return;
    if (fileIndexFetchingRef.current) return;
    const controller = new AbortController();
    fileIndexFetchingRef.current = controller;
    const fetchCwd = cwd;
    setFileIndexLoading(true);
    fetch(`/api/file-index?cwd=${encodeURIComponent(fetchCwd)}`, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`file index failed: ${res.status}`);
        return res.json() as Promise<{ files?: string[]; truncated?: boolean }>;
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        setFileIndex({ cwd: fetchCwd, entries: buildEntriesFromFiles(data.files ?? []), truncated: !!data.truncated });
        fileIndexMetaRef.current = { cwd: fetchCwd, fetchedAt: Date.now() };
      })
      .catch(() => {
        // Leave any previous index in place; next open retries.
        if (!controller.signal.aborted) fileIndexMetaRef.current = null;
      })
      .finally(() => {
        if (controller.signal.aborted) return;
        fileIndexFetchingRef.current = null;
        setFileIndexLoading(false);
      });
  }, [atTokenActive, cwd]);

  const applyAtCompletion = useCallback((entry: FileIndexEntry) => {
    if (!atQuery) return;
    const ta = textareaRef.current;
    const { cursor } = atQuery;
    if (!ta || ta.selectionStart !== cursor || ta.selectionEnd !== cursor
      || ta.value !== atQuery.value || value !== atQuery.value) {
      setAtQuery(null);
      return;
    }
    const before = value.slice(0, atQuery.start);
    let after = value.slice(cursor);
    // Completing inside a quoted token (@"my dir/… with the caret before the
    // closing quote): the replacement carries its own closing quote, so drop
    // the old one right after the caret (mirrors the TUI's applyCompletion).
    if (atQuery.quoted && after.startsWith('"')) {
      after = after.slice(1);
    }
    const insert = buildAtInsertText(entry.path, entry.isDir, atQuery.quoted);
    const newValue = before + insert.text + after;
    const newPos = before.length + insert.cursorOffset;
    setValue(newValue);
    setAtQuery(entry.isDir ? {
      start: before.length, cursor: newPos, value: newValue, directory: entry.path,
      query: entry.path + "/", quoted: insert.text.startsWith('"'),
    } : null);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el || el.value !== newValue) return;
      el.setSelectionRange(newPos, newPos);
      if (!suspendedRef.current) el.focus();
      if (!suspendedRef.current) resizeComposerTextarea(el);
    });
  }, [atQuery, value]);

  useEffect(() => {
    if (atActiveIndex >= atMatches.length) {
      setAtActiveIndex(Math.max(0, atMatches.length - 1));
    }
  }, [atMatches.length, atActiveIndex]);

  useEffect(() => {
    atItemRefs.current.length = atMatches.length;
  }, [atMatches.length]);

  useEffect(() => {
    if (!atMenuOpen) return;
    atItemRefs.current[atActiveIndex]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [atActiveIndex, atMenuOpen]);

  const applySlashCommand = useCallback((command: SlashCommandPaletteItem) => {
    // A completion value replaces the entire argument prefix, not its last word.
    // Preserve provider-supplied trailing spaces for the next argument level.
    const nextValue = `/${command.name}${command.argumentCompletion ? "" : " "}`;
    slashAcceptedValueRef.current = command.argumentCompletion && !/\s$/.test(nextValue) ? nextValue : null;
    setValue(nextValue);
    setSlashMenuOpen(false);
    setSlashActiveIndex(0);
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      if (!suspendedRef.current) ta.focus();
      ta.setSelectionRange(nextValue.length, nextValue.length);
      if (!suspendedRef.current) resizeComposerTextarea(ta);
    });
  }, []);

  const sendQueued = useCallback(async (mode: "steer" | "followup") => {
    const msg = value.trim();
    if (!canQueueStreamingMessage || suspendedRef.current || composerSendRef.current) return;
    const handler = msg.startsWith("/") && onPromptWithStreamingBehavior
      ? () => onPromptWithStreamingBehavior(msg, mode === "steer" ? "steer" : "followUp")
      : mode === "steer" && onSteer ? () => onSteer(msg)
        : onFollowUp ? () => onFollowUp(msg) : null;
    if (!handler) return;
    composerSendRef.current = true;
    const submittedValue = valueRef.current;
    const submittedDraftKey = draftKeyRef.current;
    try {
      onAudioUnlock?.();
      const ok = await handler();
      if (ok !== false && valueRef.current === submittedValue && draftKeyRef.current === submittedDraftKey
        && attachmentsRef.current.length === 0) clearInput();
    } finally {
      composerSendRef.current = false;
    }
  }, [value, canQueueStreamingMessage, onPromptWithStreamingBehavior, onSteer, onFollowUp, clearInput, onAudioUnlock]);

  const getNextSlashIndex = useCallback((direction: "up" | "down" | "left" | "right") => {
    const lastIndex = filteredSlashCommands.length - 1;
    if (lastIndex < 0) return 0;

    if (direction === "left") return Math.max(0, slashActiveIndex - 1);
    if (direction === "right") return Math.min(lastIndex, slashActiveIndex + 1);

    const currentNode = slashItemRefs.current[slashActiveIndex];
    if (!currentNode) {
      return direction === "down"
        ? Math.min(lastIndex, slashActiveIndex + 1)
        : Math.max(0, slashActiveIndex - 1);
    }

    const currentRect = currentNode.getBoundingClientRect();
    const currentX = currentRect.left + currentRect.width / 2;
    const currentY = currentRect.top + currentRect.height / 2;
    let bestIndex = -1;
    let bestScore = Number.POSITIVE_INFINITY;

    for (let index = 0; index <= lastIndex; index += 1) {
      if (index === slashActiveIndex) continue;
      const node = slashItemRefs.current[index];
      if (!node) continue;
      const rect = node.getBoundingClientRect();
      const candidateY = rect.top + rect.height / 2;
      const verticalDelta = candidateY - currentY;
      if (direction === "down" ? verticalDelta <= 4 : verticalDelta >= -4) continue;

      const candidateX = rect.left + rect.width / 2;
      const score = Math.abs(verticalDelta) * 1000 + Math.abs(candidateX - currentX);
      if (score < bestScore) {
        bestIndex = index;
        bestScore = score;
      }
    }

    if (bestIndex >= 0) return bestIndex;
    return direction === "down"
      ? Math.min(lastIndex, slashActiveIndex + 1)
      : Math.max(0, slashActiveIndex - 1);
  }, [filteredSlashCommands.length, slashActiveIndex]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if (suspendedRef.current) { e.preventDefault(); return; }
      const nativeEvent = e.nativeEvent;
      const recentlyComposed = Date.now() - lastCompositionEndAtRef.current < COMPOSITION_END_ENTER_GRACE_MS;
      const isComposing =
        isComposingRef.current ||
        nativeEvent.isComposing ||
        nativeEvent.keyCode === 229;

      if (e.key === "Enter" && !e.shiftKey && (isComposing || recentlyComposed)) {
        if (recentlyComposed) e.preventDefault();
        return;
      }

      // On the mobile layout, Enter always inserts a newline in the textarea;
      // use the visible buttons to send or select a suggestion instead.
      if (isMobile && e.key === "Enter") return;

      if (slashMenuOpen && slashQuery !== null) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setSlashActiveIndex(getNextSlashIndex("down"));
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setSlashActiveIndex(getNextSlashIndex("up"));
          return;
        }
        if (e.key === "ArrowRight") {
          e.preventDefault();
          setSlashActiveIndex(getNextSlashIndex("right"));
          return;
        }
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          setSlashActiveIndex(getNextSlashIndex("left"));
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setSlashMenuOpen(false);
          return;
        }
        if ((e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) && filteredSlashCommands[slashActiveIndex]) {
          e.preventDefault();
          applySlashCommand(filteredSlashCommands[slashActiveIndex]);
          return;
        }
      }

      // @ file menu — skip while composing so IME candidate navigation
      // (arrows/Enter/Tab) is never intercepted.
      if (atMenuOpen && atQuery !== null && !isComposing) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setAtActiveIndex((i) => Math.min(Math.max(0, atMatches.length - 1), i + 1));
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setAtActiveIndex((i) => Math.max(0, i - 1));
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setAtMenuOpen(false);
          return;
        }
        if ((e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) && atMatches[atActiveIndex]) {
          e.preventDefault();
          applyAtCompletion(atMatches[atActiveIndex]);
          return;
        }
      }

      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        if (isStreaming && (onSteer || onFollowUp)) {
          // Plain Enter follows the preference. Alt+Enter retains pi TUI's
          // explicit follow-up shortcut.
          const mode = e.altKey
            ? "followup"
            : enterBehavior === "followUp" && onFollowUp
              ? "followup"
              : onSteer
                ? "steer"
                : "followup";
          sendQueued(mode);
        } else {
          handleSend();
        }
      }
    },
    [isMobile, isStreaming, onSteer, onFollowUp, enterBehavior, slashMenuOpen, slashQuery, filteredSlashCommands, slashActiveIndex, applySlashCommand, sendQueued, handleSend, getNextSlashIndex, atMenuOpen, atQuery, atMatches, atActiveIndex, applyAtCompletion]
  );

  const handleInput = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    resizeComposerTextarea(ta);
  }, []);

  const handlePaste = useCallback((e: React.ClipboardEvent) => {
    if (suspendedRef.current) { e.preventDefault(); return; }
    const items = Array.from(e.clipboardData?.items ?? []);
    const fileItems = items.filter((item) => item.kind === "file");
    if (!fileItems.length) return;
    e.preventDefault();
    const files = fileItems.map((item) => item.getAsFile()).filter((f): f is File => f !== null);
    void addFiles(files);
  }, [addFiles]);

  useEffect(() => {
    if (suspended) { setSlashMenuOpen(false); return; }
    if (slashQuery === null) {
      setSlashMenuOpen(false);
      setSlashActiveIndex(0);
    } else {
      setSlashMenuOpen(slashAcceptedValueRef.current !== value);
      setSlashActiveIndex(0);
    }
    if (!slashDiscoveryActive) {
      slashCommandsRequestedRef.current = false;
      slashAcceptedValueRef.current = null;
    } else if (!slashCommandsRequestedRef.current && onLoadSlashCommands) {
      slashCommandsRequestedRef.current = true;
      Promise.resolve(onLoadSlashCommands()).catch(() => {
        slashCommandsRequestedRef.current = false;
      });
    }
  }, [suspended, slashQuery, slashDiscoveryActive, value, onLoadSlashCommands]);

  useEffect(() => {
    if (slashActiveIndex >= filteredSlashCommands.length) {
      setSlashActiveIndex(Math.max(0, filteredSlashCommands.length - 1));
    }
  }, [filteredSlashCommands.length, slashActiveIndex]);

  useEffect(() => {
    slashItemRefs.current.length = filteredSlashCommands.length;
  }, [filteredSlashCommands.length]);

  useEffect(() => {
    if (!slashMenuOpen) return;
    slashItemRefs.current[slashActiveIndex]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [slashActiveIndex, slashMenuOpen]);

  // Build model options: prefer modelList (has provider info), fallback to modelNames
  const allModelOptions: ModelOption[] = useMemo(() => {
    if (modelList && modelList.length > 0) {
      return modelList.map((m) => ({ provider: m.provider, modelId: m.id, name: m.name, virtual: m.virtual, label: m.label, rank: m.rank })).sort(compareModelOptions);
    }
    return Object.entries(modelNames ?? {}).map(([key, name]) => {
      const separator = key.indexOf(":");
      return {
        provider: separator < 0 ? model?.provider ?? "unknown" : key.slice(0, separator),
        modelId: separator < 0 ? key : key.slice(separator + 1),
        name,
      };
    }).sort(compareModelOptions);
  }, [modelList, modelNames, model?.provider]);
  const modelProviders = useMemo(() => buildAmbiguousModelProviders(Object.fromEntries(
    allModelOptions.map((option) => [`${option.provider}:${option.modelId}`, option.name]),
  )), [allModelOptions]);

  // Filter only picker choices: hidden models can remain active in existing sessions.
  const hiddenModelKeys = preferences["hidden-models"];
  const modelOptions = useMemo(() => {
    const hidden = new Set(hiddenModelKeys);
    return searchModels(allModelOptions.filter(option =>
      !hidden.has(modelVisibilityKey(option.provider, option.modelId))), modelQuery);
  }, [allModelOptions, hiddenModelKeys, modelQuery]);

  // Group options by provider, preserving insertion order
  const modelsByProvider: { provider: string; options: ModelOption[] }[] = [];
  for (const opt of modelOptions) {
    const group = modelsByProvider.find((g) => g.provider === opt.provider);
    if (group) group.options.push(opt);
    else modelsByProvider.push({ provider: opt.provider, options: [opt] });
  }

  const displayModelName = model
    ? (allModelOptions.find((o) => o.modelId === model.modelId && o.provider === model.provider)?.name ?? model.modelId)
    : null;
  const currentName = displayModelName;
  const currentProvider = model ? modelProviders[`${model.provider}:${model.modelId}`] : undefined;
  const currentDisplayName = currentProvider ? `${currentName} (${currentProvider})` : currentName;

  const compactSavedTokens = compactResult
    ? Math.max(0, compactResult.tokensBefore - compactResult.estimatedTokensAfter)
    : 0;
  const compactVerb = compactResult?.reason && compactResult.reason !== "manual"
    ? `${compactResult.reason[0].toUpperCase()}${compactResult.reason.slice(1)} compacted`
    : "Compacted";
  const compactResultText = compactResult
    ? `${compactVerb} ${formatTokenCount(compactResult.tokensBefore)} -> ${formatTokenCount(compactResult.estimatedTokensAfter)} tokens (${formatTokenCount(compactSavedTokens)} saved)`
    : null;
  const thinkingDisplayLabel = (() => {
    const lvl = thinkingLevel ?? "auto";
    if (lvl === "auto" || !thinkingLevelMap) return lvl;
    return thinkingLevelMap[lvl] ?? lvl;
  })();

  // Close dropdowns on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (
        dropdownRef.current && !dropdownRef.current.contains(e.target as Node) &&
        modelDropdownPanelRef.current && !modelDropdownPanelRef.current.contains(e.target as Node)
      ) {
        setModelDropdownOpen(false);
      }
      if (thinkingDropdownRef.current && !thinkingDropdownRef.current.contains(e.target as Node)) {
        setThinkingDropdownOpen(false);
      }
      if (controlsMenuRef.current && !controlsMenuRef.current.contains(e.target as Node)) {
        setControlsMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  useEffect(() => {
    if (!isMobile) setControlsMenuOpen(false);
  }, [isMobile]);

  useEffect(() => {
    if (isStreaming) {
      setThinkingDropdownOpen(false);
    }
  }, [isStreaming]);



  return (
    <div
      ref={shellRef}
      className="chat-input-shell"
      style={{
        flexShrink: 0,
        background: "transparent",
        padding: "0 16px 8px",
        paddingRight: isMobile ? 16 : 52, // desktop: 16px base + 36px for ChatMinimap alignment
      }}
    >
      {/* Hidden file input — any file type, size enforced in addFiles */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        disabled={missingCwd || isStreaming}
        style={{ display: "none" }}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          void addFiles(files);
          e.target.value = "";
        }}
      />
      <div style={{ maxWidth: 820, margin: "0 auto" }}>
        {(model?.virtual || selectionNotice || (routedModel && model &&
          (routedModel.provider !== model.provider || routedModel.modelId !== model.modelId))) && (
          <div style={{ fontSize: 10, color: "var(--text-dim)", marginBottom: 5, overflowWrap: "anywhere" }}>
            <div>{t("chat.selectedModel")}: {model ? `${model.provider}/${model.modelId}` : t("chat.modelUnknown")}
              {model?.virtual && ` · ${t("chat.virtualModel")}`}
            </div>
            <div>{t("chat.routedModel")}: {routedModel ? `${routedModel.provider}/${routedModel.modelId}` : t("chat.noRoutedModel")}
              {routedModel && ` · thinking: ${routedModel.thinkingLevel ?? t("chat.modelUnknown")}`}
            </div>
            {model?.virtual && <div>
              {t("chat.modelContext")}: {(routedModel ?? model).contextWindow?.toLocaleString() ?? t("chat.modelUnknown")}
              {" · "}{t("chat.modelMaxTokens")}: {(routedModel ?? model).maxTokens?.toLocaleString() ?? t("chat.modelUnknown")}
            </div>}
            {selectionNotice && <div role="status">{t(selectionNotice === "missing" ? "chat.selectedModelMissing" : "chat.selectedModelUnknown")}</div>}
          </div>
        )}
        {/* Queued steering / follow-up messages (delivered by pi on upcoming turns) */}
        {((queuedMessages?.steering.length ?? 0) + (queuedMessages?.followUp.length ?? 0)) > 0 && (
          <div style={{
            marginBottom: 8,
            border: "1px solid var(--border)",
            borderRadius: 6,
            background: "var(--bg-panel)",
            padding: "5px 0",
          }}>
            <div style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              padding: "2px 8px 4px 10px",
            }}>
              <span style={{
                fontSize: 10,
                fontFamily: "var(--font-mono)",
                color: "var(--text-dim)",
                textTransform: "uppercase",
                letterSpacing: 0.4,
              }}>
                Queued · {(queuedMessages?.steering.length ?? 0) + (queuedMessages?.followUp.length ?? 0)}
              </span>
              {!missingCwd && onRecallQueue && (
                <button
                  onClick={onRecallQueue}
                  title="Remove all queued messages and put them back into the input box for editing"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "4px 12px",
                    fontSize: 12,
                    color: "var(--text)",
                    background: "transparent",
                    border: "1px solid var(--border)",
                    borderRadius: 7,
                    cursor: "pointer",
                    transition: "background 0.12s, border-color 0.12s",
                    whiteSpace: "nowrap",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = "var(--bg-hover)";
                    e.currentTarget.style.borderColor = "color-mix(in srgb, var(--accent) 45%, var(--border))";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = "transparent";
                    e.currentTarget.style.borderColor = "var(--border)";
                  }}
                >
                  <CornerUpLeft size={13} strokeWidth={1.8} aria-hidden="true" />
                  Recall to input
                </button>
              )}
            </div>
            {queuedMessages?.steering.map((text, i) => (
              <QueuedMessageRow
                key={`steer-${i}`}
                kind="steer"
                text={text}
                onToggle={() => onToggleQueuedMessage?.("steer", i, text)}
              />
            ))}
            {queuedMessages?.followUp.map((text, i) => (
              <QueuedMessageRow
                key={`followup-${i}`}
                kind="follow-up"
                text={text}
                onToggle={() => onToggleQueuedMessage?.("followUp", i, text)}
              />
            ))}
          </div>
        )}
        {/* Execution error banner */}
        {errorNotice && (
          <div
            role="alert"
            style={{
              marginBottom: 8,
              padding: "7px 10px",
              background: "rgba(239,68,68,0.11)",
              border: "1px solid rgba(239,68,68,0.36)",
              borderRadius: 6,
              fontSize: 12,
              color: "#dc2626",
              display: "flex",
              alignItems: "center",
              gap: 7,
            }}
          >
            <AlertCircle size={13} strokeWidth={2} aria-hidden="true" style={{ flexShrink: 0 }} />
            <span style={{ minWidth: 0, flex: "1 1 auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{errorNotice.message}</span>
            {onDismissError && (
              <button
                type="button"
                onClick={onDismissError}
                title="Dismiss error"
                aria-label="Dismiss error"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: 20,
                  height: 20,
                  margin: 0,
                  padding: 0,
                  flexShrink: 0,
                  border: "none",
                  borderRadius: 4,
                  background: "transparent",
                  color: "currentColor",
                  cursor: "pointer",
                }}
              >
                <X size={13} strokeWidth={2} aria-hidden="true" />
              </button>
            )}
          </div>
        )}
        {/* Retry banner */}
        {retryInfo && (
          <div style={{
            marginBottom: 8, padding: "5px 10px",
            background: "rgba(234,179,8,0.08)", border: "1px solid rgba(234,179,8,0.25)",
            borderRadius: 6, fontSize: 12, color: "rgba(180,130,0,0.9)",
            display: "flex", alignItems: "center", gap: 6,
          }}>
            <RefreshCw size={11} strokeWidth={1.8} aria-hidden="true" style={{ flexShrink: 0 }} />
            Retrying ({retryInfo.attempt}/{retryInfo.maxAttempts})…{retryInfo.errorMessage && <span style={{ opacity: 0.7, marginLeft: 4 }}>— {retryInfo.errorMessage}</span>}
          </div>
        )}
        {compactResultText && (
          <div style={{
            marginBottom: 8, padding: "5px 10px",
            background: "rgba(16,185,129,0.08)", border: "1px solid rgba(16,185,129,0.24)",
            borderRadius: 6, fontSize: 12, color: "rgba(5,150,105,0.95)",
            display: "flex", alignItems: "center", gap: 6,
          }}>
            <Check size={11} strokeWidth={2} aria-hidden="true" style={{ flexShrink: 0 }} />
            {compactResultText}
          </div>
        )}
        {/* Attachment previews — image thumbnails + file chips with upload state */}
        {attachments.length > 0 && (
          <div style={{ display: "flex", gap: 6, marginBottom: 6, flexWrap: "wrap", alignItems: "flex-start" }}>
            {attachments.map((att) => (
              // Flex item itself sizes to its content (file name length); a
              // single long name is capped so the row wraps rather than one
              // card dominating. Multiple attachments share one row.
              <div key={att.id} style={{ position: "relative", flexShrink: 0, width: "fit-content", maxWidth: "100%" }}>
                {att.status === "ready" && att.previewUrl ? (
                  <ZoomableImage
                    src={att.previewUrl}
                    alt=""
                    title={att.name}
                    style={{ width: 56, height: 56, objectFit: "cover", borderRadius: 6, border: "1px solid var(--border)", display: "block" }}
                  />
                ) : (
                  <div
                    title={att.status === "error" ? `${att.name} — ${att.error ?? t("chat.attachFailed")}` : `${att.name} (${formatBytes(att.size)})`}
                    style={{
                      display: "flex", gap: 6,
                      maxWidth: 320,
                      height: att.status === "error" ? undefined : 32,
                      padding: att.status === "error" ? "6px 10px" : "0 10px",
                      flexDirection: att.status === "error" ? "column" : "row",
                      alignItems: att.status === "error" ? "flex-start" : "center",
                      borderRadius: 6,
                      border: `1px solid ${att.status === "error" ? "rgba(239,68,68,0.45)" : "var(--border)"}`,
                      background: att.status === "error" ? "rgba(239,68,68,0.06)" : "var(--bg-panel)",
                      fontSize: 12,
                      color: "var(--text)",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, width: "100%" }}>
                      {att.status === "uploading" ? (
                        <Loader2 size={14} strokeWidth={1.8} aria-hidden="true" style={{ flexShrink: 0, color: "var(--text-muted)", animation: "spin 1s linear infinite" }} />
                      ) : att.status === "error" ? (
                        <AlertCircle size={14} strokeWidth={1.8} aria-hidden="true" style={{ flexShrink: 0, color: "#ef4444" }} />
                      ) : (
                        <FileIcon size={14} strokeWidth={1.8} aria-hidden="true" style={{ color: "var(--accent)", flexShrink: 0 }} />
                      )}
                      <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{att.name}</span>
                      {att.status === "uploading" && (
                        <span style={{ flexShrink: 0, color: "var(--text-dim)", fontFamily: "var(--font-mono)", fontSize: 10 }}>{t("chat.attachUploading")}</span>
                      )}
                      {att.status === "ready" && (
                        <span style={{ flexShrink: 0, color: "var(--text-dim)", fontFamily: "var(--font-mono)", fontSize: 10 }}>{formatBytes(att.size)}</span>
                      )}
                    </div>
                    {att.status === "error" && (
                      <div style={{ display: "flex", alignItems: "center", gap: 8, width: "100%" }}>
                        <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 11, color: "#ef4444", flex: 1 }}>
                          {att.error ?? t("chat.attachFailed")}
                        </span>
                        <button
                          disabled={missingCwd}
                          onClick={() => retryAttachment(att.id)}
                          title={t("chat.attachRetry")}
                          style={{
                            flexShrink: 0,
                            background: "none",
                            border: "1px solid var(--border)",
                            borderRadius: 5,
                            padding: "1px 8px",
                            fontSize: 11,
                            color: "var(--text)",
                            cursor: "pointer",
                            fontFamily: "inherit",
                          }}
                        >
                          {t("chat.attachRetry")}
                        </button>
                      </div>
                    )}
                  </div>
                )}
                <button
                  disabled={missingCwd}
                  onClick={() => removeAttachment(att.id)}
                  title={t("chat.removeAttachment")}
                  style={{
                    position: "absolute", top: -4, right: -4,
                    width: 16, height: 16, borderRadius: "50%",
                    background: "var(--bg-panel)", border: "1px solid var(--border)",
                    display: "flex", alignItems: "center", justifyContent: "center",
                    cursor: "pointer", padding: 0, color: "var(--text-muted)",
                  }}
                >
                  <X size={8} strokeWidth={1.5} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        )}

        {missingCwd && (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 6, color: "var(--text-muted)", fontSize: 12 }}>
            <span role="status">{t("chat.missingWorkingDirectory")}</span>
            {(value.length > 0 || attachments.length > 0) && (
              <button type="button" onClick={clearInput} style={{ color: "var(--accent)", cursor: "pointer", whiteSpace: "nowrap" }}>
                {t("chat.clearDraft")}
              </button>
            )}
          </div>
        )}
        {/* Main input */}
        <div style={{ position: "relative" }}>
          {!missingCwd && slashMenuOpen && slashQuery !== null && (
            <div
              className="overlay-surface"
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: "calc(100% + 8px)",
                zIndex: 120,
                background: "var(--bg)",
                border: "1px solid var(--border)",
                borderRadius: 8,
                boxShadow: "0 -6px 20px rgba(0,0,0,0.12)",
                overflow: "hidden",
                maxHeight: "min(56vh, 460px)",
              }}
            >
              <div
                className="overlay-surface"
                style={{
                  padding: "8px 10px",
                  borderBottom: "1px solid var(--border)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  fontSize: 11,
                  color: "var(--text-dim)",
                }}
              >
                <span>{slashArgumentName
                  ? t(slashSuggestionsLoading ? "slash.loadingArguments" : "slash.arguments", { command: slashArgumentName })
                  : slashCommandsLoading ? "Loading commands..." : `Slash commands · ${slashCommandCountLabel}`}</span>
                <span style={{ fontFamily: "var(--font-mono)" }}>Tab / Enter</span>
              </div>
              <div style={{ maxHeight: "calc(min(56vh, 460px) - 34px)", overflowY: "auto", padding: 10 }}>
                {!slashArgumentName && !slashCommandsLoading && slashCommandsError && (
                  <div role="alert" style={{ padding: "2px 2px 8px", fontSize: 12, color: "#dc2626" }}>
                    {t("slash.commandsError")}: {slashCommandsError}
                  </div>
                )}
                {!slashSuggestionsLoading && filteredSlashCommands.length === 0 ? (
                  (!slashCommandsError || slashArgumentName) && (
                    <div style={{ padding: "2px 2px 4px", fontSize: 12, color: "var(--text-dim)" }}>
                      {slashArgumentName
                        ? t(currentArgumentResult?.error ? "slash.argumentsError" : "slash.noArguments")
                        : slashEmptyMessage ?? "No extension, prompt, or skill commands found"}
                    </div>
                  )
                ) : (
                  groupedSlashCommands.map((group) => (
                    <section key={group.source} style={{ marginBottom: 12 }}>
                      <div
                        style={{
                          position: "sticky",
                          top: -10,
                          zIndex: 1,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                          padding: "4px 0 6px",
                          background: "var(--bg)",
                          color: "var(--text-dim)",
                          fontSize: 10,
                          fontWeight: 600,
                          textTransform: "uppercase",
                        }}
                      >
                        <span>{slashArgumentName ? `/${slashArgumentName}` : SLASH_SOURCE_GROUP_LABEL[group.source]}</span>
                        <span style={{ fontFamily: "var(--font-mono)", fontWeight: 500 }}>{group.items.length}</span>
                      </div>
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                          gap: 8,
                        }}
                      >
                        {group.items.map(({ command, index }) => {
                          const active = index === slashActiveIndex;
                          return (
                            <button
                              key={`${command.source}:${command.name}`}
                              ref={(node) => {
                                slashItemRefs.current[index] = node;
                              }}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                applySlashCommand(command);
                              }}
                              onMouseEnter={() => setSlashActiveIndex(index)}
                              style={{
                                width: "100%",
                                minWidth: 0,
                                minHeight: 58,
                                display: "flex",
                                flexDirection: "column",
                                gap: 4,
                                justifyContent: "center",
                                padding: "9px 10px",
                                border: `1px solid ${active ? "var(--accent)" : "var(--border)"}`,
                                borderRadius: 7,
                                background: active ? "var(--bg-selected)" : "var(--bg-panel)",
                                color: "var(--text)",
                                cursor: "pointer",
                                textAlign: "left",
                                boxShadow: active ? "0 0 0 1px color-mix(in srgb, var(--accent) 28%, transparent)" : "none",
                              }}
                            >
                              <span style={{
                                fontSize: 13,
                                fontFamily: "var(--font-mono)",
                                overflowWrap: "anywhere",
                                wordBreak: "break-word",
                              }}>
                                {command.argumentCompletion ? command.argumentCompletion.label : `/${command.name}`}
                              </span>
                              {command.description && (
                                <span style={{
                                  display: "-webkit-box",
                                  WebkitBoxOrient: "vertical",
                                  WebkitLineClamp: 2,
                                  overflow: "hidden",
                                  fontSize: 11,
                                  lineHeight: 1.35,
                                  color: "var(--text-dim)",
                                }}>
                                  {command.description}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  ))
                )}
              </div>
            </div>
          )}
          {!missingCwd && atMenuOpen && atQuery !== null && (() => {
            const indexLoading = fileIndexLoading && (!fileIndex || fileIndex.cwd !== cwd);
            const matchCountLabel = atMatches.length === 1 ? "1 match" : `${atMatches.length} matches`;
            // With a truncated index, local results are provisional — the
            // debounced server search over the full listing replaces them.
            const truncatedHint = fileIndex?.truncated && !serverResultInUse
              ? (atQuery.query ? " · searching all files…" : " · index truncated")
              : "";
            return (
              <div
                className="overlay-surface"
                style={{
                  position: "absolute",
                  left: 0,
                  right: 0,
                  bottom: "calc(100% + 8px)",
                  zIndex: 120,
                  background: "var(--bg)",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  boxShadow: "0 -6px 20px rgba(0,0,0,0.12)",
                  overflow: "hidden",
                  maxHeight: "min(48vh, 400px)",
                }}
              >
                <div
                  style={{
                    padding: "8px 10px",
                    borderBottom: "1px solid var(--border)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    fontSize: 11,
                    color: "var(--text-dim)",
                  }}
                >
                  <span>
                    {indexLoading
                      ? "Loading files..."
                      : `Files · ${matchCountLabel}${truncatedHint}`}
                  </span>
                  <span style={{ fontFamily: "var(--font-mono)" }}>Tab / Enter</span>
                </div>
                <div style={{ maxHeight: "calc(min(48vh, 400px) - 34px)", overflowY: "auto", padding: 4 }}>
                  {!indexLoading && atMatches.length === 0 ? (
                    <div style={{ padding: "6px 8px", fontSize: 12, color: "var(--text-dim)" }}>
                      {needsServerSearch && !serverResultInUse ? "Searching…" : "No matching files"}
                    </div>
                  ) : (
                    atMatches.map((entry, index) => {
                      const active = index === atActiveIndex;
                      const name = entry.path.split("/").pop() ?? entry.path;
                      const dirPrefix = entry.path.slice(0, entry.path.length - name.length);
                      return (
                        <button
                          key={`${entry.isDir ? "d" : "f"}:${entry.path}`}
                          ref={(node) => {
                            atItemRefs.current[index] = node;
                          }}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            applyAtCompletion(entry);
                          }}
                          onMouseEnter={() => setAtActiveIndex(index)}
                          style={{
                            width: "100%",
                            display: "flex",
                            alignItems: "center",
                            gap: 8,
                            padding: "6px 8px",
                            border: "none",
                            borderRadius: 6,
                            background: active ? "var(--bg-selected)" : "none",
                            color: "var(--text)",
                            cursor: "pointer",
                            textAlign: "left",
                            fontSize: 12.5,
                            fontFamily: "var(--font-mono)",
                          }}
                        >
                          <span style={{ flexShrink: 0, display: "flex", alignItems: "center" }}>
                            {entry.isDir ? <FolderIcon size={14} /> : getFileIcon(name, 14)}
                          </span>
                          <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {dirPrefix && <span style={{ color: "var(--text-dim)" }}>{dirPrefix}</span>}
                            {name}
                            {entry.isDir && <span style={{ color: "var(--text-dim)" }}>/</span>}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })()}
          <div
            className="chat-input-field"
            style={{
              display: "flex",
              gap: 8,
              alignItems: "center",
              background: "var(--bg)",
              border: `1px solid ${isStreaming && (onSteer || onFollowUp)
                ? "rgba(234,179,8,0.4)"
                : "color-mix(in srgb, var(--border) 70%, transparent)"}`,
              borderRadius: 14,
              padding: "10px 10px 10px 14px",
              boxShadow: "0 1px 2px rgba(15,23,42,0.04), 0 8px 24px -12px rgba(15,23,42,0.10)",
              transition: "border-color 0.15s, background 0.15s, box-shadow 0.15s",
            } as React.CSSProperties}
          >
          <textarea
            ref={textareaRef}
            disabled={missingCwd}
            value={value}
            onFocus={onInputActivity}
            onChange={(e) => {
              onInputActivity?.();
              valueRef.current = e.target.value;
              setValue(e.target.value);
              setSlashInteractive(e.target.value.startsWith("/"));
              updateAtQuery(e.currentTarget);
            }}
            onSelect={(e) => updateAtQuery(e.currentTarget)}
            onKeyDown={handleKeyDown}
            enterKeyHint={isMobile ? "enter" : undefined}
            onCompositionStart={() => {
              isComposingRef.current = true;
            }}
            onCompositionEnd={(e) => {
              isComposingRef.current = false;
              lastCompositionEndAtRef.current = Date.now();
              updateAtQuery(e.currentTarget);
            }}
            onInput={handleInput}
            onPaste={handlePaste}
            placeholder={
              missingCwd ? "" : isStreaming && (onSteer || onFollowUp)
                ? t("chat.steerPlaceholder")
                : isStreaming ? t("chat.runningPlaceholder")
                : t("chat.messagePlaceholder")
            }
            rows={1}
            style={{
              flex: 1,
              background: "none",
              border: "none",
              outline: "none",
              resize: "none",
              color: "var(--text)",
              fontSize: 14,
              lineHeight: 1.6,
              fontFamily: "inherit",
              minHeight: 24,
              maxHeight: 200,
              overflow: "auto",
            }}
          />

          {isStreaming ? (
            <div style={{
              display: "flex",
              flexDirection: isMobile ? "column" : "row",
              alignItems: isMobile ? "stretch" : "center",
              gap: 6,
              flexShrink: 0,
              alignSelf: "flex-end",
            }}>
              {onSteer && (
                <button
                  onClick={() => sendQueued("steer")}
                  disabled={!canQueueStreamingMessage}
                  title={attachments.length ? "Attachments cannot be queued while the agent is running" : "Interrupt the current run and inject this message now"}
                  style={{
                    display: "flex", alignItems: "center", gap: 5,
                    padding: "7px 12px",
                    background: canQueueStreamingMessage ? "rgba(234,179,8,0.12)" : "none",
                    border: "1px solid rgba(234,179,8,0.35)",
                    borderRadius: 8,
                    color: canQueueStreamingMessage ? "rgba(180,130,0,1)" : "var(--text-dim)",
                    cursor: canQueueStreamingMessage ? "pointer" : "not-allowed",
                    fontSize: 13, fontWeight: 600, letterSpacing: "-0.01em",
                    transition: "background 0.12s",
                  }}
                >
                  <ArrowRight size={13} strokeWidth={1.8} aria-hidden="true" />
                  Steer
                </button>
              )}
              {onFollowUp && (
                <button
                  onClick={() => sendQueued("followup")}
                  disabled={!canQueueStreamingMessage}
                  title={attachments.length ? "Attachments cannot be queued while the agent is running" : "Queue this message after the agent finishes"}
                  style={{
                    display: "flex", alignItems: "center", gap: 5,
                    padding: "7px 12px",
                    background: canQueueStreamingMessage ? "rgba(129,140,248,0.12)" : "none",
                    border: "1px solid rgba(129,140,248,0.35)",
                    borderRadius: 8,
                    color: canQueueStreamingMessage ? "rgba(99,102,241,1)" : "var(--text-dim)",
                    cursor: canQueueStreamingMessage ? "pointer" : "not-allowed",
                    fontSize: 13, fontWeight: 600, letterSpacing: "-0.01em",
                    transition: "background 0.12s",
                  }}
                >
                  <CornerUpRight size={13} strokeWidth={1.8} aria-hidden="true" />
                  Follow-up
                </button>
              )}
            </div>
          ) : (
            <button
              className="chat-send-button"
              onClick={handleSend}
              disabled={!canSend}
              style={{
                flexShrink: 0,
                alignSelf: "flex-end",
                display: "flex", alignItems: "center", gap: 6,
                padding: "7px 14px",
                background: canSend ? "var(--accent)" : "var(--bg-panel)",
                border: "none",
                borderRadius: 8,
                color: canSend ? "#fff" : "var(--text-dim)",
                cursor: canSend ? "pointer" : "not-allowed",
                fontSize: 13,
                fontWeight: 600,
                letterSpacing: "-0.01em",
                boxShadow: canSend ? "0 1px 3px rgba(37,99,235,0.25)" : "none",
                transition: "background 0.15s, box-shadow 0.15s",
              }}
            >
              {isInputSending ? <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                : <SendHorizontal size={15} strokeWidth={2} aria-hidden="true" />}
              {t(isInputSending ? "chat.sending" : "chat.send")}
            </button>
          )}
          </div>
        </div>

        {/* Bottom bar: left | center (context) | right */}
        <div style={{
          marginTop: 8,
          display: isMobile ? "grid" : "flex",
          gridTemplateColumns: isMobile ? "minmax(0, 1fr) auto" : undefined,
          alignItems: "center",
          gap: 6,
        }}>

          {/* LEFT: attach + model selector (idle) or steer/followup toggle (streaming) */}
          <div style={{ flex: isMobile ? "1 1 auto" : "0 0 auto", minWidth: 0, display: "flex", alignItems: "center", gap: 2 }}>
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={missingCwd || isStreaming}
              title={t("chat.attachFile")}
              style={{
                flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
                width: 32, height: 32, padding: 0,
                background: "none", border: "none",
                borderRadius: 9,
                color: attachments.length ? "var(--accent)" : "var(--text-muted)",
                cursor: missingCwd || isStreaming ? "not-allowed" : "pointer",
                opacity: missingCwd || isStreaming ? 0.5 : 1,
                transition: "background 0.12s, color 0.12s",
              }}
              onMouseEnter={(e) => {
                if (missingCwd || isStreaming) return;
                e.currentTarget.style.background = "var(--bg-hover)";
                e.currentTarget.style.color = attachments.length ? "var(--accent)" : "var(--text)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "none";
                e.currentTarget.style.color = attachments.length ? "var(--accent)" : "var(--text-muted)";
              }}
            >
              <Paperclip size={15} strokeWidth={1.8} aria-hidden="true" />
            </button>

            {cwd && <ChatPackSelector key={cwd} cwd={cwd} disabled={missingCwd} refreshKey={packsRefreshKey} onChanged={onPacksChanged} isMobile={isMobile} />}

            {/* Keep model and thinking selection stable while input or a selection is pending. */}
            {onModelChange && (
                <div ref={dropdownRef} style={{ position: "relative", flex: isMobile ? "1 1 auto" : undefined, minWidth: 0 }}>
                  <button
                    onClick={(e) => {
                      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                      setModelDropdownRect({ top: rect.top, left: rect.left, width: rect.width });
                      setModelQuery("");
                      if (!modelDropdownOpen && cwd) prioritizeChatModels(cwd);
                      setModelDropdownOpen((v) => !v);
                    }}
                    disabled={modelPickerDisabled}
                    title={currentDisplayName ?? t("models.selectModel")}
                    aria-label={currentDisplayName ?? t("models.selectModel")}
                    style={{
                      display: "flex", alignItems: "center", gap: 6,
                      justifyContent: isMobile ? "flex-start" : undefined,
                      padding: isMobile ? "8px 10px" : "8px 12px",
                      height: 32,
                      width: isMobile ? "100%" : undefined,
                      maxWidth: isMobile ? "100%" : 220,
                      overflow: "hidden",
                      background: modelDropdownOpen ? "var(--bg-hover)" : "none",
                      border: "none",
                      borderRadius: 9,
                      color: "var(--text-muted)",
                      cursor: modelPickerDisabled ? "not-allowed" : "pointer",
                      fontSize: 12,
                      opacity: modelPickerDisabled ? 0.5 : 1,
                      transition: "background 0.12s, color 0.12s",
                    }}
                    onMouseEnter={(e) => {
                      if (modelPickerDisabled) return;
                      e.currentTarget.style.background = "var(--bg-hover)";
                      e.currentTarget.style.color = "var(--text)";
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.background = modelDropdownOpen ? "var(--bg-hover)" : "none";
                      e.currentTarget.style.color = "var(--text-muted)";
                    }}
                  >
                    <Cpu size={11} strokeWidth={2} aria-hidden="true" style={{ flexShrink: 0 }} />
                    <ModelLabel
                      name={`${currentName || t("models.selectModel")}${model?.virtual ? ` · ${t("chat.virtualModel")}` : ""}`}
                      provider={currentProvider}
                      compactProvider={isMobile}
                    />
                  </button>
                  {modelDropdownOpen && modelDropdownRect && !modelPickerDisabled && (() => {
                    const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
                    const bottom = viewportHeight - modelDropdownRect.top + 6;
                    const maxH = Math.max(120, Math.min(modelDropdownRect.top - 8, viewportHeight * 0.6));
                    // On mobile, pin to a small left margin and cap width to the
                    // viewport so long model names never push the panel off-screen.
                    const panelPos: React.CSSProperties = isMobile
                      ? { left: 8, right: 8, maxWidth: "calc(100vw - 16px)" }
                      : { left: modelDropdownRect.left, width: "max-content", minWidth: modelDropdownRect.width };
                    return (
                      <div ref={modelDropdownPanelRef} className="overlay-surface" onKeyDown={event => {
                        if (event.key === "Escape") {
                          event.stopPropagation();
                          setModelDropdownOpen(false);
                          dropdownRef.current?.querySelector("button")?.focus();
                        }
                      }} style={{
                      position: "fixed",
                      bottom,
                      ...panelPos,
                      zIndex: 500, background: "var(--bg)", border: "1px solid var(--border)",
                      borderRadius: 8, boxShadow: "0 -4px 16px rgba(0,0,0,0.10)",
                      overflow: "hidden", maxHeight: maxH, overflowY: "auto",
                      }}>
                      <ModelSearch value={modelQuery} onChange={setModelQuery} placeholder={t("models.searchModels")} autoFocus={!isMobile} />
                      {openRouterCatalog && onRefreshModels && <ModelCatalogRefreshNotice
                        status={openRouterCatalog} refreshing={modelsRefreshing} error={modelsRefreshError}
                        onRefresh={() => { void onRefreshModels(true); }} />}
                      {modelCatalogError && <p role="alert" style={{ padding: "8px 12px", maxWidth: 380, whiteSpace: "normal", color: "var(--text-muted)", fontSize: 12 }}>{t(modelCatalogError)}</p>}
                      <ModelScopeNotice diagnostics={modelScopeDiagnostics} />
                      {!modelOptions.length && <p style={{ padding: "8px 12px", color: "var(--text-dim)", fontSize: 12 }}>{t(catalogLoading ? "models.loading" : modelQuery.trim() ? "models.noMatchingCatalogModels" : "models.noAvailableModels")}</p>}
                      {modelsByProvider.map((group, gi) => (
                        <div key={group.provider}>
                          {(modelsByProvider.length > 1) && (
                            <div style={{
                              padding: "6px 12px 4px",
                              fontSize: 10, fontWeight: 600, color: "var(--text-dim)",
                              letterSpacing: "0.07em",
                              borderTop: gi > 0 ? "1px solid var(--border)" : "none",
                            }}>
                              {group.provider}
                            </div>
                          )}
                          {group.options.map((opt) => {
                            const isActive = opt.modelId === model?.modelId && opt.provider === model?.provider;
                            return (
                              <button
                                key={`${opt.provider}:${opt.modelId}`}
                                onClick={() => { setModelDropdownOpen(false); if (!isActive || isAutoModelSelection) onModelChange(opt.provider, opt.modelId); }}
                                style={{
                                  display: "flex", alignItems: "center", gap: 8,
                                  width: "100%", padding: "7px 12px",
                                  background: isActive ? "var(--bg-selected)" : "none",
                                  border: "none",
                                  color: isActive ? "var(--text)" : "var(--text-muted)",
                                  cursor: "pointer", fontSize: 12, textAlign: "left",
                                  fontWeight: isActive ? 600 : 400,
                                  whiteSpace: "nowrap",
                                }}
                                onMouseEnter={(e) => { if (!isActive) e.currentTarget.style.background = "var(--bg-hover)"; }}
                                onMouseLeave={(e) => { if (!isActive) e.currentTarget.style.background = "none"; }}
                              >
                                {isActive
                                  ? <Check size={10} strokeWidth={2} aria-hidden="true" style={{ color: "var(--accent)", flexShrink: 0 }} />
                                  : <span style={{ width: 10, flexShrink: 0 }} />}
                                {opt.name}
                                {opt.label && <SourceLabel label={opt.label} />}
                                {opt.virtual && <span style={{ fontSize: 10, color: "var(--text-dim)" }}>{t("chat.virtualModel")}</span>}
                              </button>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                    );
                  })()}
                </div>
            )}
          </div>

          {/* spacer */}
          {!isMobile && <div style={{ flex: 1 }} />}

          {/* RIGHT: thinking + tools preset + sound, plus Stop during streaming */}
          <div ref={controlsMenuRef} style={{
            flex: "0 0 auto",
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
            position: "relative",
            marginLeft: isMobile ? 0 : "auto",
          }}>
            {isMobile && (
              <button
                type="button"
                title={controlsMenuOpen ? undefined : "More controls"}
                aria-label="More controls"
                aria-expanded={controlsMenuOpen}
                aria-hidden={controlsMenuOpen || undefined}
                tabIndex={controlsMenuOpen ? -1 : undefined}
                onClick={() => {
                  setModelDropdownOpen(false);
                  setControlsMenuOpen(true);
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: "100%",
                  height: 32,
                  padding: "8px 10px",
                  background: "none",
                  border: "none",
                  borderRadius: 9,
                  color: "var(--text-muted)",
                  cursor: controlsMenuOpen ? "default" : "pointer",
                  fontSize: 12,
                  fontWeight: 500,
                  visibility: controlsMenuOpen ? "hidden" : "visible",
                  pointerEvents: controlsMenuOpen ? "none" : "auto",
                  transition: "background 0.12s, color 0.12s",
                }}
                onMouseEnter={(e) => {
                  if (controlsMenuOpen) return;
                  e.currentTarget.style.background = "var(--bg-hover)";
                  e.currentTarget.style.color = "var(--text)";
                }}
                onMouseLeave={(e) => {
                  if (controlsMenuOpen) return;
                  e.currentTarget.style.background = "none";
                  e.currentTarget.style.color = "var(--text-muted)";
                }}
              >
                More
              </button>
            )}
            <div style={{
              display: isMobile ? (controlsMenuOpen ? "block" : "none") : "contents",
              ...(isMobile ? {
                position: "absolute",
                right: 0,
                bottom: 0,
                zIndex: 60,
              } : null),
            }}>
            <div className={isMobile ? "overlay-surface chat-input-more-controls" : undefined} style={{
              display: "flex",
              alignItems: "center",
              gap: isMobile ? 1 : 2,
              ...(isMobile ? {
                position: "relative",
                padding: "1px 37px 1px 1px",
                width: "max-content",
                maxWidth: "80vw",
                flexWrap: "wrap",
                justifyContent: "flex-start",
                border: "1px solid color-mix(in srgb, var(--border) 72%, transparent)",
                borderRadius: 10,
                background: "color-mix(in srgb, var(--bg-panel) 92%, var(--bg))",
                boxShadow: "0 8px 24px rgba(0,0,0,0.14)",
                backdropFilter: "blur(10px)",
              } : null),
            }}>
            {onThinkingLevelChange && (
              <div ref={thinkingDropdownRef} style={{ position: "relative" }}>
                <button
                  onClick={() => !modelControlsDisabled && setThinkingDropdownOpen((v) => !v)}
                  disabled={modelControlsDisabled}
                  title={`Change reasoning level: ${thinkingDisplayLabel}`}
                  aria-label="Change reasoning level"
                  style={{
                    display: "flex", alignItems: "center", justifyContent: "center", gap: 5,
                    padding: isMobile ? "0 6px" : "8px 12px",
                    width: isMobile ? "auto" : undefined,
                    height: 32,
                    background: thinkingDropdownOpen ? "var(--bg-hover)" : "none",
                    border: "none",
                    borderRadius: 9,
                    color: "var(--text-muted)",
                    cursor: modelControlsDisabled ? "not-allowed" : "pointer",
                    fontSize: 12,
                    opacity: modelControlsDisabled ? 0.5 : 1,
                    transition: "background 0.12s, color 0.12s",
                  }}
                  onMouseEnter={(e) => {
                    if (modelControlsDisabled) return;
                    e.currentTarget.style.background = "var(--bg-hover)";
                    e.currentTarget.style.color = "var(--text)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = thinkingDropdownOpen ? "var(--bg-hover)" : "none";
                    e.currentTarget.style.color = "var(--text-muted)";
                  }}
                >
                  <Lightbulb size={11} strokeWidth={2} aria-hidden="true" />
                  {(!isMobile || controlsMenuOpen) && <span style={{ whiteSpace: "nowrap" }}>{thinkingDisplayLabel}</span>}
                </button>
                {thinkingDropdownOpen && !modelControlsDisabled && (
                  <div className="overlay-surface" style={{
                    position: "absolute", bottom: "calc(100% + 6px)", right: 0,
                    zIndex: 100, background: "var(--bg)", border: "1px solid var(--border)",
                    borderRadius: 8, boxShadow: "0 -4px 16px rgba(0,0,0,0.10)",
                    overflow: "hidden", minWidth: 180,
                  }}>
                    {THINKING_LEVELS.filter((lvl) => {
                      if (!availableThinkingLevels) return true;
                      if (lvl === "auto") return true;
                      return availableThinkingLevels.includes(lvl);
                    }).map((lvl) => {
                      const isActive = (thinkingLevel ?? "auto") === lvl;
                      const desc = THINKING_LEVEL_DESC[lvl];
                      const mappedVal = (lvl !== "auto" && thinkingLevelMap) ? thinkingLevelMap[lvl] : undefined;
                      const displayLabel = (mappedVal != null && mappedVal !== lvl) ? mappedVal : lvl;
                      const showOriginal = mappedVal != null && mappedVal !== lvl;
                      return (
                        <button
                          key={lvl}
                          onClick={() => { setThinkingDropdownOpen(false); if (!isActive) onThinkingLevelChange(lvl); }}
                          style={{
                            display: "flex", alignItems: "center", gap: 8,
                            width: "100%", padding: "7px 12px",
                            background: isActive ? "var(--bg-selected)" : "none",
                            border: "none",
                            color: isActive ? "var(--text)" : "var(--text-muted)",
                            cursor: "pointer", fontSize: 12, textAlign: "left",
                            fontWeight: isActive ? 600 : 400,
                            whiteSpace: "nowrap",
                          }}
                          onMouseEnter={(e) => { if (!isActive) e.currentTarget.style.background = "var(--bg-hover)"; }}
                          onMouseLeave={(e) => { if (!isActive) e.currentTarget.style.background = "none"; }}
                        >
                          {isActive
                            ? <Check size={10} strokeWidth={2} aria-hidden="true" style={{ color: "var(--accent)", flexShrink: 0 }} />
                            : <span style={{ width: 10, flexShrink: 0 }} />}
                          <span style={{ flex: 1 }}>
                            {displayLabel}
                            {showOriginal && <span style={{ fontSize: 10, color: "var(--text-dim)", fontFamily: "var(--font-mono)", marginLeft: 5 }}>({lvl})</span>}
                          </span>
                          <span style={{ fontSize: 11, color: "var(--text-dim)", marginLeft: 8 }}>{desc}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
            {isStreaming && (
              <button
                onClick={onAbort}
                title={t("chat.stopAgent")}
                style={{
                  display: "flex", alignItems: "center", gap: 6,
                  padding: "8px 14px",
                  height: 32,
                  background: "rgba(239,68,68,0.08)",
                  border: "1px solid rgba(239,68,68,0.3)",
                  borderRadius: 9,
                  color: "#ef4444",
                  cursor: "pointer",
                  fontSize: 12, fontWeight: 600,
                  whiteSpace: "nowrap", letterSpacing: "-0.01em",
                  transition: "background 0.12s",
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = "rgba(239,68,68,0.16)"; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = "rgba(239,68,68,0.08)"; }}
              >
                <Square size={10} fill="currentColor" aria-hidden="true" />
                Stop
              </button>
            )}

            {onSoundToggle !== undefined && (
              <button
                onClick={onSoundToggle}
                title={soundEnabled ? "Disable completion sound" : "Enable completion sound"}
                aria-label={soundEnabled ? "Disable completion sound" : "Enable completion sound"}
                style={{
                  display: "flex", alignItems: "center", justifyContent: "center", gap: 5,
                  width: isMobile ? 32 : 32,
                  height: 32,
                  padding: 0,
                  background: "none",
                  border: "none",
                  borderRadius: 9,
                  color: soundEnabled ? "var(--text-muted)" : "var(--text-dim)",
                  cursor: "pointer",
                  opacity: soundEnabled ? 1 : 0.55,
                  transition: "background 0.12s, color 0.12s, opacity 0.12s",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "var(--bg-hover)";
                  e.currentTarget.style.color = "var(--text)";
                  e.currentTarget.style.opacity = "1";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "none";
                  e.currentTarget.style.color = soundEnabled ? "var(--text-muted)" : "var(--text-dim)";
                  e.currentTarget.style.opacity = soundEnabled ? "1" : "0.55";
                }}
              >
                {soundEnabled ? (
                  <Volume2 size={12} strokeWidth={2} aria-hidden="true" />
                ) : (
                  <VolumeX size={12} strokeWidth={2} aria-hidden="true" />
                )}
              </button>
            )}
            {onCwdChange && (
              <div className="chat-input-worktree-row">
                <WorktreeSwitcher
                  key={`${missingCwd ? "missing" : "available"}:${cwd ?? ""}`}
                  cwd={cwd}
                  disabled={isStreaming || isCompacting}
                  onCwdChange={(nextCwd, root) => {
                    flushDraft();
                    onCwdChange(nextCwd, root);
                  }}
                />
              </div>
            )}
            </div>
            {isMobile && controlsMenuOpen && (
              <div style={{ position: "absolute", top: 1, right: 1, zIndex: 1 }}>
                <button
                  type="button"
                  title="Collapse controls"
                  aria-label="Collapse controls"
                  aria-expanded={true}
                  onClick={() => {
                    setThinkingDropdownOpen(false);
                    setControlsMenuOpen(false);
                  }}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    width: 36,
                    height: 32,
                    padding: 0,
                    background: "var(--bg-hover)",
                    border: "none",
                    borderRadius: 9,
                    color: "var(--text)",
                    cursor: "pointer",
                    transition: "background 0.12s, color 0.12s",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = "var(--bg-selected)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = "var(--bg-hover)";
                  }}
                >
                  <X size={13} strokeWidth={2} aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
          </div>

        </div>
      </div>
    </div>
  );
});
