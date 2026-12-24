"use client";

import { Fragment, forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Bot, Home, Maximize2, Minimize2, PanelLeftClose, PanelRightClose, Plus } from "lucide-react";
import { TabBar, type Tab } from "../TabBar";
import { FileTab } from "./FileTab";
import { SubagentDetailView } from "./SubagentDetailView";
import { SubagentHomeRow } from "./SubagentHomeRow";
import "./subagents.css";
import { getRightPanelTool, rightPanelTools } from "./tool-registry";
import type { FilePanelTab, RightPanelHandle, RightPanelTab, SubagentPanelTab, ToolPanelTab } from "./types";
import { useI18n } from "@/lib/i18n";
import { sessionTitle } from "@/lib/session-display";
import { subagentStatusKey, useSubagentChildren, type SubagentChildItem } from "@/hooks/useSubagentChildren";
import type { SessionInfo } from "@/lib/types";

export interface ChildOpenRequest {
  requestId: number;
  childId: string;
  parentId: string;
  cwd: string;
  project: string;
  label?: string;
}

interface Props {
  requestedChild?: ChildOpenRequest;
  sourceParentId?: string;
  onOpenChildWithParent?: (child: { childId: string; parentId: string; cwd: string; project: string; label?: string }) => void;
  onMoveChildHere?: (parentId: string) => void;
  onSessionNameChange?: (sessionId: string, name: string | undefined) => void;
  renamedSession?: { sessionId: string; name: string | undefined; seq: number } | null;
  onChildAgentEnd?: () => void;
  onSessionDeleted: (sessionId: string) => void;
  onVisibleChildChange?: (childId: string | null) => void;
  workspaceCwd: string | null;
  workspaceProjectRoot: string | null;
  sourceSessionId: string | null;
  explorerRefreshKey: number;
  sessionListRefreshKey?: number;
  onAtMention: (relativePath: string, isDir: boolean) => void;
  onPanelOpened: () => void;
}

type LegacyToolPanelTab = Partial<ToolPanelTab> & {
  childId?: unknown;
  childParentId?: unknown;
};

type SavedPanelState = {
  fileTabs: FilePanelTab[];
  toolTabs: ToolPanelTab[];
  subagentTabs: SubagentPanelTab[];
  activeTabId: string | null;
  panelOpen: boolean;
};

function subagentTabId(childId: string): string {
  return `subagent:${childId}`;
}

function isFilePanelTab(tab: unknown): tab is FilePanelTab {
  if (!tab || typeof tab !== "object") return false;
  const candidate = tab as Partial<FilePanelTab>;
  return candidate.type === "file"
    && typeof candidate.id === "string"
    && typeof candidate.label === "string"
    && typeof candidate.filePath === "string"
    && typeof candidate.workspaceCwd === "string";
}

function isToolPanelTab(tab: unknown): tab is ToolPanelTab {
  if (!tab || typeof tab !== "object") return false;
  const candidate = tab as Partial<ToolPanelTab>;
  return candidate.type === "tool"
    && candidate.toolId !== "terminal"
    && typeof candidate.id === "string"
    && typeof candidate.toolId === "string"
    && typeof candidate.cwd === "string"
    && (candidate.label === undefined || typeof candidate.label === "string")
    && Boolean(getRightPanelTool(candidate.toolId));
}

function isSubagentPanelTab(tab: unknown): tab is SubagentPanelTab {
  if (!tab || typeof tab !== "object") return false;
  const candidate = tab as Partial<SubagentPanelTab>;
  return candidate.type === "subagent"
    && typeof candidate.id === "string"
    && typeof candidate.childId === "string"
    && candidate.childId.length > 0
    && typeof candidate.parentId === "string"
    && candidate.parentId.length > 0
    && typeof candidate.cwd === "string"
    && (candidate.label === undefined || typeof candidate.label === "string");
}

function loadPanelState(project: string, activeCwd: string): SavedPanelState | null {
  try {
    const saved = JSON.parse(window.localStorage.getItem(`pi-right-panel:${project}`) ?? "null") as {
      fileTabs?: unknown[];
      toolTabs?: unknown[];
      subagentTabs?: unknown[];
      activeTabId?: unknown;
      panelOpen?: unknown;
    } | null;
    if (!saved || !Array.isArray(saved.fileTabs) || !Array.isArray(saved.toolTabs)) return null;

    const fileTabs = saved.fileTabs.filter(isFilePanelTab);
    // PTYs are restored from the server registry. Keeping them here could recreate
    // one after the server has been restarted and the original process is gone.
    const toolTabs: ToolPanelTab[] = [];
    const subagentTabs: SubagentPanelTab[] = [];
    const seenSubagentIds = new Set<string>();
    if (Array.isArray(saved.subagentTabs)) {
      for (const raw of saved.subagentTabs) {
        if (!isSubagentPanelTab(raw) || raw.cwd !== activeCwd || seenSubagentIds.has(raw.childId)) continue;
        seenSubagentIds.add(raw.childId);
        subagentTabs.push(raw);
      }
    }

    let migratedLegacySubagentTabId: string | null = null;
    let droppedLegacyActiveSubagentsTab = false;

    for (const raw of saved.toolTabs) {
      if (isToolPanelTab(raw)) {
        toolTabs.push({
          id: raw.id,
          type: "tool",
          toolId: raw.toolId,
          cwd: raw.cwd,
          ...(raw.label !== undefined ? { label: raw.label } : {}),
        });
        continue;
      }
      // Migrate legacy tool:subagents tabs saved by older builds.
      if (raw && typeof raw === "object") {
        const legacy = raw as LegacyToolPanelTab;
        if (legacy.type === "tool" && legacy.toolId === "subagents") {
          const childId = typeof legacy.childId === "string" && legacy.childId.trim() ? legacy.childId.trim() : null;
          const parentId = typeof legacy.childParentId === "string" && legacy.childParentId.trim() ? legacy.childParentId.trim() : null;
          const tabCwd = typeof legacy.cwd === "string" && legacy.cwd.trim() ? legacy.cwd : null;
          if (childId && parentId && tabCwd === activeCwd) {
            const migratedId = subagentTabId(childId);
            if (!seenSubagentIds.has(childId)) {
              seenSubagentIds.add(childId);
              subagentTabs.push({
                id: migratedId,
                type: "subagent",
                childId,
                parentId,
                cwd: tabCwd,
              });
            }
            if (saved.activeTabId === legacy.id) {
              migratedLegacySubagentTabId = migratedId;
            }
          } else if (saved.activeTabId === legacy.id) {
            droppedLegacyActiveSubagentsTab = true;
          }
        }
      }
    }

    const tabs: RightPanelTab[] = [...toolTabs, ...subagentTabs, ...fileTabs];
    let activeTabId: string | null;
    if (migratedLegacySubagentTabId && tabs.some((tab) => tab.id === migratedLegacySubagentTabId)) {
      activeTabId = migratedLegacySubagentTabId;
    } else if (droppedLegacyActiveSubagentsTab) {
      // Empty or different-worktree legacy Subagents container returns to Home without discarding other tabs.
      activeTabId = null;
    } else if (typeof saved.activeTabId === "string" && saved.activeTabId.startsWith("subagent:") && !tabs.some((tab) => tab.id === saved.activeTabId)) {
      // Filtered-out subagent tab from another worktree returns to Home without discarding other tabs.
      activeTabId = null;
    } else if (saved.activeTabId === null) {
      activeTabId = null;
    } else if (typeof saved.activeTabId === "string" && tabs.some((tab) => tab.id === saved.activeTabId)) {
      activeTabId = saved.activeTabId;
    } else {
      activeTabId = tabs.length > 0 ? tabs[tabs.length - 1].id : null;
    }
    return { fileTabs, toolTabs, subagentTabs, activeTabId, panelOpen: saved.panelOpen === true };
  } catch {
    return null;
  }
}

function PanelIcon({ size = 17 }: { size?: number }) {
  return <PanelRightClose size={size} aria-hidden="true" />;
}

function AddToolIcon() {
  return <Plus size={19} aria-hidden="true" />;
}

function FullscreenIcon({ exit = false }: { exit?: boolean }) {
  return exit ? <Minimize2 size={18} aria-hidden="true" /> : <Maximize2 size={18} aria-hidden="true" />;
}

function toolLabel(t: ReturnType<typeof useI18n>["t"], toolId: string) {
  return t(`panel.${toolId === "file-tree" ? "fileTree" : toolId}`);
}

function toolDescription(t: ReturnType<typeof useI18n>["t"], toolId: string) {
  return t(`panel.${toolId === "file-tree" ? "fileTree" : toolId}Description`);
}

function localizedToolTabLabel(t: ReturnType<typeof useI18n>["t"], tab: ToolPanelTab, toolId: string) {
  if (!tab.label) return toolLabel(t, toolId);
  const defaultTerminal = tab.label.match(/^(?:Terminal|\u7ec8\u7aef)( \d+)?$/);
  return toolId === "terminal" && defaultTerminal ? `${toolLabel(t, toolId)}${defaultTerminal[1] ?? ""}` : tab.label;
}

function ToolLauncher({
  disabled,
  onOpenTool,
  subagentChildren,
  onSelectChild,
  onSessionDeleted,
}: {
  disabled: boolean;
  onOpenTool: (toolId: string) => void;
  subagentChildren: SubagentChildItem[];
  onSelectChild: (child: SubagentChildItem) => void;
  onSessionDeleted: Props["onSessionDeleted"];
}) {
  const { t } = useI18n();
  const [confirmRunId, setConfirmRunId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<{ id: string; key: string } | null>(null);

  async function deleteChild(id: string) {
    setDeletingId(id);
    setConfirmRunId(null);
    try {
      const response = await fetch(`/api/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (response.status === 409) {
        setDeleteError({ id, key: "panel.child.deleteBusy" });
        return;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
    } catch {
      setDeleteError({ id, key: "panel.child.deleteFailed" });
      return;
    } finally {
      setDeletingId(null);
    }
    onSessionDeleted(id);
  }

  return (
    <div className="right-panel-launcher">
      <div className="right-panel-launcher-heading">
        <h2>{t("panel.welcome")}</h2>
        <p>{t("panel.welcomeDescription")}</p>
      </div>
      <div className="right-panel-launcher-list">
        {rightPanelTools.map((tool) => {
          const Icon = tool.Icon;
          return (
            <button key={tool.id} type="button" className="right-panel-launcher-item" disabled={disabled} onClick={() => onOpenTool(tool.id)}>
              <span className="right-panel-launcher-icon"><Icon size={25} /></span>
              <span>
                <strong>{t("panel.newToolLabel", { tool: toolLabel(t, tool.id) })}</strong>
                <small>{toolDescription(t, tool.id)}</small>
              </span>
            </button>
          );
        })}
      </div>
      {subagentChildren.length > 0 && (
        <section className="right-panel-home-children" aria-label={t("panel.subagents")}>
          <div className="right-panel-home-children-heading">
            <Bot size={14} strokeWidth={1.9} aria-hidden="true" />
            <span>{t("panel.subagents")}</span>
          </div>
          <div className="right-panel-home-children-list">
            {subagentChildren.map((child) => {
              const title = sessionTitle(child.info);
              const busy = child.waitingForApproval || ["starting", "running", "stopping"].includes(child.state);
              return (
                <Fragment key={child.childId}>
                  <SubagentHomeRow
                    child={child}
                    title={title}
                    statusLabel={t(subagentStatusKey(child))}
                    deleteLabel={busy ? t("panel.child.deleteBusy") : t("panel.child.delete", { title })}
                    confirmLabel={t("general.delete")}
                    cancelLabel={t("general.cancel")}
                    confirming={!busy && confirmRunId === child.runId}
                    deleting={deletingId === child.childId}
                    deleteDisabled={busy || deletingId !== null}
                    onSelect={() => onSelectChild(child)}
                    onRequestDelete={() => {
                      setDeleteError(null);
                      setConfirmRunId(child.runId);
                    }}
                    onConfirmDelete={() => void deleteChild(child.childId)}
                    onCancelDelete={() => setConfirmRunId(null)}
                  />
                  {deleteError?.id === child.childId && (
                    <span role="alert" className="right-panel-home-child-status is-error">{t(deleteError.key)}</span>
                  )}
                </Fragment>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

export const RightPanel = forwardRef<RightPanelHandle, Props>(function RightPanel({
  workspaceCwd,
  workspaceProjectRoot,
  sourceSessionId,
  sourceParentId,
  requestedChild,
  onOpenChildWithParent,
  onMoveChildHere,
  onSessionNameChange,
  renamedSession,
  onChildAgentEnd,
  onSessionDeleted,
  onVisibleChildChange,
  explorerRefreshKey,
  sessionListRefreshKey,
  onAtMention,
  onPanelOpened,
}, ref) {
  const { t } = useI18n();
  const [fileTabs, setFileTabs] = useState<FilePanelTab[]>([]);
  const [toolTabs, setToolTabs] = useState<ToolPanelTab[]>([]);
  const [subagentTabs, setSubagentTabs] = useState<SubagentPanelTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [fileTreeRevealRequest, setFileTreeRevealRequest] = useState<{ path: string; id: number; isDir?: boolean } | null>(null);
  const [restoredProject, setRestoredProject] = useState<string | null>(null);
  const [panelFullscreen, setPanelFullscreen] = useState(false);
  const [fallbackChildInfoById, setFallbackChildInfoById] = useState<Record<string, SessionInfo>>({});
  const [fallbackState, setFallbackState] = useState<{ childId: string; loading: boolean; error: boolean } | null>(null);
  const [fallbackRetryKey, setFallbackRetryKey] = useState(0);
  const [nameOverridesById, setNameOverridesById] = useState<Record<string, string | undefined>>({});
  const menuRef = useRef<HTMLDivElement>(null);
  const projectRef = useRef<string | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [menuOpen]);

  useEffect(() => {
    if (!panelFullscreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPanelFullscreen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [panelFullscreen]);

  useEffect(() => {
    if (!workspaceCwd) {
      setFileTabs([]);
      setToolTabs([]);
      setSubagentTabs([]);
      setActiveTabId(null);
      setPanelOpen(false);
      setPanelFullscreen(false);
      setMenuOpen(false);
      setFileTreeRevealRequest(null);
      setRestoredProject(null);
      projectRef.current = null;
      return;
    }
    const project = workspaceProjectRoot ?? workspaceCwd;
    if (projectRef.current === project) {
      setFileTabs((previous) => previous.map((tab) => ({ ...tab, workspaceCwd })));
      setToolTabs((previous) => previous.map((tab) => getRightPanelTool(tab.toolId)?.preserveCwdOnWorkspaceChange ? tab : { ...tab, cwd: workspaceCwd }));
      setSubagentTabs((previous) => {
        const next = previous.filter((tab) => tab.cwd === workspaceCwd);
        if (next.length !== previous.length) {
          const kept = new Set(next.map((tab) => tab.id));
          setActiveTabId((current) => (current && current.startsWith("subagent:") && !kept.has(current) ? null : current));
        }
        return next;
      });
      setFallbackChildInfoById((previous) => {
        let changed = false;
        const next: Record<string, SessionInfo> = {};
        for (const [id, info] of Object.entries(previous)) {
          if (info.cwd === workspaceCwd) next[id] = info;
          else changed = true;
        }
        return changed ? next : previous;
      });
      setMenuOpen(false);
      setFileTreeRevealRequest(null);
      return;
    }
    const saved = loadPanelState(project, workspaceCwd);
    setFileTabs(saved?.fileTabs ?? []);
    setToolTabs(saved?.toolTabs ?? []);
    setSubagentTabs(saved?.subagentTabs ?? []);
    setFallbackChildInfoById({});
    setFallbackState(null);
    setActiveTabId(saved?.activeTabId ?? null);
    setPanelOpen(saved?.panelOpen ?? false);
    setMenuOpen(false);
    setFileTreeRevealRequest(null);
    projectRef.current = project;
    setRestoredProject(project);
  }, [workspaceCwd, workspaceProjectRoot]);

  useEffect(() => {
    const project = workspaceProjectRoot ?? workspaceCwd;
    if (!project || restoredProject !== project) return;
    try {
      window.localStorage.setItem(
        `pi-right-panel:${project}`,
        JSON.stringify({ fileTabs, toolTabs, subagentTabs, activeTabId, panelOpen }),
      );
    } catch {
      // Storage can be unavailable in private browsing; tabs still work for this page.
    }
  }, [activeTabId, fileTabs, panelOpen, restoredProject, subagentTabs, toolTabs, workspaceCwd, workspaceProjectRoot]);

  useEffect(() => {
    const project = workspaceProjectRoot ?? workspaceCwd;
    if (!project) return;
    let cancelled = false;
    void fetch(`/api/terminal?projectRoot=${encodeURIComponent(project)}`)
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not restore terminals");
        return response.json() as Promise<{ terminals?: Array<{ id: string; cwd: string; title: string }> }>;
      })
      .then(({ terminals = [] }) => {
        if (cancelled || projectRef.current !== project) return;
        setToolTabs((previous) => {
          const known = new Set(previous.map((tab) => tab.id));
          const restored = terminals
            .filter((terminal) => !known.has(terminal.id))
            .map((terminal) => ({ id: terminal.id, type: "tool" as const, toolId: "terminal", cwd: terminal.cwd, label: terminal.title }));
          return restored.length > 0 ? [...previous, ...restored] : previous;
        });
        if (terminals.length > 0) {
          setActiveTabId((current) => current ?? terminals[0].id);
          setPanelOpen(true);
        }
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [workspaceCwd, workspaceProjectRoot]);

  const openPanel = useCallback(() => {
    setPanelOpen(true);
    onPanelOpened();
  }, [onPanelOpened]);

  const toggleFullscreen = useCallback(() => setPanelFullscreen((current) => !current), []);

  const goHome = useCallback(() => {
    setActiveTabId(null);
    setMenuOpen(false);
  }, []);

  const openFile = useCallback((filePath: string, fileName: string, fileSourceSessionId?: string | null, cwd = workspaceCwd) => {
    if (!cwd) return;
    const id = `file:${filePath}`;
    setFileTabs((previous) => {
      const existing = previous.find((tab) => tab.id === id);
      if (!existing) {
        return [...previous, { id, type: "file", label: fileName, filePath, sourceSessionId: fileSourceSessionId, workspaceCwd: cwd }];
      }
      if (!fileSourceSessionId || existing.sourceSessionId === fileSourceSessionId) return previous;
      return previous.map((tab) => tab.id === id ? { ...tab, sourceSessionId: fileSourceSessionId, workspaceCwd: cwd } : tab);
    });
    setActiveTabId(id);
    openPanel();
  }, [openPanel, workspaceCwd]);

  const openTool = useCallback((toolId: string) => {
    if (!workspaceCwd) return;
    const tool = getRightPanelTool(toolId);
    if (!tool) return;
    const id = tool.allowMultipleTabs
      ? `tool:${toolId}:${typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`}`
      : `tool:${toolId}`;
    setToolTabs((previous) => previous.some((tab) => tab.id === id)
      ? previous
      : [...previous, {
        id,
        type: "tool",
        toolId,
        cwd: workspaceCwd,
        ...(tool.allowMultipleTabs ? { label: `${toolLabel(t, toolId)} ${previous.filter((tab) => tab.toolId === toolId).length + 1}` } : {}),
      }]);
    setActiveTabId(id);
    setMenuOpen(false);
    openPanel();
  }, [openPanel, t, workspaceCwd]);

  const pinChild = useCallback((childId: string, parentId: string, cwd: string, label?: string) => {
    const id = subagentTabId(childId);
    setSubagentTabs((previous) => {
      const existing = previous.find((tab) => tab.id === id);
      const nextTab: SubagentPanelTab = {
        id,
        type: "subagent",
        childId,
        parentId,
        cwd,
        label: label ?? existing?.label,
      };
      return existing
        ? previous.map((tab) => tab.id === id ? nextTab : tab)
        : [...previous, nextTab];
    });
    setActiveTabId(id);
    setMenuOpen(false);
    openPanel();
  }, [openPanel]);

  const consumedRequestId = useRef<number | null>(null);
  useEffect(() => {
    if (
      !requestedChild
      || consumedRequestId.current === requestedChild.requestId
      || restoredProject !== requestedChild.project
      || workspaceCwd !== requestedChild.cwd
    ) {
      return;
    }
    consumedRequestId.current = requestedChild.requestId;
    pinChild(requestedChild.childId, requestedChild.parentId, requestedChild.cwd, requestedChild.label);
  }, [requestedChild, restoredProject, workspaceCwd, pinChild]);

  const activeSubagentTab = useMemo(
    () => subagentTabs.find((tab) => tab.id === activeTabId) ?? null,
    [subagentTabs, activeTabId],
  );
  const activeToolTab = useMemo(
    () => toolTabs.find((tab) => tab.id === activeTabId) ?? null,
    [toolTabs, activeTabId],
  );
  const activeFileTab = useMemo(
    () => fileTabs.find((tab) => tab.id === activeTabId) ?? null,
    [fileTabs, activeTabId],
  );
  const showingHome = !activeToolTab && !activeFileTab && !activeSubagentTab;

  // null means Home was selected; only navigate if the selected tab disappeared.
  useLayoutEffect(() => {
    if (activeTabId === null || !showingHome) return;
    const next = fileTabs.at(-1) ?? subagentTabs.at(-1) ?? toolTabs.at(-1);
    setActiveTabId(next?.id ?? null);
    if (!next) {
      setPanelOpen(false);
      setPanelFullscreen(false);
      setMenuOpen(false);
    }
  }, [activeTabId, showingHome, fileTabs, subagentTabs, toolTabs]);

  // Home lists direct children of the main session's family:
  // when main shows a parent, query that parent; when main shows a child, query its parentId.
  const homeParentId = sourceParentId ?? sourceSessionId ?? null;
  const homeChildrenQuery = useSubagentChildren(
    homeParentId,
    panelOpen && showingHome && Boolean(homeParentId),
    sessionListRefreshKey,
  );

  // Pinned child detail queries its own parentId so switching main never replaces it.
  const pinnedParentId = activeSubagentTab?.parentId ?? null;
  const pinnedChildrenQuery = useSubagentChildren(
    pinnedParentId,
    panelOpen && Boolean(activeSubagentTab) && Boolean(pinnedParentId),
    sessionListRefreshKey,
  );

  // Keep subagent tab labels synchronized with latest SessionInfo titles from either query.
  const childById = useMemo(() => {
    const map = new Map<string, SubagentChildItem>();
    const applyOverride = (item: SubagentChildItem): SubagentChildItem => (
      Object.prototype.hasOwnProperty.call(nameOverridesById, item.childId)
        ? { ...item, info: { ...item.info, name: nameOverridesById[item.childId] } }
        : item
    );
    for (const item of homeChildrenQuery.children) {
      if (workspaceCwd && item.info.cwd !== workspaceCwd) continue;
      map.set(item.childId, applyOverride(item));
    }
    for (const item of pinnedChildrenQuery.children) {
      if (workspaceCwd && item.info.cwd !== workspaceCwd) continue;
      map.set(item.childId, applyOverride(item));
    }
    return map;
  }, [homeChildrenQuery.children, pinnedChildrenQuery.children, nameOverridesById, workspaceCwd]);

  const homeChildren = useMemo(
    () => homeChildrenQuery.children
      .filter((item) => !workspaceCwd || item.info.cwd === workspaceCwd)
      .map((item) => childById.get(item.childId) ?? item),
    [homeChildrenQuery.children, childById, workspaceCwd],
  );

  useEffect(() => {
    setNameOverridesById((previous) => {
      if (Object.keys(previous).length === 0) return previous;
      let changed = false;
      const next = { ...previous };
      for (const item of [...homeChildrenQuery.children, ...pinnedChildrenQuery.children]) {
        if (Object.prototype.hasOwnProperty.call(next, item.childId) && item.info.name === next[item.childId]) {
          delete next[item.childId];
          changed = true;
        }
      }
      return changed ? next : previous;
    });
  }, [homeChildrenQuery.children, pinnedChildrenQuery.children]);

  useEffect(() => {
    if (childById.size === 0) return;
    setSubagentTabs((previous) => {
      let changed = false;
      const next = previous.map((tab) => {
        const match = childById.get(tab.childId);
        if (!match) return tab;
        const latestLabel = sessionTitle(match.info);
        const latestCwd = match.info.cwd || tab.cwd;
        if (tab.label === latestLabel && tab.cwd === latestCwd) return tab;
        changed = true;
        return { ...tab, label: latestLabel, cwd: latestCwd };
      });
      return changed ? next : previous;
    });
  }, [childById]);

  const activeSubagentChildId = activeSubagentTab?.childId ?? null;
  const activeSubagentInList = Boolean(activeSubagentChildId && childById.has(activeSubagentChildId));
  const activeSubagentCwdMismatch = Boolean(
    activeSubagentTab && workspaceCwd && activeSubagentTab.cwd !== workspaceCwd,
  );
  const pinnedQuerySettled = !pinnedChildrenQuery.loading || pinnedChildrenQuery.loaded || pinnedChildrenQuery.error;

  // Single fallback detail effect for restored tabs or orphans not present in the parent query.
  // Depends only on stable primitives so writing fallback info or tab metadata cannot re-trigger it.
  useEffect(() => {
    if (!panelOpen || !activeSubagentChildId || activeSubagentInList || activeSubagentCwdMismatch) {
      setFallbackState((current) => (current?.childId === activeSubagentChildId ? null : current));
      return;
    }
    if (!pinnedQuerySettled) return;

    const controller = new AbortController();
    const targetId = activeSubagentChildId;
    const expectedCwd = workspaceCwd;
    setFallbackState({ childId: targetId, loading: true, error: false });

    const dropInvalidTab = () => {
      setFallbackChildInfoById((previous) => {
        if (!(targetId in previous)) return previous;
        const next = { ...previous };
        delete next[targetId];
        return next;
      });
      setSubagentTabs((previous) => previous.filter((tab) => tab.childId !== targetId));
      setActiveTabId((current) => current === subagentTabId(targetId) ? null : current);
      setFallbackState((current) => (current?.childId === targetId ? null : current));
    };

    void fetch(`/api/sessions/${encodeURIComponent(targetId)}?deferThinking=1&deferMedia=1`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (controller.signal.aborted) return;
        if (response.status === 404) {
          dropInvalidTab();
          return;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = (await response.json()) as { sessionId?: string; info?: SessionInfo | null };
        if (controller.signal.aborted) return;
        const info = data.info;
        if (
          !info
          || info.id !== targetId
          || (data.sessionId !== undefined && data.sessionId !== targetId)
          || !info.subagent
          || !info.subagent.parentSessionId
          || (expectedCwd && info.cwd !== expectedCwd)
        ) {
          dropInvalidTab();
          return;
        }
        setFallbackChildInfoById((previous) => {
          const existing = previous[targetId];
          if (
            existing
            && existing.id === info.id
            && existing.name === info.name
            && existing.cwd === info.cwd
            && existing.modified === info.modified
            && existing.messageCount === info.messageCount
            && existing.subagent?.parentSessionId === info.subagent?.parentSessionId
            && existing.subagent?.name === info.subagent?.name
          ) {
            return previous;
          }
          return { ...previous, [targetId]: info };
        });
        const latestLabel = sessionTitle(info);
        const realParentId = info.subagent.parentSessionId;
        const realCwd = info.cwd;
        setSubagentTabs((previous) => {
          let changed = false;
          const next = previous.map((tab) => {
            if (tab.childId !== targetId) return tab;
            const nextCwd = realCwd || tab.cwd;
            if (tab.label === latestLabel && tab.parentId === realParentId && tab.cwd === nextCwd) {
              return tab;
            }
            changed = true;
            return { ...tab, label: latestLabel, parentId: realParentId, cwd: nextCwd };
          });
          return changed ? next : previous;
        });
        setFallbackState({ childId: targetId, loading: false, error: false });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setFallbackState({ childId: targetId, loading: false, error: true });
      });
    return () => controller.abort();
  }, [
    panelOpen,
    activeSubagentChildId,
    activeSubagentInList,
    activeSubagentCwdMismatch,
    pinnedQuerySettled,
    sessionListRefreshKey,
    workspaceCwd,
    fallbackRetryKey,
  ]);

  // Apply immediate title updates when a child session is renamed from the sidebar or main view.
  useEffect(() => {
    if (!renamedSession) return;
    const { sessionId, name } = renamedSession;
    setNameOverridesById((previous) => ({ ...previous, [sessionId]: name }));
    setFallbackChildInfoById((previous) => {
      const existing = previous[sessionId];
      if (!existing || existing.name === name) return previous;
      return { ...previous, [sessionId]: { ...existing, name } };
    });
    setSubagentTabs((previous) => {
      let changed = false;
      const next = previous.map((tab) => {
        if (tab.childId !== sessionId) return tab;
        const liveInfo = childById.get(sessionId)?.info ?? fallbackChildInfoById[sessionId];
        const nextLabel = name ?? (liveInfo ? sessionTitle({ ...liveInfo, name: undefined }) : undefined);
        if (tab.label === nextLabel) return tab;
        changed = true;
        return { ...tab, label: nextLabel };
      });
      return changed ? next : previous;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renamedSession]);

  const handleSubagentNameChange = useCallback((sessionId: string, name: string | undefined) => {
    setNameOverridesById((previous) => ({ ...previous, [sessionId]: name }));
    setFallbackChildInfoById((previous) => {
      const existing = previous[sessionId];
      if (!existing || existing.name === name) return previous;
      return { ...previous, [sessionId]: { ...existing, name } };
    });
    setSubagentTabs((previous) => previous.map((tab) => {
      if (tab.childId !== sessionId) return tab;
      const liveInfo = childById.get(sessionId)?.info ?? fallbackChildInfoById[sessionId];
      const nextLabel = name ?? (liveInfo ? sessionTitle({ ...liveInfo, name: undefined }) : undefined);
      return { ...tab, label: nextLabel };
    }));
    onSessionNameChange?.(sessionId, name);
  }, [childById, fallbackChildInfoById, onSessionNameChange]);

  const revealInFileTree = useCallback((filePath: string, isDir = false) => {
    if (!workspaceCwd) return;
    setFileTreeRevealRequest((current) => ({ path: filePath, id: (current?.id ?? 0) + 1, isDir }));
    openTool("file-tree");
  }, [openTool, workspaceCwd]);

  const goHomeIfShowingChild = useCallback((childId: string) => {
    const targetTabId = subagentTabId(childId);
    setActiveTabId((current) => current === targetTabId ? null : current);
  }, []);

  useEffect(() => {
    if (!sourceSessionId || !sourceParentId) return;
    if (requestedChild?.childId === sourceSessionId) return;
    goHomeIfShowingChild(sourceSessionId);
  }, [sourceSessionId, sourceParentId, requestedChild, restoredProject, goHomeIfShowingChild]);

  const closeSubagentTab = useCallback((tabId: string) => {
    setSubagentTabs((previous) => previous.filter((item) => item.id !== tabId));
  }, []);

  const removeHomeChild = homeChildrenQuery.removeChild;
  const removePinnedChild = pinnedChildrenQuery.removeChild;
  const closeChildTab = useCallback((childId: string) => {
    removeHomeChild(childId);
    removePinnedChild(childId);
    closeSubagentTab(subagentTabId(childId));
  }, [closeSubagentTab, removeHomeChild, removePinnedChild]);

  useImperativeHandle(
    ref,
    () => ({ openFile, revealInFileTree, goHomeIfShowingChild, closeChildTab }),
    [openFile, revealInFileTree, goHomeIfShowingChild, closeChildTab],
  );

  const closeTab = useCallback((tabId: string) => {
    if (tabId.startsWith("subagent:")) {
      closeSubagentTab(tabId);
      return;
    }

    if (tabId.startsWith("tool:")) {
      const tab = toolTabs.find((candidate) => candidate.id === tabId);
      const removeToolTab = () => setToolTabs((previous) => previous.filter((item) => item.id !== tabId));
      const close = tab && getRightPanelTool(tab.toolId)?.onCloseTab;
      if (tab && close) {
        void Promise.resolve(close(tab)).then((closed) => {
          if (closed) removeToolTab();
        }).catch(() => undefined);
      } else {
        removeToolTab();
      }
      return;
    }

    setFileTabs((previous) => previous.filter((tab) => tab.id !== tabId));
  }, [closeSubagentTab, toolTabs]);

  const handleSelectHomeChild = useCallback((child: SubagentChildItem) => {
    const label = sessionTitle(child.info);
    const parentId = child.info.subagent?.parentSessionId ?? homeParentId;
    if (!parentId) return;
    const cwd = child.info.cwd || workspaceCwd || "";
    const project = child.info.projectRoot ?? workspaceProjectRoot ?? cwd;
    if (onOpenChildWithParent) {
      onOpenChildWithParent({ childId: child.childId, parentId, cwd, project, label });
    } else if (cwd) {
      pinChild(child.childId, parentId, cwd, label);
    }
  }, [homeParentId, onOpenChildWithParent, pinChild, workspaceCwd, workspaceProjectRoot]);

  const handleSelectTab = useCallback((tabId: string) => {
    const subagent = subagentTabs.find((tab) => tab.id === tabId);
    if (subagent && sourceSessionId === subagent.childId && onOpenChildWithParent) {
      const project = workspaceProjectRoot ?? subagent.cwd;
      onOpenChildWithParent({
        childId: subagent.childId,
        parentId: subagent.parentId,
        cwd: subagent.cwd,
        project,
        label: subagent.label,
      });
      return;
    }
    setActiveTabId(tabId);
  }, [onOpenChildWithParent, sourceSessionId, subagentTabs, workspaceProjectRoot]);

  const tabs: RightPanelTab[] = [...toolTabs, ...subagentTabs, ...fileTabs];
  const tabBarTabs: Tab[] = tabs.flatMap<Tab>((tab) => {
    if (tab.type === "file") {
      return [{
        id: tab.id,
        label: tab.label,
        filePath: tab.filePath,
        sourceSessionId: tab.sourceSessionId,
      }];
    }
    if (tab.type === "subagent") {
      const liveChild = childById.get(tab.childId);
      const fallback = fallbackChildInfoById[tab.childId];
      const label = liveChild
        ? sessionTitle(liveChild.info)
        : fallback
          ? sessionTitle(fallback)
          : (tab.label || tab.childId.slice(0, 12));
      return [{
        id: tab.id,
        label,
        filePath: label,
        icon: <Bot size={14} strokeWidth={1.9} aria-hidden="true" />,
      }];
    }
    const tool = getRightPanelTool(tab.toolId);
    if (!tool) return [];
    const Icon = tool.Icon;
    return [{ id: tab.id, label: localizedToolTabLabel(t, tab, tool.id), filePath: tab.cwd, icon: <Icon size={14} /> }];
  });

  const activeTool = activeToolTab ? getRightPanelTool(activeToolTab.toolId) : null;
  const ActiveToolComponent = activeTool?.Component;

  const activeSubagentItem = activeSubagentTab ? (childById.get(activeSubagentTab.childId) ?? null) : null;
  const activeSubagentFallback = activeSubagentTab ? (fallbackChildInfoById[activeSubagentTab.childId] ?? null) : null;
  const activeSubagentFallbackState = activeSubagentTab && fallbackState?.childId === activeSubagentTab.childId
    ? fallbackState
    : null;
  const activeSubagentLoading = Boolean(
    activeSubagentTab
    && !activeSubagentItem
    && !activeSubagentFallback
    && (pinnedChildrenQuery.loading || activeSubagentFallbackState?.loading),
  );
  const activeSubagentLoadError = Boolean(
    activeSubagentTab
    && !activeSubagentItem
    && !activeSubagentFallback
    && (activeSubagentFallbackState?.error || (pinnedChildrenQuery.error && !activeSubagentFallbackState?.loading)),
  );
  const handleRetrySubagentLoad = useCallback(() => {
    pinnedChildrenQuery.refresh();
    setFallbackRetryKey((key) => key + 1);
  }, [pinnedChildrenQuery]);
  const activeSubagentSameAsMain = Boolean(
    activeSubagentTab && sourceSessionId && activeSubagentTab.childId === sourceSessionId,
  );
  const visibleChildId = panelOpen
    && activeSubagentTab
    && !activeSubagentSameAsMain
    && !activeSubagentCwdMismatch
    && Boolean(activeSubagentItem?.info ?? activeSubagentFallback)
    ? activeSubagentTab.childId
    : null;

  useEffect(() => {
    onVisibleChildChange?.(visibleChildId);
  }, [onVisibleChildChange, visibleChildId]);

  useEffect(() => () => {
    onVisibleChildChange?.(null);
  }, [onVisibleChildChange]);

  return (
    <>
      <div
        className={`right-panel-container glass-file-panel${panelOpen ? " right-panel-open" : " right-panel-closed"}${panelFullscreen ? " right-panel-fullscreen" : ""}`}
        style={{ display: "flex", flexDirection: "column", borderLeft: "1px solid var(--border)", background: "var(--bg)" }}
      >
        <div className="right-panel-toolbar">
          <div className="right-panel-toolbar-actions">
            <button type="button" className="right-panel-action" onClick={() => { setPanelFullscreen(false); setPanelOpen(false); setMenuOpen(false); }} title={t("panel.close")} aria-label={t("panel.close")}>
              <PanelIcon size={16} />
            </button>
            <button
              type="button"
              className={`right-panel-action${showingHome ? " is-active" : ""}`}
              onClick={goHome}
              title={t("panel.home")}
              aria-label={t("panel.home")}
              aria-pressed={showingHome}
            >
              <Home size={16} aria-hidden="true" />
            </button>
          </div>
          <div className="right-panel-toolbar-tabs">
            {tabBarTabs.length > 0 && (
              <TabBar
                tabs={tabBarTabs}
                activeTabId={activeTabId ?? ""}
                onSelectTab={handleSelectTab}
                onCloseTab={closeTab}
              />
            )}
          </div>
          <div ref={menuRef} className="right-panel-toolbar-actions">
            <button type="button" className="right-panel-action" onClick={toggleFullscreen} title={panelFullscreen ? t("panel.exitFullscreen") : t("panel.fullscreen")} aria-label={panelFullscreen ? t("panel.exitFullscreen") : t("panel.fullscreen")}>
              <FullscreenIcon exit={panelFullscreen} />
            </button>
            <button type="button" className="right-panel-action" onClick={() => setMenuOpen((open) => !open)} title={t("panel.newTool")} aria-label={t("panel.newTool")} aria-expanded={menuOpen}>
              <AddToolIcon />
            </button>
            {menuOpen && (
              <div className="right-panel-create-menu" role="menu" aria-label={t("panel.newTool")}>
                {rightPanelTools.map((tool) => {
                  const Icon = tool.Icon;
                  return (
                    <button key={tool.id} type="button" role="menuitem" disabled={!workspaceCwd} onClick={() => openTool(tool.id)}>
                      <Icon size={17} />
                      <span>{t("panel.newToolLabel", { tool: toolLabel(t, tool.id) })}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="right-panel-content">
          {!panelOpen && activeSubagentTab ? null : activeSubagentTab ? (
            <SubagentDetailView
              childId={activeSubagentTab.childId}
              parentId={activeSubagentTab.parentId}
              child={activeSubagentItem}
              fallbackInfo={activeSubagentFallback}
              loading={activeSubagentLoading}
              loadError={activeSubagentLoadError}
              onRetryLoad={handleRetrySubagentLoad}
              isSameAsMain={activeSubagentSameAsMain}
              onBackHome={goHome}
              onMoveChildHere={onMoveChildHere}
              onOpenFile={(filePath, fileName) => openFile(filePath, fileName, activeSubagentTab.childId, activeSubagentTab.cwd)}
              onSessionNameChange={handleSubagentNameChange}
              onAgentEnd={onChildAgentEnd}
            />
          ) : activeToolTab && ActiveToolComponent ? (
            <div className="right-panel-tool-content">
              <ActiveToolComponent
                tabId={activeToolTab.id}
                tabLabel={localizedToolTabLabel(t, activeToolTab, activeTool.id)}
                cwd={activeToolTab.cwd}
                projectRoot={workspaceProjectRoot ?? activeToolTab.cwd}
                sourceSessionId={sourceSessionId}
                explorerRefreshKey={explorerRefreshKey}
                fileTreeRevealRequest={fileTreeRevealRequest}
                onOpenFile={(filePath, fileName) => openFile(filePath, fileName, sourceSessionId, activeToolTab.cwd)}
                onAtMention={onAtMention}
                onRevealInFileTree={revealInFileTree}
              />
            </div>
          ) : activeFileTab ? (
            <FileTab tab={activeFileTab} onOpenFile={openFile} />
          ) : (
            <ToolLauncher
              key={homeParentId}
              onSessionDeleted={onSessionDeleted}
              disabled={!workspaceCwd}
              onOpenTool={openTool}
              subagentChildren={homeChildren}
              onSelectChild={handleSelectHomeChild}
            />
          )}
        </div>
      </div>
      {!panelOpen && (
        <button type="button" className="right-panel-open-button" onClick={openPanel} title={t("panel.open")} aria-label={t("panel.open")}>
          <PanelLeftClose size={17} aria-hidden="true" />
        </button>
      )}
    </>
  );
});

RightPanel.displayName = "RightPanel";
