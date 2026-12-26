"use client";

import { invalidateChatModels } from "@/lib/chat-models";

import { useState, useEffect, useCallback, useId, useRef } from "react";
import { ArrowLeft, Check as CheckIcon, Cpu, Eye, EyeOff, Plus, Search, X } from "lucide-react";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useDirectionalTransition } from "@/hooks/useDirectionalTransition";
import { useBackdropDismiss } from "@/hooks/useBackdropDismiss";
import { useI18n } from "@/lib/i18n";
import type { CatalogModelType, ModelTypeCounts } from "@/lib/model-catalog";
import { LlamaServerForm } from "./PiModelControls";
import { ProviderModelCatalog } from "./ProviderModelCatalog";
import { applyCatalogModel, withModelType, type ProviderCatalogModel } from "@/lib/provider-catalog";
import { useProviderCatalog } from "@/hooks/useProviderCatalog";
import { ModelIdCombobox } from "./ModelIdCombobox";
import { ProviderUpgradeNotice } from "./ProviderUpgradeNotice";
import { MODEL_APIS, type SavedSamplingFields } from "@/lib/typed-model-config";
// Color icons (have their own fill colors — no background needed)
import AnthropicIcon from "@lobehub/icons/es/Anthropic/components/Mono";
import OpenAIIcon from "@lobehub/icons/es/OpenAI/components/Mono";
import GoogleColorIcon from "@lobehub/icons/es/Google/components/Color";
import DeepSeekColorIcon from "@lobehub/icons/es/DeepSeek/components/Color";
import GroqIcon from "@lobehub/icons/es/Groq/components/Mono";
import MistralColorIcon from "@lobehub/icons/es/Mistral/components/Color";
import MoonshotIcon from "@lobehub/icons/es/Moonshot/components/Mono";
import MinimaxColorIcon from "@lobehub/icons/es/Minimax/components/Color";
import FireworksColorIcon from "@lobehub/icons/es/Fireworks/components/Color";
import HuggingFaceColorIcon from "@lobehub/icons/es/HuggingFace/components/Color";
import CerebrasColorIcon from "@lobehub/icons/es/Cerebras/components/Color";
import OpenRouterIcon from "@lobehub/icons/es/OpenRouter/components/Mono";
import XAIIcon from "@lobehub/icons/es/XAI/components/Mono";
import CloudflareColorIcon from "@lobehub/icons/es/Cloudflare/components/Color";
import VercelIcon from "@lobehub/icons/es/Vercel/components/Mono";
import GithubCopilotIcon from "@lobehub/icons/es/GithubCopilot/components/Mono";
import AwsColorIcon from "@lobehub/icons/es/Aws/components/Color";
import AzureColorIcon from "@lobehub/icons/es/Azure/components/Color";
import KimiColorIcon from "@lobehub/icons/es/Kimi/components/Color";
import QwenColorIcon from "@lobehub/icons/es/Qwen/components/Color";
import ZhipuColorIcon from "@lobehub/icons/es/Zhipu/components/Color";
import CohereColorIcon from "@lobehub/icons/es/Cohere/components/Color";
import PerplexityColorIcon from "@lobehub/icons/es/Perplexity/components/Color";
import TogetherColorIcon from "@lobehub/icons/es/Together/components/Color";
import GrokIcon from "@lobehub/icons/es/Grok/components/Mono";
import AntGroupColorIcon from "@lobehub/icons/es/AntGroup/components/Color";
import NvidiaColorIcon from "@lobehub/icons/es/Nvidia/components/Color";
import OpenCodeIcon from "@lobehub/icons/es/OpenCode/components/Mono";
import XiaomiMiMoIcon from "@lobehub/icons/es/XiaomiMiMo/components/Mono";
import ZAIIcon from "@lobehub/icons/es/ZAI/components/Mono";

type IconComponent = React.ComponentType<{ size?: number | string; style?: React.CSSProperties }>;

// hasColor=true → Color icon (self-colored SVG, no wrapper)
// hasColor=false → Mono icon (rendered with currentColor, inherits theme text color)
const PROVIDER_ICONS: Record<string, { Icon: IconComponent; hasColor: boolean }> = {
  "anthropic":              { Icon: AnthropicIcon,        hasColor: false },
  "openai":                 { Icon: OpenAIIcon,           hasColor: false },
  "openai-codex":           { Icon: OpenAIIcon,           hasColor: false },
  "google":                 { Icon: GoogleColorIcon,      hasColor: true },
  "google-ai-ultra":        { Icon: GoogleColorIcon,      hasColor: true },
  "google-vertex":          { Icon: GoogleColorIcon,      hasColor: true },
  "ant-ling":               { Icon: AntGroupColorIcon,    hasColor: true },
  "deepseek":               { Icon: DeepSeekColorIcon,    hasColor: true },
  "groq":                   { Icon: GroqIcon,             hasColor: false },
  "mistral":                { Icon: MistralColorIcon,     hasColor: true },
  "moonshotai":             { Icon: MoonshotIcon,         hasColor: false },
  "moonshotai-cn":          { Icon: MoonshotIcon,         hasColor: false },
  "moonshot":               { Icon: MoonshotIcon,         hasColor: false },
  "minimax":                { Icon: MinimaxColorIcon,     hasColor: true },
  "minimax-cn":             { Icon: MinimaxColorIcon,     hasColor: true },
  "fireworks":              { Icon: FireworksColorIcon,   hasColor: true },
  "huggingface":            { Icon: HuggingFaceColorIcon, hasColor: true },
  "cerebras":               { Icon: CerebrasColorIcon,    hasColor: true },
  "openrouter":             { Icon: OpenRouterIcon,       hasColor: false },
  "xai":                    { Icon: XAIIcon,              hasColor: false },
  "cloudflare-ai-gateway":  { Icon: CloudflareColorIcon,  hasColor: true },
  "cloudflare-workers-ai":  { Icon: CloudflareColorIcon,  hasColor: true },
  "vercel-ai-gateway":      { Icon: VercelIcon,           hasColor: false },
  "github-copilot":         { Icon: GithubCopilotIcon,    hasColor: false },
  "amazon-bedrock":         { Icon: AwsColorIcon,         hasColor: true },
  "azure-openai-responses": { Icon: AzureColorIcon,       hasColor: true },
  "azure":                 { Icon: AzureColorIcon,       hasColor: true },
  "kimi-coding":            { Icon: KimiColorIcon,        hasColor: true },
  "nvidia":                 { Icon: NvidiaColorIcon,      hasColor: true },
  "opencode":               { Icon: OpenCodeIcon,         hasColor: false },
  "opencode-go":            { Icon: OpenCodeIcon,         hasColor: false },
  "qwen":                   { Icon: QwenColorIcon,        hasColor: true },
  "xiaomi":                 { Icon: XiaomiMiMoIcon,       hasColor: false },
  "xiaomi-token-plan-ams":  { Icon: XiaomiMiMoIcon,       hasColor: false },
  "xiaomi-token-plan-cn":   { Icon: XiaomiMiMoIcon,       hasColor: false },
  "xiaomi-token-plan-sgp":  { Icon: XiaomiMiMoIcon,       hasColor: false },
  "zai":                    { Icon: ZAIIcon,              hasColor: false },
  "zai-coding-cn":          { Icon: ZAIIcon,              hasColor: false },
  "zhipu":                  { Icon: ZhipuColorIcon,       hasColor: true },
  "cohere":                 { Icon: CohereColorIcon,      hasColor: true },
  "perplexity":             { Icon: PerplexityColorIcon,  hasColor: true },
  "together":               { Icon: TogetherColorIcon,    hasColor: true },
  "grok":                   { Icon: GrokIcon,             hasColor: false },
};

// ── Types ─────────────────────────────────────────────────────────────────────

interface OAuthProvider {
  id: string;
  name: string;
  loggedIn: boolean;
  loginLabel: string;
  storedType?: "api_key" | "oauth";
  supportsApiKey: boolean;
  supportsRefresh?: boolean;
  modelCounts?: ModelTypeCounts;
}

interface ApiKeyProvider {
  id: string;
  serverUrl?: string;
  displayName: string;
  configured: boolean;
  source?: string;
  modelCount: number;
  modelCounts?: ModelTypeCounts;
  storedType?: "api_key" | "oauth";
}

const hasApiKeyEntry = (p: ApiKeyProvider) => p.configured || p.storedType === "api_key";

type OAuthLoginState =
  | { phase: "idle" }
  | { phase: "connecting" }
  | { phase: "auth"; url: string; instructions: string | null; token: string }
  | {
      phase: "device_code";
      userCode: string;
      verificationUri: string;
      verificationUriComplete?: string;
      openBrowserOnConfirm: boolean;
      copyCodeOnConfirm: boolean;
      intervalSeconds: number | null;
      expiresInSeconds: number | null;
    }
  | { phase: "prompt"; message: string; placeholder: string | null; token: string; inputType?: string }
  | { phase: "select"; message: string; options: { id: string; label: string }[]; token: string }
  | { phase: "progress"; message: string }
  | { phase: "success" }
  | { phase: "error"; message: string };

interface ModelEntry extends SavedSamplingFields {
  [field: string]: unknown;
  type?: CatalogModelType;
  output?: string[];
  id: string;
  name?: string;
  api?: string;
  baseUrl?: string;
  reasoning?: boolean;
  thinkingLevelMap?: Record<string, string | null>;
  input?: string[];
  contextWindow?: number;
  maxTokens?: number;
  cost?: { input?: number; output?: number; imageOutput?: number; cacheRead?: number; cacheWrite?: number };
  compat?: Record<string, unknown>;
}

interface ProviderEntry {
  [field: string]: unknown;
  baseUrl?: string;
  api?: string;
  apiKey?: string;
  headers?: Record<string, string>;
  compat?: Record<string, unknown>;
  models?: ModelEntry[];
  modelOverrides?: Record<string, unknown> | null;
}

interface ModelsJson {
  [field: string]: unknown;
  providers?: Record<string, ProviderEntry>;
}

type ModelTestState =
  | { phase: "idle" }
  | { phase: "testing" }
  | { phase: "success"; latencyMs?: number; status?: number; responseText?: string }
  | { phase: "error"; message: string; latencyMs?: number; status?: number };

type Selection =
  | { type: "provider"; name: string }
  | { type: "model"; providerName: string; index: number }
  | { type: "oauth"; providerId: string }
  | { type: "apikey"; providerId: string };

const API_OPTIONS = ["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai"] as const;

// ── Form field helpers ────────────────────────────────────────────────────────

function Field({ label, htmlFor, children }: { label: string; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
      <label htmlFor={htmlFor} style={{ fontSize: 11, color: "var(--text-muted)", fontWeight: 500 }}>{label}</label>
      {children}
    </div>
  );
}

const inputStyle = {
  padding: "6px 9px",
  background: "var(--bg-panel)",
  border: "1px solid var(--border)",
  borderRadius: 5,
  color: "var(--text)",
  fontSize: 12,
  outline: "none",
  width: "100%",
  boxSizing: "border-box" as const,
};

function TextInput({ value, onChange, placeholder, mono }: { value: string; onChange: (v: string) => void; placeholder?: string; mono?: boolean }) {
  return <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
    style={{ ...inputStyle, fontFamily: mono ? "var(--font-mono)" : "inherit" }} />;
}

function SecretTextInput({
  value,
  onChange,
  placeholder,
  mono,
  onKeyDown,
  autoComplete = "off",
  spellCheck = false,
  style,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  mono?: boolean;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
  autoComplete?: string;
  spellCheck?: boolean;
  style?: React.CSSProperties;
}) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!value) setVisible(false);
  }, [value]);

  return (
    <div style={{ position: "relative", width: "100%", ...style }}>
      <input
        type={visible ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        style={{ ...inputStyle, paddingRight: 34, fontFamily: mono ? "var(--font-mono)" : "inherit" }}
        autoComplete={autoComplete}
        spellCheck={spellCheck}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? "Hide API key" : "Show API key"}
        title={visible ? "Hide API key" : "Show API key"}
        style={{
          position: "absolute",
          right: 5,
          top: "50%",
          transform: "translateY(-50%)",
          width: 24,
          height: 24,
          padding: 0,
          border: "none",
          background: "transparent",
          color: "var(--text-dim)",
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {visible ? <EyeOff size={15} strokeWidth={2} aria-hidden="true" /> : <Eye size={15} strokeWidth={2} aria-hidden="true" />}
      </button>
    </div>
  );
}

function NumInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return <input type="number" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} style={inputStyle} />;
}

function Select({ value, onChange, options, required }: { value: string; onChange: (v: string) => void; options: readonly string[]; required?: boolean }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}
      style={{ ...inputStyle, color: value ? "var(--text)" : "var(--text-dim)" }}>
      {!required && <option value="">— inherit / none —</option>}
      {value && !options.includes(value) && <option value={value}>{value}</option>}
      {options.map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer", fontSize: 12, color: "var(--text-muted)" }}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)}
        style={{ width: 13, height: 13, accentColor: "var(--accent)", cursor: "pointer" }} />
      {label}
    </label>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <div style={{ fontSize: 11, fontWeight: 600, color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 2 }}>{children}</div>;
}

// ── Provider detail ───────────────────────────────────────────────────────────

function ProviderDetail({ name, provider, onChange, onRename, onDelete }: {
  name: string; provider: ProviderEntry;
  onChange: (p: ProviderEntry) => void; onRename: (n: string) => void; onDelete: () => void;
}) {
  const { t } = useI18n();
  const [editingName, setEditingName] = useState(name);
  useEffect(() => setEditingName(name), [name]);
  const set = <K extends keyof ProviderEntry>(k: K, v: ProviderEntry[K]) => onChange({ ...provider, [k]: v });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <SectionTitle>{t("models.provider")}</SectionTitle>
        <button onClick={onDelete}
          style={{ padding: "3px 8px", background: "none", border: "1px solid rgba(239,68,68,0.3)", borderRadius: 4, color: "#ef4444", cursor: "pointer", fontSize: 11 }}>
          {t("general.delete")}
        </button>
      </div>

      <ProviderUpgradeNotice providerId={name} overrides={[provider, ...(provider.models ?? []), ...Object.values(provider.modelOverrides ?? {}).filter((value): value is Record<string, unknown> => typeof value === "object" && value !== null)]} />

      <Field label={t("models.providerName")}>
        <TextInput value={editingName} onChange={setEditingName} placeholder="provider-name" mono />
        {editingName !== name && editingName.trim() && (
          <button onClick={() => onRename(editingName.trim())}
            style={{ marginTop: 4, padding: "3px 10px", background: "var(--accent)", border: "none", borderRadius: 4, color: "#fff", cursor: "pointer", fontSize: 11, alignSelf: "flex-start" }}>
            Rename
          </button>
        )}
      </Field>

      <Field label="Base URL">
        <TextInput value={provider.baseUrl ?? ""} onChange={(v) => set("baseUrl", v || undefined)}
          placeholder="https://api.example.com/v1" mono />
      </Field>

      <Field label="API Key">
        <SecretTextInput value={provider.apiKey ?? ""} onChange={(v) => set("apiKey", v || undefined)}
          placeholder="$API_KEY / ${API_KEY}, !command, or literal key" mono />
        <span style={{ fontSize: 10, color: "var(--text-dim)", marginTop: 2 }}>
          {t("models.apiKeyConfigHelp")}
        </span>
      </Field>

      <Field label="API">
        <Select value={provider.api ?? ""} onChange={(v) => set("api", v || undefined)} options={API_OPTIONS} />
      </Field>
    </div>
  );
}

// ── ThinkingLevelMap editor ───────────────────────────────────────────────────

const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
type ThinkingLevel = typeof THINKING_LEVELS[number];

const LEVEL_COLORS: Record<ThinkingLevel, string> = {
  off:     "var(--text-dim)",
  minimal: "#6b7280",
  low:     "#60a5fa",
  medium:  "#a78bfa",
  high:    "#f472b6",
  xhigh:   "#fb923c",
  max:     "#ef4444",
};

function ThinkingLevelMapEditor({
  value,
  onChange,
}: {
  value: Record<string, string | null> | undefined;
  onChange: (v: Record<string, string | null> | undefined) => void;
}) {
  const map = value ?? {};

  const setLevel = (level: ThinkingLevel, entry: string | null | "omit") => {
    const next = { ...map };
    if (entry === "omit") {
      delete next[level];
    } else {
      next[level] = entry;
    }
    onChange(Object.keys(next).length ? next : undefined);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      {THINKING_LEVELS.map((level) => {
        const raw = map[level];
        const state: "omit" | "null" | "string" =
          !(level in map) ? "omit" : raw === null ? "null" : "string";
        const strVal = typeof raw === "string" ? raw : "";
        const color = LEVEL_COLORS[level];

        const btnBase: React.CSSProperties = {
          padding: "4px 10px",
          fontSize: 10,
          border: "none",
          cursor: "pointer",
          fontWeight: 400,
          transition: "background 0.1s, color 0.1s",
          whiteSpace: "nowrap",
          background: "var(--bg-panel)",
          color: "var(--text-dim)",
        };
        const btnActive: React.CSSProperties = {
          background: "var(--accent)",
          color: "#fff",
          fontWeight: 600,
        };
        const btnActiveDisabled: React.CSSProperties = {
          background: "#ef4444",
          color: "#fff",
          fontWeight: 600,
        };

        return (
          <div
            key={level}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "5px 4px",
              borderRadius: 6,
              background: "transparent",
              border: "1px solid transparent",
            }}
          >
            {/* Level badge */}
            <div style={{ display: "flex", alignItems: "center", gap: 5, width: 68, flexShrink: 0 }}>
              <span style={{ width: 6, height: 6, borderRadius: "50%", background: color, flexShrink: 0, opacity: state === "null" ? 0.3 : 1 }} />
              <span style={{
                fontSize: 11,
                fontFamily: "var(--font-mono)",
                color: state === "null" ? "var(--text-dim)" : "var(--text-muted)",
                textDecoration: state === "null" ? "line-through" : "none",
              }}>
                {level}
              </span>
            </div>

            {/* Default + Disabled buttons */}
            <div style={{ display: "flex", borderRadius: 5, border: "1px solid var(--border)", overflow: "hidden", flexShrink: 0 }}>
              <button
                onClick={() => setLevel(level, "omit")}
                style={{ ...btnBase, ...(state === "omit" ? btnActive : {}) }}
              >
                Default
              </button>
              <button
                onClick={() => setLevel(level, null)}
                style={{ ...btnBase, borderLeft: "1px solid var(--border)", ...(state === "null" ? btnActiveDisabled : {}) }}
              >
                Disabled
              </button>
            </div>

            {/* Custom button + input fused */}
            <div style={{ display: "flex", borderRadius: 5, border: `1px solid ${state === "string" ? "var(--accent)" : "var(--border)"}`, overflow: "hidden", transition: "border-color 0.1s" }}>
              <button
                onClick={() => setLevel(level, strVal || level)}
                style={{ ...btnBase, ...(state === "string" ? btnActive : {}), borderRight: "1px solid var(--border)", flexShrink: 0 }}
              >
                Custom
              </button>
              <input
                value={strVal}
                onChange={(e) => setLevel(level, e.target.value)}
                onFocus={() => { if (state !== "string") setLevel(level, strVal || level); }}
                placeholder={level}
                maxLength={10}
                style={{
                  width: "12ch",
                  background: state === "string" ? "var(--bg)" : "var(--bg-panel)",
                  border: "none",
                  outline: "none",
                  color: state === "string" ? "var(--text)" : "var(--text-dim)",
                  fontFamily: "var(--font-mono)",
                  fontSize: 11,
                  padding: "4px 7px",
                  transition: "background 0.1s, color 0.1s",
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── Model detail ──────────────────────────────────────────────────────────────

const DEEPSEEK_COMPAT = {
  thinkingFormat: "deepseek",
  requiresReasoningContentOnAssistantMessages: true,
} as const;

function hasDeepseekCompat(model: ModelEntry): boolean {
  return model.compat?.thinkingFormat === "deepseek";
}

function setDeepseekCompat(model: ModelEntry, enabled: boolean): ModelEntry {
  if (enabled) {
    return { ...model, compat: { ...(model.compat ?? {}), ...DEEPSEEK_COMPAT } };
  }
  if (!model.compat) return model;
  const rest = { ...model.compat };
  delete rest.thinkingFormat;
  delete rest.requiresReasoningContentOnAssistantMessages;
  return { ...model, compat: Object.keys(rest).length ? rest : undefined };
}

function ModelDetail({
  providerName,
  provider,
  model,
  catalog,
  onChange,
  onDelete,
}: {
  providerName: string;
  provider: ProviderEntry;
  model: ModelEntry;
  catalog: ProviderCatalogModel[];
  onChange: (m: ModelEntry) => void;
  onDelete: () => void;
}) {
  const { t } = useI18n();
  const modelIdInputId = useId();
  const [testState, setTestState] = useState<ModelTestState>({ phase: "idle" });
  const [classifierInput, setClassifierInput] = useState("");
  const testRequestRef = useRef<AbortController | null>(null);
  const modelType = model.type ?? "chat";
  const changeType = (type: CatalogModelType) => onChange(withModelType(model, type));
  const testDisabled = !model.id.trim() || modelType === "image" || (modelType === "classifier" && !classifierInput.trim());
  const set = <K extends keyof ModelEntry>(k: K, v: ModelEntry[K]) => onChange({ ...model, [k]: v });
  const costFields: (keyof NonNullable<ModelEntry["cost"]>)[] = ["input", "output", "cacheRead", "cacheWrite"];
  if (modelType === "image") costFields.push("imageOutput");
  const costVal = (k: keyof NonNullable<ModelEntry["cost"]>) => model.cost?.[k] !== undefined ? String(model.cost[k]) : "";
  const setCost = (k: keyof NonNullable<ModelEntry["cost"]>, v: string) => {
    const n = parseFloat(v);
    onChange({ ...model, cost: { ...(model.cost ?? {}), [k]: isNaN(n) ? undefined : n } });
  };
  const testSummary = (() => {
    if (testState.phase === "idle") return null;
    if (testState.phase === "testing") return "Testing model connection...";
    const meta = [
      testState.latencyMs !== undefined ? `${testState.latencyMs}ms` : null,
      testState.status !== undefined ? `HTTP ${testState.status}` : null,
    ].filter(Boolean);
    if (testState.phase === "success") {
      return ["Connected", ...meta, testState.responseText || null].filter(Boolean).join(" · ");
    }
    return ["Failed", ...meta, testState.message].filter(Boolean).join(" · ");
  })();

  useEffect(() => {
    setTestState({ phase: "idle" });
    return () => { testRequestRef.current?.abort(); testRequestRef.current = null; };
  }, [providerName, provider, model, classifierInput]);
  useEffect(() => { setClassifierInput(""); }, [providerName, model.id, modelType]);

  const handleTest = useCallback(async () => {
    if (testState.phase === "testing") {
      testRequestRef.current?.abort(); testRequestRef.current = null;
      setTestState({ phase: "idle" }); return;
    }
    if (testDisabled || testRequestRef.current) return;
    let input: unknown;
    if (modelType === "classifier") {
      try { input = JSON.parse(classifierInput); }
      catch { setTestState({ phase: "error", message: t("models.invalidClassifierInput") }); return; }
    }
    const controller = new AbortController();
    testRequestRef.current = controller;
    setTestState({ phase: "testing" });
    try {
      const res = await fetch("/api/models-config/test", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerName, provider, model,
          ...(modelType === "classifier" ? { classifierInput: input } : {}) }),
        signal: controller.signal,
      });
      const d = await res.json() as { ok?: boolean; error?: string; latencyMs?: number; status?: number; responseText?: string };
      if (testRequestRef.current !== controller) return;
      setTestState(!res.ok || !d.ok
        ? { phase: "error", message: d.error ?? t("models.testRequestFailed"), latencyMs: d.latencyMs, status: d.status }
        : { phase: "success", latencyMs: d.latencyMs, status: d.status, responseText: d.responseText });
    } catch {
      if (testRequestRef.current === controller) setTestState({ phase: "error", message: t("models.testRequestFailed") });
    } finally {
      if (testRequestRef.current === controller) testRequestRef.current = null;
    }
  }, [classifierInput, modelType, model, provider, providerName, testDisabled, testState.phase, t]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <SectionTitle>Model</SectionTitle>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {testSummary && (
            <span
              title={testSummary}
              style={{
                maxWidth: 260,
                height: 24,
                padding: "0 8px",
                border: `1px solid ${testState.phase === "error" ? "#fecaca" : testState.phase === "success" ? "#bbf7d0" : "var(--border)"}`,
                borderRadius: 4,
                background: testState.phase === "error" ? "#fee2e2" : testState.phase === "success" ? "#dcfce7" : "#e5e7eb",
                color: "#111827",
                fontSize: 11,
                display: "inline-flex",
                alignItems: "center",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                boxSizing: "border-box",
              }}
            >
              {testSummary}
            </span>
          )}
          <button
            onClick={handleTest}
            disabled={testState.phase !== "testing" && testDisabled}
            title="Test model connection"
            style={{
              height: 24,
              padding: "0 8px",
              background: testState.phase === "success" ? "#16a34a" : "none",
              border: `1px solid ${testState.phase === "success" ? "#16a34a" : "var(--border)"}`,
              borderRadius: 4,
              color: testState.phase === "success" ? "#fff" : testDisabled ? "var(--text-dim)" : "var(--text-muted)",
              cursor: testState.phase !== "testing" && testDisabled ? "not-allowed" : "pointer",
              fontSize: 11,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              boxSizing: "border-box",
              gap: 5,
            }}
          >
            {testState.phase === "success" && (
              <CheckIcon size={11} strokeWidth={3} aria-hidden="true" />
            )}
            {testState.phase === "testing" ? t("general.cancel") : testState.phase === "success" ? "OK" : "Test"}
          </button>
          <button onClick={onDelete}
            style={{ height: 24, padding: "0 8px", background: "none", border: "1px solid rgba(239,68,68,0.3)", borderRadius: 4, color: "#ef4444", cursor: "pointer", fontSize: 11, boxSizing: "border-box" }}>
            {t("general.remove")}
          </button>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 10 }}>
        <Field label="ID *" htmlFor={modelIdInputId}>
          <ModelIdCombobox
            id={modelIdInputId}
            providerName={providerName}
            modelType={modelType}
            value={model.id}
            catalog={catalog}
            placeholder="model-id"
            onChangeId={(v) => set("id", v)}
            onSelectCatalogModel={(item) => onChange(applyCatalogModel(model, item))}
          />
        </Field>
        <Field label="Name"><TextInput value={model.name ?? ""} onChange={(v) => set("name", v || undefined)} placeholder="Display name" /></Field>
      </div>

      <Field label={t("models.modelType")}>
        <Select value={modelType} onChange={(value) => changeType(value as CatalogModelType)} options={["chat", "classifier", "image"]} required />
      </Field>
      {modelType === "image" && <div style={{ fontSize: 12, color: "var(--text-muted)" }}>{t("models.imageTestUnsupported")}</div>}
      {modelType === "classifier" && <Field label={t("models.classifierInput")}>
        <textarea value={classifierInput} onChange={(event) => setClassifierInput(event.target.value)}
          maxLength={65536} rows={8} style={{ ...inputStyle, fontFamily: "var(--font-mono)" }}
          placeholder={'{"state":{},"questions":{"ok":{"type":"bool","instructions":"Is this OK?","criteria":{"true":"Yes","false":"No"}}}}'} />
        <span style={{ fontSize: 11, color: "var(--text-dim)" }}>{t("models.classifierTestNotice")}</span>
      </Field>}
      <ProviderUpgradeNotice providerId={providerName} overrides={[provider, model]} />
      <Field label="API override">
        <Select value={model.api ?? ""} onChange={(v) => set("api", v || undefined)} options={MODEL_APIS[modelType] ?? API_OPTIONS} />
      </Field>

      {modelType !== "chat" && <Field label={t("models.modelBaseUrl")}>
        <TextInput value={model.baseUrl ?? ""} onChange={(value) => set("baseUrl", value || undefined)}
          placeholder={provider.baseUrl ?? "https://api.example.com/v1"} mono />
      </Field>}
      {modelType === "image" && <Field label={t("models.imageOutput")}>
        <span style={{ fontSize: 12 }}>image</span>
        <Check label={t("models.imageTextOutput")} checked={model.output?.includes("text") ?? false}
          onChange={(enabled) => set("output", enabled ? ["image", "text"] : ["image"])} />
      </Field>}
      <div style={{ display: "flex", gap: 20, flexWrap: "wrap" }}>
        {modelType === "chat" && <Check label="Reasoning / thinking" checked={model.reasoning ?? false} onChange={(v) => set("reasoning", v || undefined)} />}
        <Check label="Image input" checked={model.input?.includes("image") ?? false}
          onChange={(v) => set("input", v ? [...new Set([...(model.input ?? ["text"]), "image"])] : (model.input ?? ["text"]).filter((input) => input !== "image"))} />
      </div>

      {modelType === "chat" && model.reasoning && (
        <>
          <Check
            label="DeepSeek thinking compat"
            checked={hasDeepseekCompat(model)}
            onChange={(v) => onChange(setDeepseekCompat(model, v))}
          />
          <div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
              <SectionTitle>Thinking level map</SectionTitle>
              {model.thinkingLevelMap && (
                <button
                  onClick={() => set("thinkingLevelMap", undefined)}
                  style={{ fontSize: 10, padding: "2px 7px", background: "none", border: "1px solid var(--border)", borderRadius: 4, color: "var(--text-dim)", cursor: "pointer" }}
                >
                  clear all
                </button>
              )}
            </div>
            <ThinkingLevelMapEditor
              value={model.thinkingLevelMap}
              onChange={(v) => set("thinkingLevelMap", v)}
            />
          </div>
        </>
      )}

      {modelType !== "image" && <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <Field label={modelType === "classifier" ? "Context window (tokens) *" : "Context window (tokens)"}>
          <NumInput value={model.contextWindow !== undefined ? String(model.contextWindow) : ""}
            onChange={(v) => set("contextWindow", v ? parseInt(v) : undefined)} placeholder="128000" />
        </Field>
        {modelType === "chat" && <Field label="Max output tokens">
          <NumInput value={model.maxTokens !== undefined ? String(model.maxTokens) : ""}
            onChange={(v) => set("maxTokens", v ? parseInt(v) : undefined)} placeholder="16384" />
        </Field>}
      </div>}

      <div>
        <SectionTitle>Cost (per million tokens)</SectionTitle>
        <div style={{ marginTop: 8, display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 8 }}>
          {costFields.map((k) => (
            <Field key={k} label={k === "imageOutput" ? t("models.imageOutputRate") : k}>
              <NumInput value={costVal(k)} onChange={(v) => setCost(k, v)} placeholder={k === "imageOutput" ? "—" : "0"} />
            </Field>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── OAuth detail ──────────────────────────────────────────────────────────────

function OAuthDetail({ provider, onRefresh }: { provider: OAuthProvider; onRefresh: () => void }) {
  const { t } = useI18n();
  const [loginState, setLoginState] = useState<OAuthLoginState>({ phase: "idle" });
  const [inputValue, setInputValue] = useState("");
  const [loginLink, setLoginLink] = useState<{ url: string; instructions?: string } | null>(null);
  const [progress, setProgress] = useState("");
  const [info, setInfo] = useState<{ message: string; links?: { url: string; label?: string }[] }[]>([]);
  const [codeCopy, setCodeCopy] = useState<"idle" | "copied" | "failed">("idle");
  const codeCopyAttemptRef = useRef(0);
  const eventSourceRef = useRef<EventSource | null>(null);
  const submissionRef = useRef<EventSource | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const refreshRequestRef = useRef<AbortController | null>(null);
  const [refreshingModels, setRefreshingModels] = useState(false);
  const [refreshModelsError, setRefreshModelsError] = useState<string | null>(null);

  useEffect(() => () => {
    refreshRequestRef.current?.abort(); refreshRequestRef.current = null;
  }, [provider.id]);

  const handleRefreshModels = useCallback(async () => {
    if (refreshRequestRef.current) return;
    const controller = new AbortController();
    refreshRequestRef.current = controller;
    setRefreshingModels(true); setRefreshModelsError(null);
    try {
      const response = await fetch("/api/models/refresh", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: provider.id }), signal: controller.signal,
      });
      const data = await response.json() as { ok?: boolean; error?: string };
      if (refreshRequestRef.current !== controller) return;
      if (!response.ok || !data.ok) {
        const codes = ["refreshInvalidProvider", "refreshUnsupported", "refreshNeedsAuth", "refreshFailed", "refreshCancelled", "refreshOffline", "configurationInvalid"].map((code) => `models.${code}`);
        setRefreshModelsError(t(codes.includes(data.error ?? "") ? data.error! : "models.refreshFailed"));
      } else onRefresh();
    } catch {
      if (refreshRequestRef.current === controller) setRefreshModelsError(t("models.refreshFailed"));
    } finally {
      if (refreshRequestRef.current === controller) {
        refreshRequestRef.current = null; setRefreshingModels(false);
      }
    }
  }, [provider.id, onRefresh, t]);

  useEffect(() => {
    if (loginState.phase === "auth" || loginState.phase === "prompt") {
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [loginState.phase]);

  const stopLogin = useCallback(() => {
    eventSourceRef.current?.close(); eventSourceRef.current = null; submissionRef.current = null;
    codeCopyAttemptRef.current++;
    setCodeCopy("idle");
  }, []);

  // Reset state when provider changes
  useEffect(() => {
    setLoginState({ phase: "idle" });
    setInputValue("");
    setLoginLink(null); setProgress(""); setInfo([]); stopLogin();
  }, [provider.id, stopLogin]);

  useEffect(() => () => stopLogin(), [stopLogin]);

  const handleLogin = useCallback(() => {
    if (refreshRequestRef.current) return;
    if (provider.storedType === "api_key" && !window.confirm(t("auth.confirmReplaceApiKey", { provider: provider.name }))) return;
    stopLogin(); setLoginLink(null); setProgress(""); setInfo([]);
    setLoginState({ phase: "connecting" });
    setInputValue("");
    // No blank window is pre-opened: a flow may first ask for input or use a device
    // code, so every browser page is opened by an explicit user click instead.
    const es = new EventSource(`/api/auth/login/${encodeURIComponent(provider.id)}${provider.storedType === "api_key" ? "?replace=api_key" : ""}`);
    eventSourceRef.current = es;

    es.onmessage = (e) => {
      if (eventSourceRef.current !== es) return;
      const data = JSON.parse(e.data) as {
        type: string; url?: string; instructions?: string | null;
        token?: string; message?: string; placeholder?: string | null;
        userCode?: string; verificationUri?: string; verificationUriComplete?: string;
        openBrowserOnConfirm?: boolean; copyCodeOnConfirm?: boolean;
        intervalSeconds?: number | null; expiresInSeconds?: number | null;
        options?: { id: string; label: string }[];
        inputType?: string; links?: { url: string; label?: string }[];
      };
      if (data.type === "auth") {
        setLoginState({ phase: "auth", url: data.url!, instructions: data.instructions ?? null, token: data.token! });
        setLoginLink({ url: data.url!, instructions: data.instructions ?? undefined });
      } else if (data.type === "device_code") {
        codeCopyAttemptRef.current++;
        setCodeCopy("idle");
        setLoginState({
          phase: "device_code",
          userCode: data.userCode!,
          verificationUri: data.verificationUri!,
          verificationUriComplete: data.verificationUriComplete,
          openBrowserOnConfirm: data.openBrowserOnConfirm !== false,
          copyCodeOnConfirm: data.copyCodeOnConfirm !== false,
          intervalSeconds: data.intervalSeconds ?? null,
          expiresInSeconds: data.expiresInSeconds ?? null,
        });
      } else if (data.type === "prompt_request") {
        setLoginState({ phase: "prompt", message: data.message!, placeholder: data.placeholder ?? null, token: data.token!, inputType: data.inputType });
      } else if (data.type === "select_request") {
        setLoginState({ phase: "select", message: data.message!, options: data.options ?? [], token: data.token! });
      } else if (data.type === "progress") {
        setProgress(data.message!);
      } else if (data.type === "info") {
        setInfo(current => [...current, { message: data.message!, links: data.links }].slice(-10));
      } else if (data.type === "success") {
        stopLogin(); setInputValue(""); setLoginLink(null); setProgress("");
        setLoginState({ phase: "success" });
        onRefresh();
      } else if (data.type === "error") {
        stopLogin(); setInputValue(""); setLoginLink(null); setProgress("");
        setLoginState({ phase: "error", message: t(data.message!) });
      } else if (data.type === "cancelled") {
        stopLogin(); setInputValue(""); setLoginLink(null); setProgress("");
        setLoginState({ phase: "idle" });
      }
    };
    es.onerror = () => {
      if (eventSourceRef.current !== es) return;
      stopLogin(); setInputValue(""); setLoginLink(null); setProgress("");
      setLoginState((prev) => prev.phase === "success" ? prev : { phase: "error", message: t("auth.connectionLost") });
    };
  }, [provider.id, provider.name, provider.storedType, onRefresh, stopLogin, t]);

  const handleLogout = useCallback(async () => {
    if (refreshRequestRef.current) return;
    try {
      const response = await fetch(`/api/auth/logout/${encodeURIComponent(provider.id)}`, { method: "POST" });
      if (!response.ok) throw new Error("auth.disconnectFailed");
      stopLogin(); setLoginState({ phase: "idle" }); onRefresh();
    } catch { setLoginState({ phase: "error", message: t("auth.disconnectFailed") }); }
  }, [provider.id, onRefresh, stopLogin, t]);

  const submitCode = useCallback(async (token: string, value: string, allowEmpty = false) => {
    const es = eventSourceRef.current;
    if (!es || submissionRef.current === es || (!allowEmpty && !value.trim())) return;
    submissionRef.current = es;
    setLoginState({ phase: "progress", message: t("auth.verifying") }); setProgress("");
    try {
      const response = await fetch(`/api/auth/login/${encodeURIComponent(provider.id)}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, code: value.trim() }),
      });
      if (eventSourceRef.current !== es) return;
      if (!response.ok) {
        const data = await response.json().catch(() => ({})) as { error?: string };
        stopLogin(); setInputValue(""); setLoginLink(null);
        setLoginState({ phase: "error", message: t(data.error ?? "auth.loginFailed") });
      } else setInputValue("");
    } catch {
      if (eventSourceRef.current !== es) return;
      stopLogin(); setInputValue(""); setLoginLink(null);
      setLoginState({ phase: "error", message: t("auth.connectionLost") });
    } finally { if (submissionRef.current === es) submissionRef.current = null; }
  }, [provider.id, stopLogin, t]);
  const submitSelection = submitCode;
  // Optional text prompts (e.g. GitHub Enterprise domain, blank for github.com) may be submitted empty.
  const allowEmptyInput = loginState.phase === "prompt" && loginState.inputType === "text";
  const canSubmitInput = allowEmptyInput || !!inputValue.trim();

  const copyDeviceCode = useCallback((userCode: string) => {
    // Start copying while this page still has focus, before opening a new tab.
    const attempt = ++codeCopyAttemptRef.current;
    setCodeCopy("idle");
    const fallback = () => {
      try {
        const area = document.createElement("textarea");
        area.value = userCode; area.setAttribute("readonly", "");
        area.style.position = "fixed"; area.style.opacity = "0";
        document.body.appendChild(area); area.select();
        const ok = document.execCommand("copy");
        area.remove();
        return ok;
      } catch { return false; }
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(userCode).then(
        () => { if (codeCopyAttemptRef.current === attempt) setCodeCopy("copied"); },
        () => { if (codeCopyAttemptRef.current === attempt) setCodeCopy(fallback() ? "copied" : "failed"); },
      );
    } else setCodeCopy(fallback() ? "copied" : "failed");
  }, []);

  const prefilledUri = loginState.phase === "device_code" && loginState.openBrowserOnConfirm
    ? loginState.verificationUriComplete : undefined;
  const copyOnOpen = loginState.phase === "device_code" && loginState.copyCodeOnConfirm && !prefilledUri;
  const isWorking = loginState.phase === "connecting" || loginState.phase === "progress" ||
    loginState.phase === "auth" || loginState.phase === "device_code" ||
    loginState.phase === "prompt" || loginState.phase === "select";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <SectionTitle>{t("auth.accountSignIn")}</SectionTitle>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 7, height: 7, borderRadius: "50%", background: provider.loggedIn ? "#4ade80" : "var(--border)", display: "inline-block" }} />
          <span style={{ fontSize: 11, color: provider.loggedIn ? "#4ade80" : "var(--text-dim)" }}>
            {provider.loggedIn ? "connected" : "not connected"}
          </span>
        </div>
      </div>

      <code style={{ fontSize: 11, color: "var(--text-dim)" }}>{provider.id}</code>
      {["openai", "openai-codex"].includes(provider.id) && <p style={{ margin: 0, fontSize: 12, color: "var(--text-muted)" }}>{t("auth.codexCoexist")}</p>}
      {provider.supportsApiKey && <p style={{ margin: 0, fontSize: 12, color: "var(--text-dim)" }}>{t("auth.sharedCredentialSlot")}</p>}
      {/* Status */}
      <div style={{ minHeight: 48 }}>
        {loginState.phase === "idle" && (
          <p style={{ margin: 0, fontSize: 12, color: "var(--text-muted)", lineHeight: 1.5 }}>
            {provider.loggedIn ? "Already connected. You can re-login or disconnect." : `Connect your ${provider.name} account.`}
          </p>
        )}
        {loginState.phase === "connecting" && (
          <p style={{ margin: 0, fontSize: 12, color: "var(--text-muted)" }}>{t("auth.startingLogin")}</p>
        )}
        {loginState.phase === "select" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <p style={{ margin: 0, fontSize: 12, color: "var(--text-muted)", lineHeight: 1.5 }}>
              {loginState.message}
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {loginState.options.map((option) => (
                <button
                  key={option.id}
                  onClick={() => submitSelection(loginState.token, option.id)}
                  style={{ padding: "6px 9px", background: "var(--bg)", border: "1px solid var(--border)", borderRadius: 5, color: "var(--text)", cursor: "pointer", fontSize: 12, textAlign: "left" }}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
        )}
        {(loginState.phase === "auth" || loginState.phase === "prompt") && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <p style={{ margin: 0, fontSize: 12, color: "var(--text-muted)", lineHeight: 1.5 }}>
              {loginState.phase === "auth"
                ? t("auth.authUrlInstructions")
                : loginState.message}
            </p>
            {loginState.phase === "auth" && !loginLink && (
              <p style={{ margin: 0, fontSize: 11, color: "var(--text-dim)", lineHeight: 1.5 }}>
                If the browser window did not open,{" "}
                <a href={loginState.url} target="_blank" rel="noopener noreferrer" style={{ color: "var(--accent)", wordBreak: "break-all" }}>
                  click here to open the login page
                </a>
                .
              </p>
            )}
            <div style={{ display: "flex", gap: 6 }}>
              <input
                ref={inputRef}
                type={loginState.phase === "prompt" && loginState.inputType === "secret" ? "password" : "text"}
                autoComplete="off" spellCheck={false}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") submitCode(loginState.token, inputValue, allowEmptyInput); }}
                placeholder={loginState.phase === "auth" ? t("auth.fullCallback") : (loginState.placeholder ?? "Enter value…")}
                style={{ flex: 1, padding: "6px 9px", background: "var(--bg)", border: "1px solid var(--border)", borderRadius: 5, color: "var(--text)", fontSize: 12, outline: "none", fontFamily: "var(--font-mono)", boxSizing: "border-box" }}
              />
              <button
                onClick={() => submitCode(loginState.token, inputValue, allowEmptyInput)}
                disabled={!canSubmitInput}
                style={{ padding: "6px 12px", background: canSubmitInput ? "var(--accent)" : "var(--bg-panel)", border: "none", borderRadius: 5, color: canSubmitInput ? "#fff" : "var(--text-dim)", cursor: canSubmitInput ? "pointer" : "not-allowed", fontSize: 12, fontWeight: 600, flexShrink: 0 }}
              >
                Submit
              </button>
            </div>
          </div>
        )}
        {loginState.phase === "device_code" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {!prefilledUri && (
              <p style={{ margin: 0, fontSize: 12, color: "var(--text-muted)", lineHeight: 1.5 }}>
                {t("auth.deviceCodeInstructions")}
              </p>
            )}
            <div style={{ padding: "8px 10px", background: "var(--bg)", border: "1px solid var(--border)", borderRadius: 5, color: "var(--text)", fontSize: 16, fontWeight: 700, fontFamily: "var(--font-mono)", letterSpacing: 0, userSelect: "all" }}>
              {loginState.userCode}
            </div>
            {(loginState.openBrowserOnConfirm || loginState.copyCodeOnConfirm) && (
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                {loginState.openBrowserOnConfirm ? (
                  <a
                    href={prefilledUri ?? loginState.verificationUri} target="_blank" rel="noopener noreferrer"
                    onClick={copyOnOpen ? () => copyDeviceCode(loginState.userCode) : undefined}
                    style={{ padding: "6px 12px", background: "var(--accent)", borderRadius: 5, color: "#fff", fontSize: 12, fontWeight: 600, textDecoration: "none" }}
                  >
                    {t(copyOnOpen ? "auth.copyCodeAndOpen" : "auth.openVerificationPage")}
                  </a>
                ) : (
                  <button type="button" onClick={() => copyDeviceCode(loginState.userCode)}
                    style={{ padding: "6px 12px", background: "var(--accent)", border: "none", borderRadius: 5, color: "#fff", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
                    {t("auth.copyCode")}
                  </button>
                )}
                {codeCopy === "copied" && <span role="status" style={{ fontSize: 12, color: "#4ade80" }}>{t("auth.codeCopied")}</span>}
                {codeCopy === "failed" && <span role="status" style={{ fontSize: 12, color: "#f87171" }}>{t("auth.copyCodeFailed")}</span>}
              </div>
            )}
            <p style={{ margin: 0, fontSize: 11, color: "var(--text-dim)", lineHeight: 1.5 }}>
              <a href={loginState.verificationUri} target="_blank" rel="noopener noreferrer" style={{ color: "var(--accent)", wordBreak: "break-all" }}>
                {loginState.verificationUri}
              </a>
              {loginState.expiresInSeconds ? ` Expires in ${Math.ceil(loginState.expiresInSeconds / 60)} minutes.` : ""}
            </p>
          </div>
        )}
        {loginState.phase === "progress" && (
          <p style={{ margin: 0, fontSize: 12, color: "var(--text-muted)" }}>{loginState.message}</p>
        )}
        {loginState.phase === "success" && (
          <p style={{ margin: 0, fontSize: 12, color: "#4ade80" }}>Connected successfully.</p>
        )}
        {loginState.phase === "error" && (
          <p style={{ margin: 0, fontSize: 12, color: "#f87171" }}>{loginState.message}</p>
        )}
      </div>

      {loginLink && <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
        <a href={loginLink.url} target="_blank" rel="noopener noreferrer" style={{ color: "var(--accent)" }}>{t("auth.openLogin")}</a>
        {loginLink.instructions && <p style={{ margin: "6px 0 0" }}>{loginLink.instructions}</p>}
      </div>}
      {progress && isWorking && <p role="status" style={{ margin: 0, fontSize: 12, color: "var(--text-muted)" }}>{progress}</p>}
      {info.map((item, index) => <div key={index} style={{ fontSize: 12, color: "var(--text-muted)" }}>
        {t(item.message)} {item.links?.map(link => <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer" style={{ color: "var(--accent)", marginLeft: 6 }}>{link.label ?? t("auth.moreInfo")}</a>)}
      </div>)}
      {refreshModelsError && <p role="alert" style={{ margin: 0, fontSize: 12, color: "#f87171" }}>{refreshModelsError}</p>}
      {/* Actions */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {isWorking ? (
          <button
            onClick={() => { stopLogin(); setInputValue(""); setLoginLink(null); setProgress(""); setInfo([]); setLoginState({ phase: "idle" }); }}
            style={{ padding: "5px 12px", background: "none", border: "1px solid var(--border)", borderRadius: 5, color: "var(--text-muted)", cursor: "pointer", fontSize: 12 }}
          >
            Cancel
          </button>
        ) : (
          <>
            {provider.loggedIn && provider.supportsRefresh !== false && <button
              onClick={handleRefreshModels}
              disabled={refreshingModels}
              aria-busy={refreshingModels}
              style={{ padding: "5px 14px", background: "var(--accent)", border: "1px solid var(--accent)", borderRadius: 5, color: "#fff", cursor: refreshingModels ? "wait" : "pointer", fontSize: 12, fontWeight: 600, opacity: refreshingModels ? 0.65 : 1 }}
            >
              {t(refreshingModels ? "models.refreshingModels" : "models.refreshModels")}
            </button>}
            <button
              onClick={handleLogin}
              disabled={refreshingModels}
              style={{ padding: "5px 14px", background: provider.loggedIn ? "none" : "var(--accent)", border: `1px solid ${provider.loggedIn ? "var(--border)" : "var(--accent)"}`, borderRadius: 5, color: provider.loggedIn ? "var(--text-muted)" : "#fff", cursor: refreshingModels ? "not-allowed" : "pointer", fontSize: 12, fontWeight: provider.loggedIn ? 400 : 600, opacity: refreshingModels ? 0.65 : 1 }}
            >
              {provider.loggedIn ? t("auth.reauthenticate") : provider.loginLabel}
            </button>
            {provider.loggedIn && (
              <button
                onClick={handleLogout}
                disabled={refreshingModels}
                style={{ padding: "5px 12px", background: "none", border: "1px solid rgba(239,68,68,0.3)", borderRadius: 5, color: "#ef4444", cursor: refreshingModels ? "not-allowed" : "pointer", fontSize: 12, opacity: refreshingModels ? 0.65 : 1 }}
              >
                Disconnect
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ── API Key detail ────────────────────────────────────────────────────────────

function ApiKeyDetail({ provider, onRefresh }: { provider: ApiKeyProvider; onRefresh: () => void }) {
  const { t } = useI18n();
  const isLlama = provider.id === "llama.cpp";
  const [serverUrl, setServerUrl] = useState(provider.serverUrl ?? "http://127.0.0.1:9931");
  const [apiKey, setApiKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedOk, setSavedOk] = useState(false);

  // Keyed by provider ID; a refreshed address must not clear a catalog error.
  useEffect(() => {
    setServerUrl(provider.serverUrl ?? "http://127.0.0.1:9931");
  }, [provider.serverUrl]);

  const handleSave = useCallback(async () => {
    if (isLlama ? !serverUrl.trim() : !apiKey.trim()) return;
    if (provider.storedType === "oauth" && !window.confirm(t("auth.confirmReplaceOAuth", { provider: provider.displayName }))) return;
    setSaving(true);
    setError(null);
    setSavedOk(false);
    try {
      const res = await fetch(`/api/auth/api-key/${encodeURIComponent(provider.id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: apiKey.trim(), replaceOAuth: provider.storedType === "oauth",
          ...(isLlama ? { serverUrl: serverUrl.trim() } : {}) }),
      });
      const d = await res.json() as { success?: boolean; error?: string; refreshed?: boolean };
      if (!res.ok || d.error) {
        setError(t(d.error ?? "auth.credentialsWriteFailed"));
      } else {
        setApiKey("");
        if (d.refreshed === false) setError(t("models.llamaRefreshFailed"));
        setSavedOk(true);
        setTimeout(() => setSavedOk(false), 2000);
        onRefresh();
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }, [apiKey, isLlama, serverUrl, provider.id, provider.displayName, provider.storedType, onRefresh, t]);

  const handleRemove = useCallback(async () => {
    setRemoving(true);
    setError(null);
    try {
      const res = await fetch(`/api/auth/api-key/${encodeURIComponent(provider.id)}`, { method: "DELETE" });
      const d = await res.json() as { success?: boolean; error?: string };
      if (!res.ok || d.error) setError(t(d.error ?? "auth.credentialsWriteFailed"));
      else { setApiKey(""); setSavedOk(false); onRefresh(); }
    } catch (e) {
      setError(String(e));
    } finally {
      setRemoving(false);
    }
  }, [provider.id, onRefresh]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <SectionTitle>{isLlama ? provider.displayName : "API Key"}</SectionTitle>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 7, height: 7, borderRadius: "50%", background: provider.configured ? "#4ade80" : "var(--border)", display: "inline-block" }} />
          <span style={{ fontSize: 11, color: provider.configured ? "#4ade80" : "var(--text-dim)" }}>
            {provider.configured ? "configured" : provider.storedType === "api_key" ? t("auth.savedKeyUnavailable") : "not configured"}
          </span>
        </div>
      </div>


      {isLlama ? <LlamaServerForm url={serverUrl} apiKey={apiKey} onUrl={setServerUrl} onKey={setApiKey}
        onSave={handleSave} onRemove={provider.storedType === "api_key" ? handleRemove : undefined}
        busy={saving || removing} error={error ?? ""}
        canSave={!!serverUrl.trim() && !savedOk && (serverUrl.trim() !== provider.serverUrl || !!apiKey.trim())}
        urlLabel={t("models.llamaUrl")} keyLabel={t("models.llamaKey")} removeLabel={t("general.remove")}
        saveLabel={t(saving ? "models.saving" : savedOk ? "models.saved" : "general.save")} /> : <>
      <Field label="API Key">
        <div style={{ display: "flex", gap: 6 }}>
          <SecretTextInput
            value={apiKey}
            onChange={setApiKey}
            onKeyDown={(e) => { if (e.key === "Enter" && apiKey.trim()) handleSave(); }}
            placeholder={provider.storedType === "api_key" ? "Enter new key to replace…" : "sk-…"}
            style={{ flex: 1 }}
            autoComplete="off"
            spellCheck={false}
            mono
          />
          <button
            onClick={handleSave}
            disabled={saving || !apiKey.trim() || savedOk}
            style={{
              padding: "6px 12px",
              background: savedOk ? "#16a34a" : apiKey.trim() ? "var(--accent)" : "var(--bg-panel)",
              border: "none", borderRadius: 5,
              color: (apiKey.trim() || savedOk) ? "#fff" : "var(--text-dim)",
              cursor: (saving || !apiKey.trim() || savedOk) ? "not-allowed" : "pointer",
              fontSize: 12, fontWeight: 600, flexShrink: 0,
              display: "flex", alignItems: "center", gap: 5,
            }}
          >
            {savedOk && (
              <CheckIcon size={12} strokeWidth={3} aria-hidden="true" />
            )}
            {savedOk ? t("models.saved") : saving ? t("models.saving") : t("general.save")}
          </button>
        </div>
      </Field>

      {error && <p style={{ margin: 0, fontSize: 12, color: "#f87171" }}>{error}</p>}

      {provider.storedType === "api_key" && (
        <button
          onClick={handleRemove}
          disabled={removing}
          style={{
            alignSelf: "flex-start", padding: "5px 12px",
            background: "none", border: "1px solid rgba(239,68,68,0.3)",
            borderRadius: 5, color: "#ef4444",
            cursor: removing ? "not-allowed" : "pointer", fontSize: 12,
          }}
        >
          {removing ? "Removing…" : "Disconnect"}
        </button>
      )}
      </>}
    </div>
  );
}

// ── Provider icon ─────────────────────────────────────────────────────────────

function ProviderIcon({ id, size }: { id: string; size: number }) {
  const pi = PROVIDER_ICONS[id];
  if (!pi) {
    const label = id
      .split(/[-_]/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase() || "?";
    return (
      <span
        aria-hidden="true"
        style={{
          width: size,
          height: size,
          border: "1px solid var(--border)",
          borderRadius: 4,
          color: "var(--text-dim)",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
          fontSize: Math.max(8, Math.floor(size * 0.42)),
          fontWeight: 700,
          lineHeight: 1,
        }}
      >
        {label}
      </span>
    );
  }
  // Color icons: self-colored SVG, no wrapper needed
  if (pi.hasColor) return <pi.Icon size={size} />;
  // Mono icons: use currentColor so they adapt to light/dark theme
  return <pi.Icon size={size} style={{ color: "var(--text-muted)" }} />;
}

// ── Add provider picker ───────────────────────────────────────────────────────

interface AddProviderPickerProps {
  oauthProviders: OAuthProvider[];
  apiKeyProviders: ApiKeyProvider[];
  onSelectOAuth: (id: string) => void;
  onSelectApiKey: (id: string) => void;
  onAddCustom: () => void;
  onClose: () => void;
}

function AddProviderPicker({
  oauthProviders, apiKeyProviders,
  onSelectOAuth, onSelectApiKey, onAddCustom, onClose,
}: AddProviderPickerProps) {
  const backdrop = useBackdropDismiss(onClose);
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { setTimeout(() => inputRef.current?.focus(), 30); }, []);

  const q = search.trim().toLowerCase();

  const availableOAuth = oauthProviders.filter((p) => !p.loggedIn && (!q || p.name.toLowerCase().includes(q)));
  const availableApiKey = apiKeyProviders.filter((p) => !hasApiKeyEntry(p) && (!q || p.displayName.toLowerCase().includes(q) || p.id.toLowerCase().includes(q)));
  const showCustom = !q || "custom".includes(q) || "openai-compatible".includes(q) || "anthropic-compatible".includes(q);

  const totalCount = availableOAuth.length + availableApiKey.length + (showCustom ? 1 : 0);

  const cardStyle: React.CSSProperties = {
    display: "flex", flexDirection: "row", alignItems: "center", gap: 8,
    padding: "10px 12px",
    background: "var(--bg-panel)",
    border: "1px solid var(--border)",
    borderRadius: 7,
    boxSizing: "border-box",
    cursor: "pointer",
    minWidth: 0,
    textAlign: "left",
    transition: "border-color 0.12s, background 0.12s",
    width: "100%",
  };



  return (
    <div
      style={{ position: "fixed", inset: 0, zIndex: 1100, background: "rgba(0,0,0,0.4)", display: "flex", alignItems: "center", justifyContent: "center" }}
      {...backdrop}
    >
      <div className="modal-surface" style={{ width: 820, maxWidth: "calc(100vw - 32px)", maxHeight: "min(72vh, calc(100vh - 32px))", background: "var(--bg)", border: "1px solid var(--border)", borderRadius: 10, display: "flex", flexDirection: "column", boxShadow: "0 8px 32px rgba(0,0,0,0.22)", overflow: "hidden" }}>
        {/* Search */}
        <div style={{ padding: "10px 14px", borderBottom: "1px solid var(--border)", flexShrink: 0, display: "flex", alignItems: "center", gap: 8 }}>
          <Search size={13} strokeWidth={2} aria-hidden="true" style={{ color: "var(--text-dim)", flexShrink: 0 }} />
          <input
            ref={inputRef}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
            placeholder={t("models.searchProviders")}
            style={{ flex: 1, background: "none", border: "none", outline: "none", color: "var(--text)", fontSize: 13, boxSizing: "border-box" }}
          />
        </div>

        {/* Card grid */}
        <div style={{ flex: 1, overflowY: "auto", padding: 14 }}>
          {totalCount === 0 ? (
            <div style={{ padding: "20px 0", fontSize: 12, color: "var(--text-dim)", textAlign: "center" }}>{t("models.noMatchingProviders")}</div>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(240px, 100%), 1fr))", gap: 8 }}>
              {showCustom && (
                <div style={{ gridColumn: "1 / -1", fontSize: 10, fontWeight: 600, color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: "0.07em" }}>Custom</div>
              )}
              {showCustom && (
                <button
                  onClick={() => { onAddCustom(); onClose(); }}
                  style={cardStyle}
                  onMouseEnter={(e) => { e.currentTarget.style.borderColor = "var(--accent)"; e.currentTarget.style.background = "var(--bg-hover)"; }}
                  onMouseLeave={(e) => { e.currentTarget.style.borderColor = "var(--border)"; e.currentTarget.style.background = "var(--bg-panel)"; }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text)", lineHeight: 1.3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>OpenAI / Anthropic compatible</div>
                    <div style={{ fontSize: 10, color: "var(--text-dim)", marginTop: 2 }}>Custom endpoint format</div>
                  </div>
                  <span style={{ width: 26, height: 26, borderRadius: 5, background: "var(--bg-hover)", border: "1px dashed var(--border)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                    <Plus size={13} strokeWidth={2} aria-hidden="true" style={{ color: "var(--text-dim)" }} />
                  </span>
                </button>
              )}

              {availableOAuth.length > 0 && (
                <div style={{ gridColumn: "1 / -1", paddingTop: showCustom ? 6 : 0, fontSize: 10, fontWeight: 600, color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: "0.07em" }}>{t("auth.accountSignIn")}</div>
              )}
              {availableOAuth.map((p) => (
                <button key={p.id} onClick={() => { onSelectOAuth(p.id); onClose(); }}
                  style={cardStyle}
                  onMouseEnter={(e) => { e.currentTarget.style.borderColor = "var(--accent)"; e.currentTarget.style.background = "var(--bg-hover)"; }}
                  onMouseLeave={(e) => { e.currentTarget.style.borderColor = "var(--border)"; e.currentTarget.style.background = "var(--bg-panel)"; }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text)", lineHeight: 1.3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.name}</div>
                    <div style={{ fontSize: 10, color: "var(--text-dim)", marginTop: 2 }}>OAuth</div>
                  </div>
                  <ProviderIcon id={p.id} size={28} />
                </button>
              ))}

              {availableApiKey.length > 0 && (
                <div style={{ gridColumn: "1 / -1", paddingTop: availableOAuth.length > 0 ? 6 : 0, fontSize: 10, fontWeight: 600, color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: "0.07em" }}>API Key</div>
              )}
              {availableApiKey.map((p) => (
                <button key={p.id} onClick={() => { onSelectApiKey(p.id); onClose(); }}
                  style={cardStyle}
                  onMouseEnter={(e) => { e.currentTarget.style.borderColor = "var(--accent)"; e.currentTarget.style.background = "var(--bg-hover)"; }}
                  onMouseLeave={(e) => { e.currentTarget.style.borderColor = "var(--border)"; e.currentTarget.style.background = "var(--bg-panel)"; }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text)", lineHeight: 1.3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.displayName}</div>
                    <div style={{ fontSize: 10, color: "var(--text-dim)", marginTop: 2 }}>{p.id === "llama.cpp" ? t("models.llamaKey") : p.modelCounts ? `${p.modelCounts.chat} chat · ${p.modelCounts.classifier} classifier · ${p.modelCounts.image} image` : `${p.modelCount} models`}</div>
                  </div>
                  <ProviderIcon id={p.id} size={28} />
                </button>
              ))}

            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export function ModelsConfig({ onClose, variant = "modal" }: { onClose: () => void; variant?: "modal" | "inline" }) {
  const backdrop = useBackdropDismiss(onClose);
  const isMobile = useIsMobile();
  const { t } = useI18n();
  const [config, setConfig] = useState<ModelsJson>({ providers: {} });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [savedOk, setSavedOk] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [mobileDetail, setMobileDetail] = useState(false);
  const editing = selection?.type === "model" && (!isMobile || mobileDetail) ? selection : undefined;
  const providerCatalog = useProviderCatalog(editing?.providerName, editing?.index,
    editing ? config.providers?.[editing.providerName] : undefined);
  const mobileBodyRef = useDirectionalTransition(mobileDetail, mobileDetail ? "forward" : "backward", isMobile);
  const [oauthProviders, setOauthProviders] = useState<OAuthProvider[]>([]);
  const [apiKeyProviders, setApiKeyProviders] = useState<ApiKeyProvider[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [catalogRevision, setCatalogRevision] = useState(0);

  const openSelection = useCallback((sel: Selection) => {
    setSelection(sel);
    if (isMobile) setMobileDetail(true);
  }, [isMobile]);

  const selectOAuthProvider = useCallback((id: string) => {
    openSelection({ type: "oauth", providerId: id });
  }, [openSelection]);

  const selectApiKeyProvider = useCallback((id: string) => {
    openSelection({ type: "apikey", providerId: id });
  }, [openSelection]);

  const loadOAuthProviders = useCallback(() => {
    fetch("/api/auth/providers")
      .then((r) => r.json())
      .then((d: { providers: OAuthProvider[] }) => setOauthProviders(d.providers))
      .catch(() => {});
  }, []);

  const loadApiKeyProviders = useCallback(() => {
    fetch("/api/auth/all-providers")
      .then((r) => r.json())
      .then((d: { providers: ApiKeyProvider[] }) => setApiKeyProviders(d.providers))
      .catch(() => {});
  }, []);

  useEffect(() => {
    fetch("/api/models-config")
      .then(async (r) => {
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || t("models.configReadFailed"));
        return data;
      })
      .then((d: ModelsJson) => {
        const normalized = d.providers ? d : { ...d, providers: {} };
        setConfig(normalized);
        setConfigLoaded(true);
        const keys = Object.keys(normalized.providers ?? {});
        if (keys.length > 0) setSelection({ type: "provider", name: keys[0] });
      })
      .catch((error) => setSaveError(error instanceof Error ? error.message : t("models.configReadFailed")))
      .finally(() => setLoading(false));
    loadOAuthProviders();
    loadApiKeyProviders();
  }, [loadOAuthProviders, loadApiKeyProviders]);

  const addCustomProvider = useCallback(() => {
    let finalName = "new-provider";
    let n = 1;
    while (config.providers?.[finalName]) finalName = `new-provider-${n++}`;
    setConfig((prev) => ({ ...prev, providers: { ...(prev.providers ?? {}), [finalName]: { api: "openai-completions" } } }));
    openSelection({ type: "provider", name: finalName });
  }, [config.providers, openSelection]);

  const updateProvider = useCallback((name: string, p: ProviderEntry) => {
    setConfig((prev) => ({ ...prev, providers: { ...(prev.providers ?? {}), [name]: p } }));
  }, []);

  const renameProvider = useCallback((oldName: string, newName: string) => {
    if (oldName !== newName && config.providers?.[newName]) {
      setSaveError(t("models.duplicateProvider")); return;
    }
    setConfig((prev) => {
      const entries = Object.entries(prev.providers ?? {});
      const idx = entries.findIndex(([k]) => k === oldName);
      if (idx === -1) return prev;
      entries[idx] = [newName, entries[idx][1]];
      return { ...prev, providers: Object.fromEntries(entries) };
    });
    setSelection((prev) => {
      if (!prev) return prev;
      if (prev.type === "provider" && prev.name === oldName) return { type: "provider", name: newName };
      if (prev.type === "model" && prev.providerName === oldName) return { ...prev, providerName: newName };
      return prev;
    });
  }, [config.providers, t]);

  const deleteProvider = useCallback((name: string) => {
    setConfig((prev) => {
      const providers = { ...(prev.providers ?? {}) };
      delete providers[name];
      return { ...prev, providers };
    });
    setConfig((prev) => {
      const remaining = Object.keys(prev.providers ?? {});
      setSelection(remaining.length > 0 ? { type: "provider", name: remaining[0] } : null);
      return prev;
    });
    if (isMobile) setMobileDetail(false);
  }, [isMobile]);

  const addModel = useCallback((providerName: string) => {
    const index = config.providers?.[providerName]?.models?.length ?? 0;
    setConfig((prev) => {
      const provider = prev.providers?.[providerName] ?? {};
      const models = [...(provider.models ?? []), { id: "" }];
      return { ...prev, providers: { ...(prev.providers ?? {}), [providerName]: { ...provider, models } } };
    });
    openSelection({ type: "model", providerName, index });
  }, [config.providers, openSelection]);

  const updateModel = useCallback((providerName: string, index: number, m: ModelEntry) => {
    setConfig((prev) => {
      const provider = prev.providers?.[providerName] ?? {};
      const models = [...(provider.models ?? [])];
      models[index] = m;
      return { ...prev, providers: { ...(prev.providers ?? {}), [providerName]: { ...provider, models } } };
    });
  }, []);

  const removeModel = useCallback((providerName: string, index: number) => {
    setConfig((prev) => {
      const provider = prev.providers?.[providerName] ?? {};
      const models = [...(provider.models ?? [])];
      models.splice(index, 1);
      return { ...prev, providers: { ...(prev.providers ?? {}), [providerName]: { ...provider, models: models.length ? models : undefined } } };
    });
    setSelection({ type: "provider", name: providerName });
    if (isMobile) setMobileDetail(false);
  }, [isMobile]);

  const handleSave = useCallback(async () => {
    setSaving(true);
    setSaveError(null);
    setSavedOk(false);
    try {
      const res = await fetch("/api/models-config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(config),
      });
      const d = await res.json() as { success?: boolean; error?: string };
      if (!res.ok || d.error) setSaveError(d.error ?? `HTTP ${res.status}`);
      else {
        void invalidateChatModels();
        setSavedOk(true); setCatalogRevision((revision) => revision + 1);
        loadOAuthProviders(); loadApiKeyProviders();
        setTimeout(() => setSavedOk(false), 2000);
      }
    } catch (e) {
      setSaveError(String(e));
    } finally {
      setSaving(false);
    }
  }, [config, loadOAuthProviders, loadApiKeyProviders]);

  const providers = Object.entries(config.providers ?? {});
  const activeOAuth = oauthProviders.filter((p) => p.loggedIn);
  const activeApiKey = apiKeyProviders.filter(hasApiKeyEntry);

  const refreshAuth = () => {
    void invalidateChatModels();
    loadOAuthProviders();
    loadApiKeyProviders();
    setCatalogRevision((revision) => revision + 1);
  };

  // Resolve current detail
  const detailContent = (() => {
    if (!selection) return null;
    if (selection.type === "oauth") {
      const p = oauthProviders.find((p) => p.id === selection.providerId);
      if (!p) return null;
      return <div><OAuthDetail key={p.id} provider={p} onRefresh={refreshAuth} /><ProviderModelCatalog key={`${p.id}:${p.loggedIn}:${p.storedType}:${catalogRevision}`} providerId={p.id} /></div>;
    }
    if (selection.type === "apikey") {
      const p = apiKeyProviders.find((p) => p.id === selection.providerId);
      if (!p) return null;
      return <div><ApiKeyDetail key={p.id} provider={p} onRefresh={refreshAuth} /><ProviderModelCatalog key={`${p.id}:${p.configured}:${p.storedType}:${catalogRevision}`} providerId={p.id} /></div>;
    }
    if (selection.type === "provider") {
      const provider = config.providers?.[selection.name];
      if (!provider) return null;
      return (
        <div><ProviderDetail
          key={selection.name}
          name={selection.name}
          provider={provider}
          onChange={(p) => updateProvider(selection.name, p)}
          onRename={(n) => renameProvider(selection.name, n)}
          onDelete={() => deleteProvider(selection.name)}
        /><ProviderModelCatalog key={`${selection.name}:${catalogRevision}`} providerId={selection.name} /></div>
      );
    }
    const provider = config.providers?.[selection.providerName];
    const model = provider?.models?.[selection.index];
    if (!model) return null;
    return (
      <ModelDetail
        key={`${selection.providerName}-${selection.index}`}
        providerName={selection.providerName}
        provider={provider}
        model={model}
        catalog={providerCatalog}
        onChange={(m) => updateModel(selection.providerName, selection.index, m)}
        onDelete={() => removeModel(selection.providerName, selection.index)}
      />
    );
  })();

  // Build the body content (shared between modal and inline)
  const bodyContent = (
    <div className="modal-surface" style={{ width: "100%", maxWidth: "100%", height: "100%", background: "var(--bg)", border: variant === "inline" ? "none" : "1px solid var(--border)", borderRadius: variant === "inline" ? 0 : 10, display: "flex", flexDirection: "column", boxShadow: variant === "inline" ? "none" : "0 8px 32px rgba(0,0,0,0.18)", overflow: "hidden" }}>

        {variant !== "inline" && (
        /* Header */
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 18px", borderBottom: "1px solid var(--border)", flexShrink: 0 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
            <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text)" }}>{t("models.title")}</span>
            <code style={{ fontSize: 11, color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}>~/.pi/agent/models.json</code>
          </div>
          <button onClick={onClose} aria-label={t("models.closeConfiguration")} style={{ display: "grid", placeItems: "center", background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer", padding: "2px 6px" }}><X size={18} aria-hidden="true" /></button>
        </div>
        )}

        {/* Body */}
        <div ref={mobileBodyRef} style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: isMobile ? "column" : "row", overflow: "hidden" }}>

          {/* Left: tree */}
          {(!isMobile || !mobileDetail) && (
          <div style={{
            width: isMobile ? "100%" : 210,
            flex: isMobile ? 1 : "0 0 210px",
            minHeight: 0,
            borderRight: isMobile ? "none" : "1px solid var(--border)",
            display: "flex", flexDirection: "column", background: "var(--bg-panel)",
          }}>
            <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "8px 6px" }}>
              {/* Active OAuth accounts */}
              {activeOAuth.map((p) => {
                const isSelected = selection?.type === "oauth" && selection.providerId === p.id;
                return (
                  <div
                    key={p.id}
                    onClick={() => selectOAuthProvider(p.id)}
                    style={{ display: "flex", alignItems: "center", gap: 7, padding: "5px 8px", borderRadius: 5, cursor: "pointer", background: isSelected ? "var(--bg-selected)" : "none" }}
                    onMouseEnter={(e) => { if (!isSelected) e.currentTarget.style.background = "var(--bg-hover)"; }}
                    onMouseLeave={(e) => { if (!isSelected) e.currentTarget.style.background = "none"; }}
                  >
                    <ProviderIcon id={p.id} size={16} />
                    <span style={{ fontSize: 12, color: "var(--text)", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.name}</span>
                  </div>
                );
              })}

              {/* Active API key providers */}
              {activeApiKey.map((p) => {
                const isSelected = selection?.type === "apikey" && selection.providerId === p.id;
                return (
                  <div
                    key={p.id}
                    onClick={() => selectApiKeyProvider(p.id)}
                    style={{ display: "flex", alignItems: "center", gap: 7, padding: "5px 8px", borderRadius: 5, cursor: "pointer", background: isSelected ? "var(--bg-selected)" : "none" }}
                    onMouseEnter={(e) => { if (!isSelected) e.currentTarget.style.background = "var(--bg-hover)"; }}
                    onMouseLeave={(e) => { if (!isSelected) e.currentTarget.style.background = "none"; }}
                  >
                    <ProviderIcon id={p.id} size={16} />
                    <span style={{ fontSize: 12, color: "var(--text)", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.displayName}</span>
                  </div>
                );
              })}

              {/* Divider before custom providers, only when there are active managed providers */}
              {(activeOAuth.length > 0 || activeApiKey.length > 0) && providers.length > 0 && (
                <div style={{ margin: "4px 8px", borderTop: "1px solid var(--border)" }} />
              )}

              {/* Custom providers */}
              {loading ? (
                <div style={{ padding: "10px 8px", fontSize: 12, color: "var(--text-muted)" }}>{t("models.loading")}</div>
              ) : providers.map(([pName, pData]) => {
                const isProviderSelected = selection?.type === "provider" && selection.name === pName;
                const models = pData.models ?? [];
                return (
                  <div key={pName} style={{ marginBottom: 2 }}>
                    {/* Provider row */}
                    <div
                      onClick={() => openSelection({ type: "provider", name: pName })}
                      style={{ display: "flex", alignItems: "center", gap: 6, padding: "7px 8px", borderRadius: 5, cursor: "pointer", background: isProviderSelected ? "var(--bg-selected)" : "none" }}
                      onMouseEnter={(e) => { if (!isProviderSelected) e.currentTarget.style.background = "var(--bg-hover)"; }}
                      onMouseLeave={(e) => { if (!isProviderSelected) e.currentTarget.style.background = "none"; }}
                    >
                      <Cpu size={11} strokeWidth={2} aria-hidden="true" style={{ color: "var(--text-dim)", flexShrink: 0 }} />
                      <span style={{ fontSize: 12, fontWeight: isProviderSelected ? 600 : 400, color: "var(--text)", fontFamily: "var(--font-mono)", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {pName}
                      </span>
                    </div>

                    {/* Model rows */}
                    {models.map((m, i) => {
                      const isModelSelected = selection?.type === "model" && selection.providerName === pName && selection.index === i;
                      return (
                        <div
                          key={i}
                          onClick={() => openSelection({ type: "model", providerName: pName, index: i })}
                          style={{ display: "flex", alignItems: "center", gap: 6, padding: "5px 8px 5px 26px", borderRadius: 5, cursor: "pointer", background: isModelSelected ? "var(--bg-selected)" : "none" }}
                          onMouseEnter={(e) => { if (!isModelSelected) e.currentTarget.style.background = "var(--bg-hover)"; }}
                          onMouseLeave={(e) => { if (!isModelSelected) e.currentTarget.style.background = "none"; }}
                        >
                          <span style={{ fontSize: 11, fontFamily: "var(--font-mono)", color: m.id ? "var(--text-muted)" : "var(--text-dim)", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {m.id || t("models.newModel")} · {m.type ?? "chat"}
                          </span>
                          {(m.type ?? "chat") === "chat" && m.reasoning && (
                            <span style={{ fontSize: 9, padding: "1px 4px", background: "rgba(99,102,241,0.12)", color: "rgba(99,102,241,0.8)", borderRadius: 3, flexShrink: 0 }}>T</span>
                          )}
                        </div>
                      );
                    })}

                    {/* Add model button */}
                    <div
                      onClick={(e) => { e.stopPropagation(); addModel(pName); }}
                      style={{ display: "flex", alignItems: "center", gap: 4, padding: "4px 8px 4px 26px", borderRadius: 5, cursor: "pointer", color: "var(--text-dim)" }}
                      onMouseEnter={(e) => { e.currentTarget.style.color = "var(--accent)"; e.currentTarget.style.background = "var(--bg-hover)"; }}
                      onMouseLeave={(e) => { e.currentTarget.style.color = "var(--text-dim)"; e.currentTarget.style.background = "none"; }}
                    >
                      <span style={{ fontSize: 11 }}>{t("models.addModel")}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Add provider */}
            <div style={{ borderTop: "1px solid var(--border)", padding: "8px 6px", flexShrink: 0 }}>
              <button onClick={() => setPickerOpen(true)} style={{
                display: "flex", alignItems: "center", justifyContent: "center", gap: 5,
                width: "100%", padding: "6px 0", background: "none", border: "1px dashed var(--border)", borderRadius: 5,
                color: "var(--text-muted)", cursor: "pointer", fontSize: 12,
              }}
                onMouseEnter={(e) => { e.currentTarget.style.borderColor = "var(--accent)"; e.currentTarget.style.color = "var(--accent)"; }}
                onMouseLeave={(e) => { e.currentTarget.style.borderColor = "var(--border)"; e.currentTarget.style.color = "var(--text-muted)"; }}
              >
                {t("models.addProvider")}
              </button>
            </div>
          </div>

          )}

          {/* Right: detail */}
          {(!isMobile || (mobileDetail && selection)) && (
          <div style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column" }}>
            {isMobile && (
              <div style={{ flexShrink: 0, padding: "4px 12px", borderBottom: "1px solid var(--border)" }}>
                <button
                  type="button"
                  onClick={() => setMobileDetail(false)}
                  style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 44, padding: "6px 0", background: "none", border: "none", color: "var(--text)", cursor: "pointer", fontSize: 13 }}
                >
                  <ArrowLeft size={16} aria-hidden="true" />
                  {t("models.backToProviders")}
                </button>
              </div>
            )}
            <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 20 }}>
              {loading ? null : detailContent ?? (
                <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-dim)", fontSize: 13 }}>
                  {t("models.selectProviderOrModel")}
                </div>
              )}
            </div>
          </div>
          )}
        </div>

        {/* Footer */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 10, padding: "10px 18px", borderTop: "1px solid var(--border)", flexShrink: 0 }}>
          {saveError && <span style={{ fontSize: 12, color: "#f87171", flex: 1 }}>{saveError}</span>}
          <button onClick={onClose} style={{ padding: "6px 14px", background: "none", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text-muted)", cursor: "pointer", fontSize: 13 }}>
            {t("models.cancel")}
          </button>
          <button onClick={handleSave} disabled={!configLoaded || saving || savedOk} style={{
            position: "relative",
            padding: "6px 16px",
            minWidth: 92,
            background: savedOk ? "#16a34a" : saving ? "var(--bg-panel)" : "var(--accent)",
            border: "none", borderRadius: 6,
            color: savedOk ? "#fff" : saving ? "var(--text-muted)" : "#fff",
            cursor: (!configLoaded || saving || savedOk) ? "default" : "pointer", fontSize: 13, fontWeight: 600,
            display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6,
            transition: "background-color 0.2s ease, color 0.2s ease",
            animation: savedOk ? "saved-pop 0.45s ease" : undefined,
          }}>
            {savedOk && (
              <CheckIcon size={14} strokeWidth={3} aria-hidden="true" style={{ animation: "saved-pop 0.35s ease forwards", flexShrink: 0 }} />
            )}
            <span>{savedOk ? t("models.saved") : saving ? t("models.saving") : t("models.save")}</span>
          </button>
        </div>
      </div>
  );

  if (variant === "inline") {
    return (
      <>
        {bodyContent}
        {pickerOpen && (
          <AddProviderPicker
            oauthProviders={oauthProviders}
            apiKeyProviders={apiKeyProviders}
            onSelectOAuth={selectOAuthProvider}
            onSelectApiKey={selectApiKeyProvider}
            onAddCustom={addCustomProvider}
            onClose={() => setPickerOpen(false)}
          />
        )}
      </>
    );
  }

  return (
    <>
    <div style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(0,0,0,0.35)", display: "flex", alignItems: "center", justifyContent: "center" }}
      {...backdrop}>
      {bodyContent}
    </div>
    {pickerOpen && (
      <AddProviderPicker
        oauthProviders={oauthProviders}
        apiKeyProviders={apiKeyProviders}
        onSelectOAuth={selectOAuthProvider}
        onSelectApiKey={selectApiKeyProvider}
        onAddCustom={addCustomProvider}
        onClose={() => setPickerOpen(false)}
      />
    )}
    </>
  );
}

export function ModelsConfigTab({ onClose, onChanged }: { onClose: () => void; onChanged?: () => void }) {
  const handleClose = () => {
    onChanged?.();
    onClose();
  };
  return <ModelsConfig onClose={handleClose} variant="inline" />;
}
