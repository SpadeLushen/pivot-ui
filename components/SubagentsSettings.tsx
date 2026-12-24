"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Loader2, Minus, Plus, Puzzle, RefreshCw, SlidersHorizontal, UsersRound } from "lucide-react";
import styles from "./SubagentsSettings.module.css";
import { useI18n } from "@/lib/i18n";
import { getSubagentsCopy } from "@/lib/i18n/subagents";
import { findCatalogModel, splitModelRef, type SubagentModelCatalogEntry } from "./SubagentsModelCombobox";
import { SubagentsRolesPane } from "./SubagentsRolesPane";
import { SubagentsExtensionsPane } from "./SubagentsExtensionsPane";
import {
  DEFAULT_SUBAGENTS_CONFIG,
  buildExtensionRows,
  cloneDraftState,
  computePaneDiff,
  extractModelsPayload,
  getDisplayedThinkingLevel,
  getThinkingLabel,
  getThinkingSelectOptions,
  normalizeConfig,
  normalizeExtensions,
  parseConcurrency,
  resolveThinkingLevelOnModelChange,
  toDraftState,
  uniqueStrings,
  validateDraft,
  type SubagentExtensionOption,
  type SubagentRoleConfig,
  type SubagentRoleDraft,
  type SubagentsConfig,
  type SubagentsConfigResponse,
  type SubagentsDraftState,
  type SubagentsListLayout,
  type SubagentsOpenTarget,
  type SubagentsPaneId,
} from "./subagents-settings-model";

export type {
  SubagentExtensionOption,
  SubagentRoleConfig,
  SubagentsConfig,
  SubagentsConfigResponse,
  SubagentsListLayout,
  SubagentsOpenTarget,
};

export interface SubagentsSettingsProps {
  active?: boolean;
  workspaceCwd?: string | null;
}

export function SubagentsSettings({ active = true, workspaceCwd }: SubagentsSettingsProps) {
  const { locale } = useI18n();
  const copy = getSubagentsCopy(locale);
  const copyRef = useRef(copy);
  copyRef.current = copy;

  const idPrefix = useId();
  const [pane, setPane] = useState<SubagentsPaneId>("general");

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [isConflict, setIsConflict] = useState(false);

  const [revision, setRevision] = useState("");
  const [savedState, setSavedState] = useState<SubagentsDraftState>(() =>
    toDraftState(DEFAULT_SUBAGENTS_CONFIG, "init"),
  );
  const [draft, setDraft] = useState<SubagentsDraftState>(() =>
    toDraftState(DEFAULT_SUBAGENTS_CONFIG, "init"),
  );
  const [maxText, setMaxText] = useState(String(DEFAULT_SUBAGENTS_CONFIG.maxConcurrent));
  const [extensions, setExtensions] = useState<SubagentExtensionOption[]>([]);
  const [models, setModels] = useState<SubagentModelCatalogEntry[]>([]);
  const [thinkingLevelsByModel, setThinkingLevelsByModel] = useState<Record<string, string[]>>({});
  const [modelsLoaded, setModelsLoaded] = useState(false);

  const [editingRoleUid, setEditingRoleUid] = useState<string | null>(null);
  const [confirmDeleteUid, setConfirmDeleteUid] = useState<string | null>(null);
  const [customModelMode, setCustomModelMode] = useState(false);
  const [extQuery, setExtQuery] = useState("");
  const [showValidation, setShowValidation] = useState(false);

  const loadSeqRef = useRef(0);
  const loadedKeyRef = useRef<string | null>(null);
  const roleSeqRef = useRef(1);
  const paneRef = useRef<HTMLDivElement | null>(null);
  const paneScrollRef = useRef<Record<SubagentsPaneId, number>>({
    general: 0,
    roles: 0,
    extensions: 0,
  });

  const maxInputRef = useRef<HTMLInputElement | null>(null);
  const rolesListRef = useRef<HTMLDivElement | null>(null);
  const addRoleBtnRef = useRef<HTMLButtonElement | null>(null);
  const roleBackBtnRef = useRef<HTMLButtonElement | null>(null);
  const roleNameInputRef = useRef<HTMLInputElement | null>(null);
  const roleDescInputRef = useRef<HTMLInputElement | null>(null);
  const modelTriggerRef = useRef<HTMLButtonElement | null>(null);
  const customModelInputRef = useRef<HTMLInputElement | null>(null);

  const normalizedCwd = workspaceCwd?.trim() ? workspaceCwd.trim() : null;
  const cwdKey = normalizedCwd ?? "__default__";

  const clearFeedback = useCallback(() => {
    setSaveError(null);
    setSavedNotice(null);
    setIsConflict(false);
  }, []);

  const loadConfig = useCallback(async (cwd: string | null, signal?: AbortSignal) => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setLoadError(null);
    setSaveError(null);
    setSavedNotice(null);
    setIsConflict(false);
    try {
      const query = cwd ? `?cwd=${encodeURIComponent(cwd)}` : "?cwd=";
      const res = await fetch(`/api/subagents/config${query}`, { cache: "no-store", signal });
      let data: SubagentsConfigResponse | null = null;
      try {
        data = (await res.json()) as SubagentsConfigResponse;
      } catch {
        data = null;
      }
      if (seq !== loadSeqRef.current || signal?.aborted) return;
      if (!res.ok || data?.error) {
        setLoadError(data?.error || copyRef.current.loadError);
        return;
      }
      const nextConfig = normalizeConfig(data?.config);
      const nextState = toDraftState(nextConfig, `loaded-${seq}`);
      const nextExtensions = normalizeExtensions(data?.extensions);
      setSavedState(cloneDraftState(nextState));
      setDraft(cloneDraftState(nextState));
      setMaxText(String(nextConfig.maxConcurrent));
      setRevision(typeof data?.revision === "string" ? data.revision : "");
      setExtensions(nextExtensions);
      setEditingRoleUid(null);
      setConfirmDeleteUid(null);
      setCustomModelMode(false);
      setShowValidation(false);
      loadedKeyRef.current = cwd ?? "__default__";
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
      if (seq !== loadSeqRef.current) return;
      setLoadError(copyRef.current.loadError);
    } finally {
      if (seq === loadSeqRef.current && !signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    if (loadedKeyRef.current === cwdKey) return;
    const controller = new AbortController();
    void loadConfig(normalizedCwd, controller.signal);
    return () => controller.abort();
  }, [active, cwdKey, normalizedCwd, loadConfig]);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setModels([]);
    setThinkingLevelsByModel({});
    setModelsLoaded(false);
    const url = normalizedCwd ? `/api/models?cwd=${encodeURIComponent(normalizedCwd)}` : "/api/models";
    fetch(url, { cache: "no-store", signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: unknown) => {
        if (controller.signal.aborted) return;
        if (data) {
          const parsed = extractModelsPayload(data);
          setModels(parsed.models);
          setThinkingLevelsByModel(parsed.thinkingLevels);
        }
        setModelsLoaded(true);
      })
      .catch(() => {
        if (!controller.signal.aborted) setModelsLoaded(true);
      });
    return () => controller.abort();
  }, [active, normalizedCwd]);

  const diff = useMemo(
    () => computePaneDiff(draft, savedState, maxText),
    [draft, savedState, maxText],
  );
  const validation = useMemo(
    () => validateDraft(draft, maxText, copy),
    [draft, maxText, copy],
  );
  const extensionRows = useMemo(
    () => buildExtensionRows(extensions, draft.childExtensions, copy),
    [extensions, draft.childExtensions, copy],
  );

  const selectPane = useCallback((next: SubagentsPaneId) => {
    if (next === pane) return;
    if (paneRef.current) {
      paneScrollRef.current[pane] = paneRef.current.scrollTop;
    }
    setConfirmDeleteUid(null);
    setPane(next);
    requestAnimationFrame(() => {
      if (paneRef.current) {
        paneRef.current.scrollTop = paneScrollRef.current[next] ?? 0;
      }
    });
  }, [pane]);

  const updateDraft = useCallback((updater: (prev: SubagentsDraftState) => SubagentsDraftState) => {
    clearFeedback();
    setDraft(updater);
  }, [clearFeedback]);

  const updateRole = useCallback(
    (uid: string, updater: (role: SubagentRoleDraft) => SubagentRoleDraft) => {
      clearFeedback();
      setDraft((prev) => ({
        ...prev,
        agents: prev.agents.map((role) => (role.uid === uid ? updater(role) : role)),
      }));
    },
    [clearFeedback],
  );

  const openRoleEditor = useCallback(
    (uid: string, focusTarget: "name" | "back") => {
      const target = draft.agents.find((r) => r.uid === uid);
      if (!target) return;
      setConfirmDeleteUid(null);
      setEditingRoleUid(uid);
      setCustomModelMode(
        Boolean(modelsLoaded && target.model.trim() && !findCatalogModel(models, target.model)),
      );
      requestAnimationFrame(() => {
        if (paneRef.current) paneRef.current.scrollTop = 0;
        if (focusTarget === "name") roleNameInputRef.current?.focus();
        else roleBackBtnRef.current?.focus();
      });
    },
    [draft.agents, models, modelsLoaded],
  );

  const closeRoleEditor = useCallback((focusUid: string | null) => {
    setConfirmDeleteUid(null);
    setCustomModelMode(false);
    setEditingRoleUid(null);
    if (focusUid) {
      requestAnimationFrame(() => {
        const container = rolesListRef.current;
        if (!container) return;
        const buttons = container.querySelectorAll<HTMLButtonElement>("button[data-open-role]");
        for (const btn of buttons) {
          if (btn.dataset.openRole === focusUid) {
            btn.focus();
            break;
          }
        }
      });
    }
  }, []);

  const handleAddRole = useCallback(() => {
    clearFeedback();
    const uid = `role-new-${Date.now()}-${roleSeqRef.current++}`;
    const nextRole: SubagentRoleDraft = {
      uid,
      name: "",
      description: "",
      appendSystemPrompt: "",
      model: "",
      thinkingLevel: "auto",
      enabled: true,
    };
    setDraft((prev) => ({ ...prev, agents: [...prev.agents, nextRole] }));
    setConfirmDeleteUid(null);
    setCustomModelMode(false);
    setEditingRoleUid(uid);
    requestAnimationFrame(() => {
      if (paneRef.current) paneRef.current.scrollTop = 0;
      roleNameInputRef.current?.focus();
    });
  }, [clearFeedback]);

  const handleConfirmDeleteRole = useCallback(
    (uid: string) => {
      clearFeedback();
      setDraft((prev) => ({
        ...prev,
        agents: prev.agents.filter((role) => role.uid !== uid),
      }));
      setConfirmDeleteUid(null);
      if (editingRoleUid === uid) {
        setEditingRoleUid(null);
        setCustomModelMode(false);
      }
      requestAnimationFrame(() => {
        const firstRoleBtn = rolesListRef.current?.querySelector<HTMLButtonElement>("button[data-open-role]");
        (firstRoleBtn ?? addRoleBtnRef.current)?.focus();
      });
    },
    [clearFeedback, editingRoleUid],
  );

  const handleSelectCatalogModel = useCallback(
    (uid: string, modelRef: string) => {
      clearFeedback();
      setCustomModelMode(false);
      setDraft((prev) => ({
        ...prev,
        agents: prev.agents.map((role) => {
          if (role.uid !== uid) return role;
          if (role.model.trim() === modelRef.trim()) {
            return { ...role, model: modelRef };
          }
          return {
            ...role,
            model: modelRef,
            thinkingLevel: modelsLoaded
              ? resolveThinkingLevelOnModelChange(
                  modelRef,
                  role.thinkingLevel,
                  thinkingLevelsByModel,
                )
              : role.thinkingLevel,
          };
        }),
      }));
    },
    [clearFeedback, modelsLoaded, thinkingLevelsByModel],
  );

  const handleSelectCustomModel = useCallback(() => {
    clearFeedback();
    setCustomModelMode(true);
    requestAnimationFrame(() => customModelInputRef.current?.focus());
  }, [clearFeedback]);

  const handleBlurCustomModel = useCallback(
    (uid: string) => {
      const currentRole = draft.agents.find((r) => r.uid === uid);
      if (!currentRole) return;
      const savedRole = savedState.agents.find((r) => r.uid === uid);
      const modelUnchanged = Boolean(savedRole && savedRole.model.trim() === currentRole.model.trim());
      if (!modelUnchanged && modelsLoaded) {
        const nextThinking = resolveThinkingLevelOnModelChange(
          currentRole.model,
          currentRole.thinkingLevel,
          thinkingLevelsByModel,
        );
        if (nextThinking !== currentRole.thinkingLevel) {
          setDraft((prev) => ({
            ...prev,
            agents: prev.agents.map((role) =>
              role.uid === uid ? { ...role, thinkingLevel: nextThinking } : role,
            ),
          }));
        }
      }
      if (findCatalogModel(models, currentRole.model)) {
        setCustomModelMode(false);
      }
    },
    [draft.agents, savedState.agents, modelsLoaded, thinkingLevelsByModel, models],
  );

  const handleMaxInput = useCallback(
    (value: string) => {
      clearFeedback();
      setMaxText(value);
      const parsed = parseConcurrency(value);
      if (parsed !== null) {
        setDraft((prev) => ({ ...prev, maxConcurrent: parsed }));
      }
    },
    [clearFeedback],
  );

  const stepMax = useCallback(
    (delta: number) => {
      clearFeedback();
      const cur = parseConcurrency(maxText) ?? draft.maxConcurrent;
      const next = Math.max(1, Math.min(16, cur + delta));
      setMaxText(String(next));
      setDraft((prev) => ({ ...prev, maxConcurrent: next }));
    },
    [clearFeedback, maxText, draft.maxConcurrent],
  );

  const handleCancel = useCallback(() => {
    const reverted = cloneDraftState(savedState);
    setDraft(reverted);
    setMaxText(String(reverted.maxConcurrent));
    setShowValidation(false);
    setConfirmDeleteUid(null);
    clearFeedback();
    if (editingRoleUid) {
      const restored = reverted.agents.find((r) => r.uid === editingRoleUid);
      if (!restored) {
        setEditingRoleUid(null);
        setCustomModelMode(false);
      } else {
        setCustomModelMode(Boolean(restored.model.trim() && !findCatalogModel(models, restored.model)));
      }
    }
  }, [savedState, editingRoleUid, models, clearFeedback]);

  const handleSave = useCallback(async () => {
    setShowValidation(true);
    setSaveError(null);
    setSavedNotice(null);
    setIsConflict(false);

    if (validation.firstError) {
      const target = validation.firstError;
      if (target.pane === "general") {
        setPane("general");
        requestAnimationFrame(() => maxInputRef.current?.focus());
      } else {
        setPane("roles");
        const role = draft.agents.find((r) => r.uid === target.uid);
        const nextCustomMode = Boolean(role && role.model.trim() && !findCatalogModel(models, role.model));
        setEditingRoleUid(target.uid);
        setConfirmDeleteUid(null);
        setCustomModelMode(nextCustomMode);
        const roleErr = validation.roles[target.uid] ?? {};
        requestAnimationFrame(() => {
          if (paneRef.current) paneRef.current.scrollTop = 0;
          if (roleErr.name) roleNameInputRef.current?.focus();
          else if (roleErr.description) roleDescInputRef.current?.focus();
          else if (roleErr.model) {
            (nextCustomMode ? customModelInputRef.current : modelTriggerRef.current)?.focus();
          }
        });
      }
      return;
    }

    const parsedMax = parseConcurrency(maxText);
    if (parsedMax === null) return;

    const savedByUid = new Map(savedState.agents.map((r) => [r.uid, r]));
    const preparedAgents: SubagentRoleConfig[] = draft.agents.map((role) => {
      const { provider, id } = splitModelRef(role.model);
      const canonicalModel = `${provider}/${id}`;
      const savedRole = savedByUid.get(role.uid);
      const modelUnchanged = Boolean(savedRole && savedRole.model.trim() === canonicalModel);
      const rawThinking = role.thinkingLevel.trim() || "auto";
      const thinkingLevel = modelUnchanged
        ? rawThinking
        : modelsLoaded
          ? resolveThinkingLevelOnModelChange(canonicalModel, rawThinking, thinkingLevelsByModel)
          : rawThinking;
      return {
        name: role.name.trim(),
        description: role.description.trim(),
        appendSystemPrompt: role.appendSystemPrompt,
        model: canonicalModel,
        thinkingLevel,
        enabled: role.enabled,
      };
    });

    const payloadConfig: SubagentsConfig = {
      enabled: draft.enabled,
      maxConcurrent: parsedMax,
      showInList: draft.showInList,
      showRunningOnly: draft.showRunningOnly,
      listLayout: draft.listLayout,
      openTarget: draft.openTarget,
      agents: preparedAgents,
      childExtensions: uniqueStrings(draft.childExtensions),
    };

    setSaving(true);
    try {
      const res = await fetch("/api/subagents/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          config: payloadConfig,
          revision,
          ...(normalizedCwd ? { cwd: normalizedCwd } : {}),
        }),
      });
      let data: SubagentsConfigResponse | null = null;
      try {
        data = (await res.json()) as SubagentsConfigResponse;
      } catch {
        data = null;
      }
      if (!res.ok || data?.error) {
        const conflict = res.status === 409;
        setIsConflict(conflict);
        setSaveError(data?.error || (conflict ? copyRef.current.conflictError : copyRef.current.saveError));
        return;
      }

      const nextConfig = normalizeConfig(data?.config ?? payloadConfig);
      const nextRevision = typeof data?.revision === "string" ? data.revision : revision;
      const nextExtensions = Array.isArray(data?.extensions) ? normalizeExtensions(data.extensions) : extensions;

      const prevUids = draft.agents.map((r) => r.uid);
      const nextState: SubagentsDraftState = {
        ...nextConfig,
        agents: nextConfig.agents.map((agent, idx) => ({
          ...agent,
          uid: prevUids[idx] ?? `saved-${Date.now()}-${idx}`,
        })),
        childExtensions: [...nextConfig.childExtensions],
      };

      setSavedState(cloneDraftState(nextState));
      setDraft(cloneDraftState(nextState));
      setMaxText(String(nextConfig.maxConcurrent));
      setRevision(nextRevision);
      setExtensions(nextExtensions);
      setShowValidation(false);
      setConfirmDeleteUid(null);
      setSavedNotice(copyRef.current.savedNotice);
      loadedKeyRef.current = cwdKey;

      if (editingRoleUid) {
        const updatedEditing = nextState.agents.find((r) => r.uid === editingRoleUid);
        if (!updatedEditing) {
          setEditingRoleUid(null);
          setCustomModelMode(false);
        } else {
          setCustomModelMode(Boolean(updatedEditing.model.trim() && !findCatalogModel(models, updatedEditing.model)));
        }
      }

      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("pivot-subagents-config", {
            detail: {
              config: nextConfig,
              revision: nextRevision,
              cwd: normalizedCwd,
            },
          }),
        );
      }
    } catch {
      setSaveError(copyRef.current.saveError);
    } finally {
      setSaving(false);
    }
  }, [
    validation,
    draft,
    models,
    modelsLoaded,
    maxText,
    savedState.agents,
    thinkingLevelsByModel,
    revision,
    normalizedCwd,
    extensions,
    cwdKey,
    editingRoleUid,
  ]);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (confirmDeleteUid) {
          e.preventDefault();
          e.stopPropagation();
          setConfirmDeleteUid(null);
        } else if (pane === "roles" && editingRoleUid) {
          e.preventDefault();
          e.stopPropagation();
          closeRoleEditor(editingRoleUid);
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (diff.any && !saving) {
          void handleSave();
        }
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [active, confirmDeleteUid, pane, editingRoleUid, closeRoleEditor, diff.any, saving, handleSave]);

  const roleThinkingOptions = useCallback(
    (modelRef: string, currentLevel: string) => {
      if (!modelsLoaded) {
        const val = currentLevel.trim() || "auto";
        return val === "auto" ? ["auto"] : ["auto", val];
      }
      return getThinkingSelectOptions(modelRef, thinkingLevelsByModel);
    },
    [modelsLoaded, thinkingLevelsByModel],
  );

  const roleDisplayedThinking = useCallback(
    (_uid: string, modelRef: string, currentLevel: string) => {
      const val = currentLevel.trim() || "auto";
      if (!modelsLoaded) return val;
      return getDisplayedThinkingLevel(modelRef, val, thinkingLevelsByModel);
    },
    [modelsLoaded, thinkingLevelsByModel],
  );

  const roleThinkingLabel = useCallback((level: string) => getThinkingLabel(level, copy), [copy]);

  if (loading || loadError) {
    return (
      <div className={styles.status}>
        {loading ? (
          <>
            <Loader2 size={16} className="animate-spin" aria-hidden="true" />
            <span>{copy.loading}</span>
          </>
        ) : (
          <>
            <span role="alert">{loadError}</span>
            <button type="button" className={styles.btn} onClick={() => void loadConfig(normalizedCwd)}>
              <RefreshCw size={14} aria-hidden="true" />
              {copy.retry}
            </button>
          </>
        )}
      </div>
    );
  }

  const parsedMax = parseConcurrency(maxText);
  const showMaxErr = Boolean(validation.maxConcurrent) && (showValidation || maxText.trim() !== "");
  const generalHasErr = showValidation && Boolean(validation.maxConcurrent);
  const rolesHasErr = showValidation && Object.keys(validation.roles).length > 0;
  const hideSubOpts = !draft.showInList;

  const navItems = [
    {
      id: "general" as const,
      label: copy.generalTitle,
      Icon: SlidersHorizontal,
      hasChange: diff.general,
      hasError: generalHasErr,
    },
    {
      id: "roles" as const,
      label: copy.rolesTitle,
      Icon: UsersRound,
      count: draft.agents.length,
      hasChange: diff.roles,
      hasError: rolesHasErr,
    },
    {
      id: "extensions" as const,
      label: copy.extensionNav,
      Icon: Puzzle,
      count: draft.childExtensions.length,
      hasChange: diff.extensions,
      hasError: false,
    },
  ];

  const changedSectionNames: string[] = [];
  if (diff.general) changedSectionNames.push(copy.generalTitle);
  if (diff.roles) changedSectionNames.push(copy.rolesTitle);
  if (diff.extensions) changedSectionNames.push(copy.extensionNav);

  const footerTone =
    saveError || (showValidation && validation.firstError)
      ? "error"
      : savedNotice
        ? "saved"
        : diff.any
          ? "dirty"
          : "idle";

  return (
    <div className={styles.shell}>
      <nav className={styles.nav} aria-label={copy.navAriaLabel}>
        {navItems.map(({ id, label, Icon, count, hasChange, hasError }) => (
          <button
            key={id}
            type="button"
            className={`${styles.navBtn} ${hasChange ? styles.hasChange : ""} ${hasError ? styles.hasError : ""}`}
            aria-current={pane === id ? "page" : undefined}
            onClick={() => selectPane(id)}
          >
            <Icon size={15} strokeWidth={1.8} aria-hidden="true" />
            <span className={styles.navLabel}>{label}</span>
            <span className={styles.navDot} aria-hidden="true" />
            {typeof count === "number" && <span className={styles.navCount}>{count}</span>}
          </button>
        ))}
      </nav>

      <div ref={paneRef} className={styles.pane}>
        {pane === "general" && (
          <section aria-labelledby={`${idPrefix}-heading-general`}>
            <div className={styles.paneHead}>
              <h2 id={`${idPrefix}-heading-general`} className={styles.paneTitle}>
                {copy.generalTitle}
              </h2>
            </div>

            <div className={styles.settingRow}>
              <label className={styles.settingLabel} htmlFor={`${idPrefix}-opt-enabled`}>
                {copy.enabledLabel}
              </label>
              <div className={styles.settingControl}>
                <input
                  id={`${idPrefix}-opt-enabled`}
                  type="checkbox"
                  role="switch"
                  className={styles.switch}
                  disabled={saving}
                  checked={draft.enabled}
                  onChange={(e) => updateDraft((prev) => ({ ...prev, enabled: e.target.checked }))}
                />
              </div>
            </div>

            <div className={styles.settingRow}>
              <label className={styles.settingLabel} htmlFor={`${idPrefix}-opt-max`}>
                <span>{copy.maxConcurrentLabel}</span>
                {showMaxErr && (
                  <span id={`${idPrefix}-err-max`} className={styles.fieldErr} role="alert">
                    {validation.maxConcurrent}
                  </span>
                )}
              </label>
              <div className={styles.settingControl}>
                <div className={`${styles.stepper} ${showMaxErr ? styles.isInvalid : ""}`}>
                  <button
                    type="button"
                    className={styles.stepperBtn}
                    disabled={saving || (parsedMax !== null && parsedMax <= 1)}
                    aria-label={copy.decreaseMaxConcurrentAria}
                    onClick={() => stepMax(-1)}
                  >
                    <Minus size={13} strokeWidth={2.2} aria-hidden="true" />
                  </button>
                  <input
                    ref={maxInputRef}
                    id={`${idPrefix}-opt-max`}
                    type="text"
                    inputMode="numeric"
                    className={styles.stepperInput}
                    value={maxText}
                    disabled={saving}
                    autoComplete="off"
                    aria-invalid={showMaxErr ? "true" : "false"}
                    aria-describedby={showMaxErr ? `${idPrefix}-err-max` : undefined}
                    onChange={(e) => handleMaxInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowUp") {
                        e.preventDefault();
                        stepMax(1);
                      } else if (e.key === "ArrowDown") {
                        e.preventDefault();
                        stepMax(-1);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className={styles.stepperBtn}
                    disabled={saving || (parsedMax !== null && parsedMax >= 16)}
                    aria-label={copy.increaseMaxConcurrentAria}
                    onClick={() => stepMax(1)}
                  >
                    <Plus size={13} strokeWidth={2.2} aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>

            <h3 className={styles.sectionKicker}>{copy.sessionListTitle}</h3>

            <div className={styles.settingRow}>
              <label className={styles.settingLabel} htmlFor={`${idPrefix}-opt-show-list`}>
                {copy.showInListLabel}
              </label>
              <div className={styles.settingControl}>
                <input
                  id={`${idPrefix}-opt-show-list`}
                  type="checkbox"
                  role="switch"
                  className={styles.switch}
                  disabled={saving}
                  checked={draft.showInList}
                  onChange={(e) => updateDraft((prev) => ({ ...prev, showInList: e.target.checked }))}
                />
              </div>
            </div>

            <div className={`${styles.settingRow} ${hideSubOpts ? styles.isDisabled : ""}`}>
              <label className={styles.settingLabel} htmlFor={`${idPrefix}-opt-running-only`}>
                {copy.showRunningOnlyLabel}
              </label>
              <div className={styles.settingControl}>
                <input
                  id={`${idPrefix}-opt-running-only`}
                  type="checkbox"
                  role="switch"
                  className={styles.switch}
                  disabled={saving || hideSubOpts}
                  checked={draft.showRunningOnly}
                  onChange={(e) => updateDraft((prev) => ({ ...prev, showRunningOnly: e.target.checked }))}
                />
              </div>
            </div>

            <div className={`${styles.settingRow} ${hideSubOpts ? styles.isDisabled : ""}`}>
              <span className={styles.settingLabel} id={`${idPrefix}-label-layout`}>
                {copy.listLayoutLabel}
              </span>
              <div className={styles.settingControl}>
                <div
                  className={`${styles.seg} ${hideSubOpts ? styles.isDisabled : ""}`}
                  role="radiogroup"
                  aria-labelledby={`${idPrefix}-label-layout`}
                >
                  {(
                    [
                      ["branch", copy.listLayoutBranch],
                      ["flat", copy.listLayoutFlat],
                    ] as const
                  ).map(([val, label]) => (
                    <label key={val} className={styles.segOpt}>
                      <input
                        type="radio"
                        name={`${idPrefix}-listLayout`}
                        value={val}
                        checked={draft.listLayout === val}
                        disabled={saving || hideSubOpts}
                        onChange={() => updateDraft((prev) => ({ ...prev, listLayout: val }))}
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className={`${styles.settingRow} ${hideSubOpts ? styles.isDisabled : ""}`}>
              <span className={styles.settingLabel} id={`${idPrefix}-label-target`}>
                {copy.openTargetLabel}
              </span>
              <div className={styles.settingControl}>
                <div
                  className={`${styles.seg} ${hideSubOpts ? styles.isDisabled : ""}`}
                  role="radiogroup"
                  aria-labelledby={`${idPrefix}-label-target`}
                >
                  {(
                    [
                      ["main", copy.openTargetMain],
                      ["right", copy.openTargetRight],
                    ] as const
                  ).map(([val, label]) => (
                    <label key={val} className={styles.segOpt}>
                      <input
                        type="radio"
                        name={`${idPrefix}-openTarget`}
                        value={val}
                        checked={draft.openTarget === val}
                        disabled={saving || hideSubOpts}
                        onChange={() => updateDraft((prev) => ({ ...prev, openTarget: val }))}
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          </section>
        )}

        {pane === "roles" && (
          <SubagentsRolesPane
            idPrefix={idPrefix}
            roles={draft.agents}
            editingUid={editingRoleUid}
            confirmDeleteUid={confirmDeleteUid}
            customModelMode={customModelMode}
            saving={saving}
            showValidation={showValidation}
            roleErrors={validation.roles}
            models={models}
            copy={copy}
            getThinkingOptions={roleThinkingOptions}
            getDisplayedThinkingLevel={roleDisplayedThinking}
            getThinkingLabel={roleThinkingLabel}
            onAddRole={handleAddRole}
            onOpenRole={openRoleEditor}
            onCloseRole={closeRoleEditor}
            onAskDelete={setConfirmDeleteUid}
            onConfirmDelete={handleConfirmDeleteRole}
            onUpdateRole={updateRole}
            onSelectCatalogModel={handleSelectCatalogModel}
            onSelectCustomModel={handleSelectCustomModel}
            onBlurCustomModel={handleBlurCustomModel}
            listRef={rolesListRef}
            addBtnRef={addRoleBtnRef}
            backBtnRef={roleBackBtnRef}
            nameInputRef={roleNameInputRef}
            descInputRef={roleDescInputRef}
            modelTriggerRef={modelTriggerRef}
            customModelInputRef={customModelInputRef}
          />
        )}

        {pane === "extensions" && (
          <SubagentsExtensionsPane
            idPrefix={idPrefix}
            rows={extensionRows}
            inventoryCount={extensions.length}
            query={extQuery}
            saving={saving}
            copy={copy}
            onQueryChange={setExtQuery}
            onToggleExtension={(id, checked) =>
              updateDraft((prev) => ({
                ...prev,
                childExtensions: checked
                  ? prev.childExtensions.includes(id)
                    ? prev.childExtensions
                    : [...prev.childExtensions, id]
                  : prev.childExtensions.filter((x) => x !== id),
              }))
            }
            onRemoveExtension={(id) =>
              updateDraft((prev) => ({
                ...prev,
                childExtensions: prev.childExtensions.filter((x) => x !== id),
              }))
            }
          />
        )}
      </div>

      <footer className={styles.footer}>
        <div
          className={`${styles.footerStatus} ${
            footerTone === "error"
              ? styles.isError
              : footerTone === "saved"
                ? styles.isSaved
                : ""
          }`}
          aria-live="polite"
        >
          {saveError ? (
            <span className={styles.footerStatusText} role="alert" title={saveError}>
              {saveError}
            </span>
          ) : showValidation && validation.firstError ? (
            <span className={styles.footerStatusText} role="alert" title={validation.firstError.message}>
              {validation.firstError.message}
            </span>
          ) : savedNotice ? (
            <span className={styles.footerStatusText}>{savedNotice}</span>
          ) : diff.any ? (
            <>
              <span className={styles.footerStatusDot} aria-hidden="true" />
              <span className={styles.footerStatusText}>
                {copy.unsavedPrefix}
                {changedSectionNames.join(copy.listSeparator)}
              </span>
            </>
          ) : null}
        </div>

        <div className={styles.footerActions}>
          {isConflict && (
            <button
              type="button"
              className={styles.btn}
              disabled={saving}
              onClick={() => void loadConfig(normalizedCwd)}
            >
              {copy.reload}
            </button>
          )}
          <button
            type="button"
            className={styles.btn}
            disabled={!diff.any || saving}
            onClick={handleCancel}
          >
            {copy.cancel}
          </button>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            disabled={!diff.any || saving}
            onClick={() => void handleSave()}
          >
            {saving ? copy.saving : copy.save}
          </button>
        </div>
      </footer>
    </div>
  );
}
