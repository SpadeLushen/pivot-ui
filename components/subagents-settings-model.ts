import type { SubagentsCopy } from "@/lib/i18n/subagents";
import { THINKING_LEVEL_OPTIONS } from "@/lib/thinking-levels";
import { splitModelRef, type SubagentModelCatalogEntry } from "./SubagentsModelCombobox";

export type SubagentsListLayout = "branch" | "flat";
export type SubagentsOpenTarget = "main" | "right";
export type SubagentsPaneId = "general" | "roles" | "extensions";

export interface SubagentRoleConfig {
  name: string;
  description: string;
  appendSystemPrompt: string;
  model: string;
  thinkingLevel: string;
  enabled: boolean;
}

export interface SubagentRoleDraft extends SubagentRoleConfig {
  uid: string;
}

export interface SubagentsConfig {
  enabled: boolean;
  maxConcurrent: number;
  showInList: boolean;
  showRunningOnly: boolean;
  listLayout: SubagentsListLayout;
  openTarget: SubagentsOpenTarget;
  agents: SubagentRoleConfig[];
  childExtensions: string[];
}

export interface SubagentsDraftState extends Omit<SubagentsConfig, "agents"> {
  agents: SubagentRoleDraft[];
}

export interface SubagentExtensionOption {
  id: string;
  label: string;
}

export interface SubagentsConfigResponse {
  config?: Partial<SubagentsConfig>;
  revision?: string;
  extensions?: SubagentExtensionOption[];
  error?: string;
}

export interface SubagentRoleErrors {
  name?: string;
  description?: string;
  model?: string;
}

export interface SubagentsValidationResult {
  maxConcurrent: string;
  roles: Record<string, SubagentRoleErrors>;
  firstError:
    | { pane: "general"; message: string }
    | { pane: "roles"; uid: string; message: string }
    | null;
}

export interface SubagentExtensionRow {
  id: string;
  name: string;
  scope: string;
  source: string;
  path: string;
  available: boolean;
  selected: boolean;
}

export const DEFAULT_SUBAGENTS_CONFIG: SubagentsConfig = {
  enabled: false,
  maxConcurrent: 1,
  showInList: true,
  showRunningOnly: false,
  listLayout: "branch",
  openTarget: "main",
  agents: [],
  childExtensions: [],
};

export function uniqueStrings(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of values) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

export function normalizeRole(raw: unknown): SubagentRoleConfig {
  const record = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const thinkingRaw = typeof record.thinkingLevel === "string" ? record.thinkingLevel.trim() : "";
  return {
    name: typeof record.name === "string" ? record.name : "",
    description: typeof record.description === "string" ? record.description : "",
    appendSystemPrompt: typeof record.appendSystemPrompt === "string" ? record.appendSystemPrompt : "",
    model: typeof record.model === "string" ? record.model : "",
    thinkingLevel: thinkingRaw || "auto",
    enabled: typeof record.enabled === "boolean" ? record.enabled : true,
  };
}

export function normalizeConfig(raw: unknown): SubagentsConfig {
  const record = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const maxRaw = typeof record.maxConcurrent === "number" ? record.maxConcurrent : Number(record.maxConcurrent);
  const maxConcurrent =
    Number.isInteger(maxRaw) && maxRaw >= 1 && maxRaw <= 16
      ? maxRaw
      : DEFAULT_SUBAGENTS_CONFIG.maxConcurrent;
  return {
    enabled: typeof record.enabled === "boolean" ? record.enabled : DEFAULT_SUBAGENTS_CONFIG.enabled,
    maxConcurrent,
    showInList: typeof record.showInList === "boolean" ? record.showInList : DEFAULT_SUBAGENTS_CONFIG.showInList,
    showRunningOnly: record.showRunningOnly === true,
    listLayout: record.listLayout === "flat" ? "flat" : "branch",
    openTarget: record.openTarget === "right" ? "right" : "main",
    agents: Array.isArray(record.agents) ? record.agents.map(normalizeRole) : [],
    childExtensions: uniqueStrings(record.childExtensions),
  };
}

export function toDraftState(config: SubagentsConfig, seedPrefix: string): SubagentsDraftState {
  return {
    enabled: config.enabled,
    maxConcurrent: config.maxConcurrent,
    showInList: config.showInList,
    showRunningOnly: config.showRunningOnly,
    listLayout: config.listLayout,
    openTarget: config.openTarget,
    agents: config.agents.map((agent, idx) => ({
      ...agent,
      uid: `${seedPrefix}-${idx}`,
    })),
    childExtensions: [...config.childExtensions],
  };
}

export function cloneDraftState(state: SubagentsDraftState): SubagentsDraftState {
  return {
    ...state,
    agents: state.agents.map((agent) => ({ ...agent })),
    childExtensions: [...state.childExtensions],
  };
}

export function normalizeExtensions(raw: unknown): SubagentExtensionOption[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: SubagentExtensionOption[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id.trim() : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const label = typeof record.label === "string" && record.label.trim() ? record.label.trim() : id;
    result.push({ id, label });
  }
  return result;
}

export function extractModelsPayload(payload: unknown): {
  models: SubagentModelCatalogEntry[];
  thinkingLevels: Record<string, string[]>;
} {
  if (!payload || typeof payload !== "object") {
    return { models: [], thinkingLevels: {} };
  }
  const record = payload as Record<string, unknown>;
  const candidates = Array.isArray(record.modelList)
    ? record.modelList
    : Array.isArray(record.models)
      ? record.models
      : [];
  const seen = new Set<string>();
  const models: SubagentModelCatalogEntry[] = [];
  for (const item of candidates) {
    if (!item || typeof item !== "object") continue;
    const m = item as Record<string, unknown>;
    const provider = typeof m.provider === "string" ? m.provider.trim() : "";
    const id =
      typeof m.id === "string"
        ? m.id.trim()
        : typeof m.modelId === "string"
          ? m.modelId.trim()
          : "";
    if (!provider || !id) continue;
    const key = `${provider}/${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const name = typeof m.name === "string" && m.name.trim() ? m.name.trim() : id;
    models.push({ provider, id, name,
      ...(typeof m.label === "string" && m.label ? { label: m.label } : {}),
      ...(typeof m.rank === "number" && Number.isFinite(m.rank) ? { rank: m.rank } : {}),
    });
  }

  const thinkingLevels: Record<string, string[]> = {};
  for (const rawThinking of [record.thinkingLevels, record.subagentThinkingLevelOverrides]) {
    if (!rawThinking || typeof rawThinking !== "object" || Array.isArray(rawThinking)) continue;
    for (const [key, value] of Object.entries(rawThinking as Record<string, unknown>)) {
      if (!Array.isArray(value)) continue;
      const levels = value.filter((lvl): lvl is string => typeof lvl === "string" && lvl.trim().length > 0);
      thinkingLevels[key] = levels;
    }
  }

  return { models, thinkingLevels };
}

export function getSupportedThinkingLevelsForModel(
  modelRef: string,
  thinkingLevelsByModel: Record<string, string[]>,
): string[] | null {
  const { provider, id } = splitModelRef(modelRef);
  if (!provider || !id) return null;
  const key = `${provider}:${id}`;
  const levels = thinkingLevelsByModel[key];
  return Array.isArray(levels) ? levels : null;
}

export function resolveThinkingLevelOnModelChange(
  nextModelRef: string,
  currentLevel: string,
  thinkingLevelsByModel: Record<string, string[]>,
): string {
  const val = currentLevel.trim() || "auto";
  if (val === "auto") return "auto";
  const supported = getSupportedThinkingLevelsForModel(nextModelRef, thinkingLevelsByModel);
  if (supported && supported.includes(val)) return val;
  return "auto";
}

export function getThinkingSelectOptions(
  modelRef: string,
  thinkingLevelsByModel: Record<string, string[]>,
): string[] {
  const supported = getSupportedThinkingLevelsForModel(modelRef, thinkingLevelsByModel);
  if (!supported) {
    // Unknown model or missing capability info: offer only "auto" without guessing.
    return ["auto"];
  }
  const supportedSet = new Set(supported);
  return THINKING_LEVEL_OPTIONS.filter((lvl) => lvl === "auto" || supportedSet.has(lvl));
}

export function getDisplayedThinkingLevel(
  modelRef: string,
  currentLevel: string,
  thinkingLevelsByModel: Record<string, string[]>,
): string {
  const current = currentLevel.trim() || "auto";
  if (current === "auto") return "auto";
  const supported = getSupportedThinkingLevelsForModel(modelRef, thinkingLevelsByModel);
  if (supported && supported.includes(current)) return current;
  return "auto";
}

export function parseConcurrency(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number.parseInt(trimmed, 10);
  return n >= 1 && n <= 16 ? n : null;
}

export function getThinkingLabel(level: string, copy: SubagentsCopy): string {
  const key = level.trim() || "auto";
  switch (key) {
    case "auto":
      return copy.thinkingAuto;
    case "off":
      return copy.thinkingOff;
    case "minimal":
      return copy.thinkingMinimal;
    case "low":
      return copy.thinkingLow;
    case "medium":
      return copy.thinkingMedium;
    case "high":
      return copy.thinkingHigh;
    case "xhigh":
      return copy.thinkingXhigh;
    case "max":
      return copy.thinkingMax;
    default:
      return key;
  }
}

function rolesEqual(a: SubagentRoleDraft[], b: SubagentRoleDraft[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    if (
      x.name !== y.name ||
      x.description !== y.description ||
      x.appendSystemPrompt !== y.appendSystemPrompt ||
      x.model !== y.model ||
      (x.thinkingLevel.trim() || "auto") !== (y.thinkingLevel.trim() || "auto") ||
      x.enabled !== y.enabled
    ) {
      return false;
    }
  }
  return true;
}

function sortedStringsEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const sa = [...a].sort();
  const sb = [...b].sort();
  for (let i = 0; i < sa.length; i += 1) {
    if (sa[i] !== sb[i]) return false;
  }
  return true;
}

export function computePaneDiff(
  draft: SubagentsDraftState,
  saved: SubagentsDraftState,
  maxText: string,
): { general: boolean; roles: boolean; extensions: boolean; any: boolean } {
  const general =
    draft.enabled !== saved.enabled ||
    maxText.trim() !== String(saved.maxConcurrent) ||
    draft.maxConcurrent !== saved.maxConcurrent ||
    draft.showInList !== saved.showInList ||
    draft.showRunningOnly !== saved.showRunningOnly ||
    draft.listLayout !== saved.listLayout ||
    draft.openTarget !== saved.openTarget;
  const roles = !rolesEqual(draft.agents, saved.agents);
  const extensions = !sortedStringsEqual(draft.childExtensions, saved.childExtensions);
  return { general, roles, extensions, any: general || roles || extensions };
}

export function validateDraft(
  draft: SubagentsDraftState,
  maxText: string,
  copy: SubagentsCopy,
): SubagentsValidationResult {
  const result: SubagentsValidationResult = {
    maxConcurrent: "",
    roles: {},
    firstError: null,
  };

  if (parseConcurrency(maxText) === null) {
    result.maxConcurrent = copy.validationMaxConcurrent;
    result.firstError = { pane: "general", message: result.maxConcurrent };
  }

  const nameCounts = new Map<string, number>();
  for (const role of draft.agents) {
    const key = role.name.trim().toLowerCase();
    if (key) nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
  }

  for (const role of draft.agents) {
    const err: SubagentRoleErrors = {};
    const name = role.name.trim();
    if (!name) {
      err.name = copy.validationRoleNameRequired;
    } else if (!/^[\w-]{1,64}$/.test(name)) {
      err.name = copy.nameFormat;
    } else if ((nameCounts.get(name.toLowerCase()) ?? 0) > 1) {
      err.name = copy.validationRoleNameDuplicate;
    }

    if (!role.description.trim()) {
      err.description = copy.descriptionRequired;
    }

    const { provider, id } = splitModelRef(role.model);
    if (!provider || !id) {
      err.model = copy.validationModelPairRequired;
    }

    if (err.name || err.description || err.model) {
      result.roles[role.uid] = err;
      if (!result.firstError) {
        const msg = err.name || err.description || err.model || "";
        result.firstError = {
          pane: "roles",
          uid: role.uid,
          message: copy.validationRoleSummary(name || copy.untitledRole, msg),
        };
      }
    }
  }

  return result;
}

function parseNpmPackageName(source: string): string {
  if (!source.startsWith("npm:")) return "";
  const spec = source.slice(4).trim();
  if (!spec) return "";
  if (spec.startsWith("@")) {
    const slashIndex = spec.indexOf("/");
    if (slashIndex <= 1) return "";
    if (spec.slice(1, slashIndex).includes("@")) return "";
    const atIndex = spec.indexOf("@", slashIndex + 1);
    const pkg = (atIndex > 0 ? spec.slice(0, atIndex) : spec).trim();
    return pkg.length > slashIndex + 1 ? pkg : "";
  }
  const atIndex = spec.indexOf("@");
  return (atIndex >= 0 ? spec.slice(0, atIndex) : spec).trim();
}

function parseExtensionId(id: string, copy: SubagentsCopy): { name: string; scope: string; source: string; path: string } {
  try {
    const parsed: unknown = JSON.parse(id);
    if (Array.isArray(parsed)) {
      const origin = typeof parsed[0] === "string" ? parsed[0].trim() : "";
      const rawSource = typeof parsed[1] === "string" ? parsed[1].trim() : "";
      const entryPath = typeof parsed[2] === "string" ? parsed[2].trim() : "";

      const scope =
        origin === "user"
          ? copy.globalScope
          : origin === "project"
            ? copy.workspaceScope
            : "";

      const npmPackageName = parseNpmPackageName(rawSource);

      const parts = entryPath.split(/[\\/]/).filter(Boolean);
      const last = parts.at(-1) ?? "";
      const prev = parts.length >= 2 ? parts[parts.length - 2] : "";
      const nameFromPath = /^index\.[cm]?[jt]s$/i.test(last)
        ? prev
        : last.replace(/\.[cm]?[jt]s$/i, "");

      const source =
        rawSource && rawSource !== "local" && rawSource !== "auto"
          ? rawSource
          : entryPath;

      return {
        name: npmPackageName || nameFromPath || rawSource || copy.extensionsUninstalled,
        scope,
        source,
        path: entryPath,
      };
    }
  } catch {
    // Non-JSON legacy or malformed IDs should never render raw JSON brackets.
  }

  const trimmedId = id.trim();
  const fallbackNpmName = parseNpmPackageName(trimmedId);
  if (fallbackNpmName) {
    return {
      name: fallbackNpmName,
      scope: "",
      source: trimmedId,
      path: "",
    };
  }

  const fallbackName = id
    .replace(/^\[|\]$/g, "")
    .split(/[\\/:]/)
    .filter(Boolean)
    .pop()
    ?.replace(/\.[cm]?[jt]s$/i, "");

  return {
    name: fallbackName || copy.extensionsUninstalled,
    scope: "",
    source: "",
    path: "",
  };
}

export function buildExtensionRows(
  inventory: SubagentExtensionOption[],
  selectedIds: string[],
  copy: SubagentsCopy,
): SubagentExtensionRow[] {
  const byId = new Map(inventory.map((ext) => [ext.id, ext]));
  const selectedSet = new Set(selectedIds);
  const allIds = uniqueStrings([...inventory.map((e) => e.id), ...selectedIds]);

  return allIds.map((id) => {
    const known = byId.get(id);
    const parsed = parseExtensionId(id, copy);
    if (known) {
      // known.label is "<name> · <source>" from extensionInventory; prefer parsed clean name/source.
      const labelParts = known.label.split(" · ");
      const labelName = labelParts[0]?.trim().replace(/\.[cm]?[jt]s$/i, "") ?? "";
      const labelSource = labelParts.slice(1).join(" · ").trim();
      return {
        id,
        name: parsed.name || labelName || copy.extensionsUninstalled,
        scope: parsed.scope,
        source: labelSource && labelSource !== "local" && labelSource !== "auto"
          ? labelSource
          : parsed.source || parsed.path,
        path: parsed.path,
        available: true,
        selected: selectedSet.has(id),
      };
    }

    return {
      id,
      name: parsed.name || copy.extensionsUninstalled,
      scope: parsed.scope,
      source: copy.extensionsUnavailableSource,
      path: parsed.path,
      available: false,
      selected: selectedSet.has(id),
    };
  });
}
