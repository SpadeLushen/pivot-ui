"use client";

import { useState } from "react";
import { Palette, SunMoon, Globe, Cpu, Database, ChartNoAxesCombined, GitFork, Keyboard, Clock, Bot, Link2, X } from "lucide-react";
import { useI18n, type Locale } from "@/lib/i18n";
import { useTheme } from "@/hooks/useTheme";
import { useBackdropDismiss } from "@/hooks/useBackdropDismiss";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useDirectionalTransition } from "@/hooks/useDirectionalTransition";
import { usePreferences } from "@/lib/preferences-context";
import type { TimeFormat } from "@/lib/preferences-types";
import { ModelsConfigTab } from "./ModelsConfig";
import { ModelHttpTimeoutSettings } from "./ModelHttpTimeoutSettings";
import { IdleTimeoutSettings } from "./IdleTimeoutSettings";
import { SettingsHeading } from "./SettingsHeading";
import { StorageSettings } from "./StorageSettings";
import { SubagentsSettings } from "./SubagentsSettings";
import { getSubagentsCopy } from "@/lib/i18n/subagents";

type SettingsTab = "appearance" | "behavior" | "models" | "storage" | "subagents";

interface SettingsModalProps {
  onClose: () => void;
  onModelsChanged?: () => void;
  showTps: boolean;
  onTpsToggle: () => void;
  showTurnTps: boolean;
  onTurnTpsToggle: () => void;
  showCost: boolean;
  onCostToggle: () => void;
  timeFormat: TimeFormat;
  onTimeFormatChange: (format: TimeFormat) => void;
  enterBehavior: "steer" | "followUp";
  onEnterBehaviorChange: (behavior: "steer" | "followUp") => void;
  workspaceCwd?: string | null;
}

export function SettingsModal({ onClose, onModelsChanged, showTps, onTpsToggle, showTurnTps, onTurnTpsToggle, showCost, onCostToggle, timeFormat, onTimeFormatChange, enterBehavior, onEnterBehaviorChange, workspaceCwd }: SettingsModalProps) {
  const backdrop = useBackdropDismiss(onClose);
  const isMobile = useIsMobile();
  const { t, locale, setLocale } = useI18n();
  const { theme, setTheme } = useTheme();
  const [activeTab, setActiveTab] = useState<SettingsTab>("appearance");
  const [visitedTabs, setVisitedTabs] = useState<SettingsTab[]>(["appearance"]);
  const [tabDirection, setTabDirection] = useState<"forward" | "backward">("forward");
  const tabContentRef = useDirectionalTransition(activeTab, tabDirection);
  const { preferences, updatePreferences } = usePreferences();
  const requireCtrlForLinks = preferences["session-links-require-ctrl"];
  const [linkSaveState, setLinkSaveState] = useState<"idle" | "saving" | "error">("idle");

  const handleLinkPreferenceChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    setLinkSaveState("saving");
    try {
      await updatePreferences({ "session-links-require-ctrl": event.currentTarget.checked });
      setLinkSaveState("idle");
    } catch {
      setLinkSaveState("error");
    }
  };

  const [forkHierarchyError, setForkHierarchyError] = useState(false);
  const [savingForkHierarchy, setSavingForkHierarchy] = useState(false);

  const saveForkHierarchy = async (enabled: boolean) => {
    setSavingForkHierarchy(true);
    setForkHierarchyError(false);
    try {
      await updatePreferences({ "fork-hierarchy-enabled": enabled });
    } catch {
      setForkHierarchyError(true);
    } finally {
      setSavingForkHierarchy(false);
    }
  };
  const tabs: { id: SettingsTab; label: string; icon: React.ReactNode }[] = [
    { id: "appearance", label: t("settings.appearance"), icon: <Palette size={15} strokeWidth={1.8} aria-hidden="true" /> },
    { id: "behavior", label: t("settings.behavior"), icon: <Keyboard size={15} strokeWidth={1.8} aria-hidden="true" /> },
    { id: "storage", label: t("settings.storage"), icon: <Database size={15} strokeWidth={1.8} aria-hidden="true" /> },
    { id: "models", label: t("settings.models"), icon: <Cpu size={15} strokeWidth={1.8} aria-hidden="true" /> },
    { id: "subagents", label: getSubagentsCopy(locale).tabLabel, icon: <Bot size={15} strokeWidth={1.8} aria-hidden="true" /> },
  ];

  const selectTab = (next: SettingsTab) => {
    if (next === activeTab) return;
    const from = tabs.findIndex((tab) => tab.id === activeTab);
    const to = tabs.findIndex((tab) => tab.id === next);
    setTabDirection(to > from ? "forward" : "backward");
    setVisitedTabs((visited) => visited.includes(next) ? visited : [...visited, next]);
    setActiveTab(next);
  };

  const handleLocaleChange = (newLocale: Locale) => {
    setLocale(newLocale);
  };

  const themes: { key: "light" | "dark" | "eye"; label: string }[] = [
    { key: "light", label: t("settings.light") },
    { key: "dark", label: t("settings.dark") },
    { key: "eye", label: t("settings.eyeComfort") },
  ];

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1000,
        background: "rgba(0,0,0,0.35)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
      {...backdrop}
    >
      <div
        className="modal-surface"
        style={{
          width: "min(720px, calc(100vw - 16px))",
          height: isMobile ? "calc(100dvh - 16px)" : "min(560px, calc(100dvh - 16px))",
          background: "var(--bg)",
          border: "1px solid var(--border)",
          borderRadius: 10,
          display: "flex",
          flexDirection: "column",
          boxShadow: "0 8px 32px rgba(0,0,0,0.18)",
          overflow: "hidden",
        }}
      >
        {/* Header */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "12px 18px",
            borderBottom: "1px solid var(--border)",
            flexShrink: 0,
          }}
        >
          <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text)" }}>
            {t("settings.title")}
          </span>
          <button
            onClick={onClose}
            aria-label={t("general.close")}
            style={{
              display: "grid",
              placeItems: "center",
              background: "none",
              border: "none",
              color: "var(--text-muted)",
              cursor: "pointer",
              padding: "2px 6px",
            }}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {/* Tab bar */}
        <div
          style={{
            display: "flex",
            borderBottom: "1px solid var(--border)",
            flexShrink: 0,
            padding: isMobile ? "0 6px" : "0 12px",
            overflowX: "auto",
            background: "var(--bg-panel)",
          }}
        >
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                className="settings-tab"
                onClick={() => selectTab(tab.id)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: isMobile ? "center" : undefined,
                  flex: isMobile ? "1 0 auto" : undefined,
                  gap: isMobile ? 0 : 6,
                  padding: isMobile ? "10px 6px" : "10px 16px",
                  background: "none",
                  border: "none",
                  borderBottom: isActive ? "2px solid var(--accent)" : "2px solid transparent",
                  color: isActive ? "var(--text)" : "var(--text-muted)",
                  cursor: "pointer",
                  fontSize: 13,
                  fontWeight: isActive ? 600 : 400,
                  transition: "color 0.12s, border-color 0.12s",
                  whiteSpace: "nowrap",
                }}
                onMouseEnter={(e) => {
                  if (!isActive) e.currentTarget.style.color = "var(--text)";
                }}
                onMouseLeave={(e) => {
                  if (!isActive) e.currentTarget.style.color = "var(--text-muted)";
                }}
              >
                {!isMobile && tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Content */}
        <div ref={tabContentRef} style={{ flex: 1, minHeight: 0, overflow: "hidden" }}>
          {/* Keep visited panels mounted until Settings closes, including drafts and scroll positions. */}
          {visitedTabs.includes("appearance") && (
            <div hidden={activeTab !== "appearance"} style={{ padding: 24, overflowY: "auto", height: "100%" }}>
              {/* Language */}
              <section style={{ marginBottom: 0 }}>
                <h3
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    color: "var(--text)",
                    marginBottom: 4,
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <Globe size={16} strokeWidth={1.8} aria-hidden="true" />
                  {t("settings.language")}
                </h3>
                <p
                  style={{
                    fontSize: 12,
                    color: "var(--text-muted)",
                    marginBottom: 16,
                    lineHeight: 1.5,
                  }}
                >
                  {t("settings.languageDescription")}
                </p>
                <div style={{ display: "flex", gap: 10 }}>
                  <button
                    onClick={() => handleLocaleChange("en")}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      padding: "10px 20px",
                      background:
                        locale === "en" ? "var(--accent)" : "var(--bg)",
                      border:
                        locale === "en"
                          ? "1px solid var(--accent)"
                          : "1px solid var(--border)",
                      borderRadius: 8,
                      color: locale === "en" ? "#fff" : "var(--text)",
                      cursor: "pointer",
                      fontSize: 13,
                      fontWeight: locale === "en" ? 600 : 400,
                      transition: "all 0.12s",
                    }}
                  >
                    🇬🇧 English
                  </button>
                  <button
                    onClick={() => handleLocaleChange("zh")}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      padding: "10px 20px",
                      background:
                        locale === "zh" ? "var(--accent)" : "var(--bg)",
                      border:
                        locale === "zh"
                          ? "1px solid var(--accent)"
                          : "1px solid var(--border)",
                      borderRadius: 8,
                      color: locale === "zh" ? "#fff" : "var(--text)",
                      cursor: "pointer",
                      fontSize: 13,
                      fontWeight: locale === "zh" ? 600 : 400,
                      transition: "all 0.12s",
                    }}
                  >
                    🇨🇳 中文
                  </button>
                </div>
              </section>

              {/* Theme */}
              <section style={{ marginTop: 32 }}>
                <h3
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    color: "var(--text)",
                    marginBottom: 16,
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <SunMoon size={16} strokeWidth={1.8} aria-hidden="true" />
                  {t("settings.theme")}
                </h3>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  {themes.map((th) => {
                    const isActive = theme === th.key;
                    return (
                      <button
                        key={th.key}
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          setTheme(th.key, {
                            x: rect.left + rect.width / 2,
                            y: rect.top + rect.height / 2,
                          });
                        }}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 8,
                          padding: "10px 20px",
                          background: isActive
                            ? "var(--accent)"
                            : "var(--bg)",
                          border: isActive
                            ? "1px solid var(--accent)"
                            : "1px solid var(--border)",
                          borderRadius: 8,
                          color: isActive ? "#fff" : "var(--text)",
                          cursor: "pointer",
                          fontSize: 13,
                          fontWeight: isActive ? 600 : 400,
                          transition: "all 0.12s",
                        }}
                      >
                        {th.key === "light" && "☀️"}
                        {th.key === "dark" && "🌙"}
                        {th.key === "eye" && "👁️"}
                        {th.label}
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Time format */}
              <section style={{ marginTop: 32 }}>
                <h3
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    color: "var(--text)",
                    marginBottom: 4,
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <Clock size={16} strokeWidth={1.8} aria-hidden="true" />
                  {t("settings.timeFormat")}
                </h3>
                <p
                  style={{
                    fontSize: 12,
                    color: "var(--text-muted)",
                    marginBottom: 16,
                    lineHeight: 1.5,
                  }}
                >
                  {t("settings.timeFormatDescription")}
                </p>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  {([
                    ["12", t("settings.timeFormat12")],
                    ["24", t("settings.timeFormat24")],
                  ] as const).map(([format, label]) => {
                    const isActive = timeFormat === format;
                    return (
                      <button
                        key={format}
                        type="button"
                        onClick={() => onTimeFormatChange(format)}
                        aria-pressed={isActive}
                        style={{
                          padding: "10px 20px",
                          background: isActive ? "var(--accent)" : "var(--bg)",
                          border: isActive ? "1px solid var(--accent)" : "1px solid var(--border)",
                          borderRadius: 8,
                          color: isActive ? "#fff" : "var(--text)",
                          cursor: "pointer",
                          fontSize: 13,
                          fontWeight: isActive ? 600 : 400,
                          transition: "all 0.12s",
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Fork session display (shared server preference) */}
              <section style={{ marginTop: 32 }}>
                <h3 style={{ fontSize: 13, fontWeight: 600, color: "var(--text)", marginBottom: 4, display: "flex", alignItems: "center", gap: 8 }}>
                  <GitFork size={16} strokeWidth={1.8} aria-hidden="true" />
                  {t("settings.sessionList")}
                </h3>
                <p id="settings-fork-hierarchy-description" style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 16, lineHeight: 1.5 }}>
                  {t("settings.forkHierarchyDescription")}
                </p>
                <label htmlFor="settings-fork-hierarchy" style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--text)", cursor: "pointer", fontSize: 13 }}>
                  <input
                    id="settings-fork-hierarchy"
                    type="checkbox"
                    checked={preferences["fork-hierarchy-enabled"]}
                    disabled={savingForkHierarchy}
                    aria-describedby="settings-fork-hierarchy-description"
                    onChange={(event) => { void saveForkHierarchy(event.target.checked); }}
                    style={{ width: 14, height: 14, accentColor: "var(--accent)", cursor: "pointer" }}
                  />
                  {t("settings.forkHierarchy")}
                </label>
                {forkHierarchyError && <p role="alert" style={{ color: "var(--text)", fontSize: 12 }}>{t("settings.forkHierarchyError")}</p>}
              </section>

              {/* Usage and performance */}
              <section style={{ marginTop: 32 }}>
                <h3
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    color: "var(--text)",
                    marginBottom: 4,
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <ChartNoAxesCombined size={16} strokeWidth={1.8} aria-hidden="true" />
                  {t("settings.usagePerformance")}
                </h3>
                <p
                  style={{
                    fontSize: 12,
                    color: "var(--text-muted)",
                    marginBottom: 16,
                    lineHeight: 1.5,
                  }}
                >
                  {t("settings.usagePerformanceDescription")}
                </p>
                <label
                  htmlFor="settings-show-tps"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    color: "var(--text)",
                    cursor: "pointer",
                    fontSize: 13,
                  }}
                >
                  <input
                    id="settings-show-tps"
                    type="checkbox"
                    checked={showTps}
                    onChange={onTpsToggle}
                    style={{ width: 14, height: 14, accentColor: "var(--accent)", cursor: "pointer" }}
                  />
                  {t("settings.showTps")}
                </label>
                <label
                  htmlFor="settings-show-turn-tps"
                  style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12, color: "var(--text)", cursor: "pointer", fontSize: 13 }}
                >
                  <input
                    id="settings-show-turn-tps"
                    type="checkbox"
                    checked={showTurnTps}
                    onChange={onTurnTpsToggle}
                    style={{ width: 14, height: 14, accentColor: "var(--accent)", cursor: "pointer" }}
                  />
                  {t("settings.showTurnTps")}
                </label>
                <label
                  htmlFor="settings-show-cost"
                  style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12, color: "var(--text)", cursor: "pointer", fontSize: 13 }}
                >
                  <input
                    id="settings-show-cost"
                    type="checkbox"
                    checked={showCost}
                    onChange={onCostToggle}
                    style={{ width: 14, height: 14, accentColor: "var(--accent)", cursor: "pointer" }}
                  />
                  {t("settings.showCost")}
                </label>
              </section>

            </div>
          )}

          {visitedTabs.includes("behavior") && (
            <div hidden={activeTab !== "behavior"} style={{ padding: 24, overflowY: "auto", height: "100%" }}>
              {/* Enter behavior while the agent is running */}
              <section>
                <h3
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    color: "var(--text)",
                    marginBottom: 4,
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <Keyboard size={16} strokeWidth={1.8} aria-hidden="true" />
                  {t("settings.enterBehavior")}
                </h3>
                <p
                  style={{
                    fontSize: 12,
                    color: "var(--text-muted)",
                    marginBottom: 16,
                    lineHeight: 1.5,
                  }}
                >
                  {t("settings.enterBehaviorDescription")}
                </p>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  {([
                    ["steer", t("settings.enterBehaviorSteer")],
                    ["followUp", t("settings.enterBehaviorFollowUp")],
                  ] as const).map(([behavior, label]) => {
                    const isActive = enterBehavior === behavior;
                    return (
                      <button
                        key={behavior}
                        type="button"
                        onClick={() => onEnterBehaviorChange(behavior)}
                        aria-pressed={isActive}
                        style={{
                          padding: "10px 20px",
                          background: isActive ? "var(--accent)" : "var(--bg)",
                          border: isActive ? "1px solid var(--accent)" : "1px solid var(--border)",
                          borderRadius: 8,
                          color: isActive ? "#fff" : "var(--text)",
                          cursor: "pointer",
                          fontSize: 13,
                          fontWeight: isActive ? 600 : 400,
                          transition: "all 0.12s",
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Session links */}
              <section style={{ marginTop: 32, fontSize: 13 }}>
                <SettingsHeading icon={Link2}>{t("settings.sessionLinks")}</SettingsHeading>
                <label htmlFor="settings-ctrl-click-links" className="settings-enable">
                  <input
                    id="settings-ctrl-click-links"
                    type="checkbox"
                    checked={requireCtrlForLinks}
                    disabled={linkSaveState === "saving"}
                    onChange={handleLinkPreferenceChange}
                  />
                  {t("settings.ctrlClickLinks")}
                </label>
                {linkSaveState === "error" && <p role="alert">{t("settings.ctrlClickLinksError")}</p>}
              </section>
              <IdleTimeoutSettings />
              <ModelHttpTimeoutSettings />
            </div>
          )}

          {visitedTabs.includes("storage") && (
            <div hidden={activeTab !== "storage"} style={{ height: "100%", overflow: "hidden" }}>
              <StorageSettings active={activeTab === "storage"} />
            </div>
          )}
          {visitedTabs.includes("models") && (
            <div hidden={activeTab !== "models"} style={{ height: "100%", overflow: "hidden" }}>
              <ModelsConfigTab
                onClose={onClose}
                onChanged={onModelsChanged}
              />
            </div>
          )}
          {visitedTabs.includes("subagents") && (
            <div hidden={activeTab !== "subagents"} style={{ height: "100%", overflow: "hidden" }}>
              <SubagentsSettings active={activeTab === "subagents"} workspaceCwd={workspaceCwd} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
