"use client";

import { useEffect, useLayoutEffect, useState, useCallback, useRef, useMemo, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Archive, ArchiveRestore, ArrowLeftRight, Bot, Box, Check, ChevronDown, ChevronRight, Copy, Folder, FolderPlus, GitFork, List, LoaderCircle, MoreHorizontal, Network, PanelLeftClose, Pencil, PlugZap, Plus, RefreshCw, Settings, ScrollText, Tag, Trash2, X } from "lucide-react";
import type { SessionInfo } from "@/lib/types";
import type { UnreadSessions, UnreadSnapshot } from "@/lib/session-unread";
import { UnreadStateRecoveryNotice } from "./UnreadStateRecoveryNotice";
import { formatRelativeTime, rankSessionMatches, sessionTitle } from "@/lib/session-display";
import { copyText } from "@/lib/clipboard";
import { loadLastChat } from "@/lib/last-session";
import { getWorkspaceActivity, type WorkspaceActivity } from "@/lib/workspace-activity";
import { getWorkspaceDisplayGroups, getWorkspaceProjects } from "@/lib/workspace-order";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useBackdropDismiss } from "@/hooks/useBackdropDismiss";
import { useI18n } from "@/lib/i18n";
import { usePreferences } from "@/lib/preferences-context";
import { WorkspaceFileTree } from "./WorkspaceFileTree";
import { useWorkspaceRegistry } from "@/hooks/useWorkspaceRegistry";
import { DEFAULT_WORKSPACE_TAG, getWorkspaceEntries, workspaceName as projectLabel } from "@/lib/workspace-registry";
import { AllWorkspacesModal } from "./AllWorkspacesModal";
import { WorkspaceTagDialog } from "./WorkspaceTagDialog";
import { WorkspaceTag } from "./WorkspaceDialog";
import { SessionSearchControl } from "./SessionSearchControl";
import { useSessionSearch } from "@/hooks/useSessionSearch";
import { useDraftActivity } from "@/hooks/useDraftActivity";
import { DraftIndicator } from "./DraftIndicator";
import { SessionArchiveIndicator } from "./SessionArchiveIndicator";

interface Props {
  childLayout?: "branch"|"flat";
  showChildren?: boolean;
  showRunningChildrenOnly?: boolean;
  onChildListClick?: (child:SessionInfo)=>void;
  selectedSessionId: string | null;
  selectedSessionIsSubagent?: boolean;
  visibleChildSessionId?: string | null;
  onSelectSession: (session: SessionInfo) => void;
  onSessionsChange?: (sessions: SessionInfo[]) => void;
  onSessionRenamed?: (sessionId: string, name: string | undefined) => void;
  onNewSession?: (sessionId: string, cwd: string, projectRoot?: string) => void;
  restoringInitialSession?: boolean;
  initialNewSessionCwd?: string | null;
  onInitialRestoreDone?: () => void;
  refreshKey?: number;
  /** Local accepted-message timestamps until the session list catches up. */
  recentUserMessageWorkspaces?: ReadonlyMap<string, number>;
  onSessionDeleted?: (sessionId: string) => void;
  selectedCwd?: string | null;
  selectedProjectRoot?: string | null;
  onCwdChange?: (cwd: string | null, projectRoot?: string | null) => void;
  onOpenFile?: (filePath: string, fileName: string) => void;
  explorerRefreshKey?: number;
  onAtMention?: (relativePath: string, isDir: boolean) => void;
  showExplorer?: boolean;
  onOpenSkills?: () => void;
  onOpenMcp?: () => void;
  onOpenPlugins?: () => void;
  onOpenPacks?: () => void;
  onOpenSettings?: () => void;
  onClose?: () => void;
}

async function validateWorkspaceDirectory(cwd: string, signal: AbortSignal) {
  const response = await fetch("/api/cwd/validate", {
    signal,
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cwd }),
  });
  const data = await response.json() as { cwd?: string; projectRoot?: string; error?: string };
  if (!response.ok || data.error) throw new Error(data.error ?? `HTTP ${response.status}`);
  if (!data.cwd) throw new Error("Workspace validation did not return a path");
  return { cwd: data.cwd, projectRoot: data.projectRoot ?? data.cwd };
}

/** Substitute the home dir prefix with ~ (no path truncation) */
function displayCwd(cwd: string, homeDir?: string): string {
  return (homeDir && cwd.startsWith(homeDir)) ? "~" + cwd.slice(homeDir.length) : cwd;
}

/** Ellipsize the least significant part of a path/name on the left. */
function PathLabel({ text, style }: { text: string; style?: CSSProperties }) {
  return (
    <span
      style={{
        display: "block",
        minWidth: 0,
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
        lineHeight: 1.35,
        direction: "rtl",
        textAlign: "left",
        ...style,
      }}
    >
      <span style={{ unicodeBidi: "plaintext" }}>{text}</span>
    </span>
  );
}

interface DirectoryListing {
  path: string;
  entries: { name: string; path: string }[];
}

function DirectoryPickerModal({ open, onClose, onSelect }: { open: boolean; onClose: () => void; onSelect: (path: string) => Promise<string | null> }) {
  const backdrop = useBackdropDismiss(onClose);
  const { t } = useI18n();
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [loading, setLoading] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState("");
  const [pathInput, setPathInput] = useState("/");
  const [error, setError] = useState<string | null>(null);

  const loadDirectory = useCallback(async (path?: string) => {
    setLoading(true);
    setError(null);
    try {
      const query = path ? `?path=${encodeURIComponent(path)}` : "";
      const response = await fetch(`/api/cwd/browse${query}`, { cache: "no-store" });
      const data = await response.json() as DirectoryListing & { error?: string };
      if (!response.ok || data.error) throw new Error(data.error ?? `HTTP ${response.status}`);
      setListing(data);
      setPathInput(data.path);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setSelecting(false);
    setCreating(false);
    setNewWorkspaceName("");
    setListing(null);
    setPathInput("/");
    void loadDirectory();
  }, [open, loadDirectory]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  const crumbs = listing
    ? listing.path.split("/").filter(Boolean).reduce(
      (items, name) => [...items, { name, path: `${items[items.length - 1].path}/${name}` }],
      [{ name: "/", path: "/" }],
    )
    : [];
  const displayPath = listing?.path ?? "/";

  const chooseDirectory = async () => {
    if (!listing || selecting) return;
    setSelecting(true);
    setError(null);
    const selectError = await onSelect(listing.path);
    if (selectError) {
      setError(selectError);
      setSelecting(false);
      return;
    }
    onClose();
  };

  const createWorkspace = async () => {
    if (!listing || creating || selecting) return;
    const name = newWorkspaceName.trim();
    if (!name) {
      setError("Workspace name is required");
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const response = await fetch("/api/cwd/browse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: listing.path, name }),
      });
      const data = await response.json().catch(() => ({})) as { path?: string; error?: string };
      if (!response.ok || data.error || !data.path) {
        setError(data.error ?? `HTTP ${response.status}`);
        return;
      }
      const selectError = await onSelect(data.path);
      if (selectError) {
        setError(selectError);
        return;
      }
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setCreating(false);
    }
  };

  return createPortal(
    <div
      role="presentation"
      style={{ position: "fixed", inset: 0, zIndex: 1300, display: "flex", alignItems: "center", justifyContent: "center", padding: 16, background: "rgba(0,0,0,0.38)" }}
      {...backdrop}
    >
      <div className="modal-surface" role="dialog" aria-modal="true" aria-label="Select project folder" style={{ width: "min(720px, 100%)", height: "min(620px, calc(100dvh - 32px))", display: "flex", flexDirection: "column", overflow: "hidden", border: "1px solid var(--border)", borderRadius: 8, background: "var(--bg-panel)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "14px 16px", borderBottom: "1px solid var(--border)" }}>
          <Folder size={21} strokeWidth={2} aria-hidden="true" />
          <div style={{ flex: 1, minWidth: 0 }}><strong style={{ display: "block", fontSize: 16 }}>Select project folder</strong><span style={{ color: "var(--text-muted)", fontSize: 12 }}>Browse any accessible folder.</span></div>
          <button type="button" onClick={onClose} title={t("general.close")} aria-label={t("general.close")} style={{ display: "grid", placeItems: "center", width: 32, height: 32, padding: 0, background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer" }}><X size={18} aria-hidden="true" /></button>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 4, minWidth: 0, padding: "10px 16px", borderBottom: "1px solid var(--border)", fontFamily: "var(--font-mono)", fontSize: 12 }}>
          {crumbs.map((crumb, index) => <span key={crumb.path} style={{ display: "flex", alignItems: "center", minWidth: 0 }}>
            {index > 0 && <span style={{ color: "var(--text-dim)", padding: "0 4px" }}>/</span>}
            <button type="button" onClick={() => void loadDirectory(crumb.path)} style={{ minWidth: 0, padding: "2px 3px", background: "none", border: "none", color: crumb.path === listing?.path ? "var(--text)" : "var(--accent)", cursor: "pointer", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{crumb.name}</button>
          </span>)}
        </div>
        <form onSubmit={(event) => { event.preventDefault(); void loadDirectory(pathInput); }} style={{ display: "flex", gap: 8, padding: "10px 16px", borderBottom: "1px solid var(--border)" }}>
          <input value={pathInput} onChange={(event) => setPathInput(event.target.value)} disabled={loading || selecting || creating} aria-label="Folder path" placeholder="/path/to/project" style={{ flex: 1, minWidth: 0, minHeight: 34, padding: "0 9px", background: "var(--bg)", border: "1px solid var(--border)", borderRadius: 5, color: "var(--text)", font: "12px var(--font-mono)" }} />
          <button type="submit" disabled={!pathInput.trim() || loading || selecting || creating} style={{ minHeight: 34, padding: "0 13px", background: "var(--bg)", border: "1px solid var(--border)", borderRadius: 5, color: "var(--text)", cursor: "pointer", opacity: !pathInput.trim() || loading || selecting || creating ? 0.6 : 1 }}>Open</button>
        </form>
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 8 }}>
          {loading && <div style={{ padding: 14, color: "var(--text-muted)", fontSize: 13 }}>Loading folders...</div>}
          {!loading && error && <div style={{ padding: 14, color: "#dc2626", fontSize: 13 }}>{error}</div>}
          {!loading && !error && listing?.entries.length === 0 && <div style={{ padding: 14, color: "var(--text-muted)", fontSize: 13 }}>{t("app.noSubfolders")}</div>}
          {!loading && listing?.entries.map((entry) => <button key={entry.path} type="button" onClick={() => void loadDirectory(entry.path)} style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", minHeight: 40, padding: "0 10px", background: "none", border: "none", borderRadius: 5, color: "var(--text)", cursor: "pointer", textAlign: "left" }}>
            <Folder size={18} strokeWidth={2} aria-hidden="true" style={{ color: "var(--accent)", flexShrink: 0 }} />
            <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 13 }}>{entry.name}</span>
            <ChevronRight size={16} strokeWidth={2} aria-hidden="true" style={{ color: "var(--text-dim)", flexShrink: 0 }} />
          </button>)}
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", padding: "12px 16px", borderTop: "1px solid var(--border)" }}>
          <span style={{ flex: "1 1 100%", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--text-muted)", font: "12px var(--font-mono)" }}>{displayPath}</span>
          <form onSubmit={(event) => { event.preventDefault(); void createWorkspace(); }} style={{ display: "flex", flex: "1 1 280px", minWidth: 0, gap: 8 }}>
            <input value={newWorkspaceName} onChange={(event) => setNewWorkspaceName(event.target.value)} disabled={creating || selecting} aria-label={t("app.workspaceFolderName")} placeholder={t("app.workspaceFolderName")} style={{ flex: 1, minWidth: 0, minHeight: 34, padding: "0 9px", background: "var(--bg)", border: "1px solid var(--border)", borderRadius: 5, color: "var(--text)", font: "12px var(--font-mono)" }} />
            <button type="submit" disabled={!listing || !newWorkspaceName.trim() || creating || selecting} style={{ display: "flex", alignItems: "center", gap: 6, minHeight: 34, padding: "0 13px", background: "var(--bg)", border: "1px solid var(--border)", borderRadius: 5, color: "var(--text)", cursor: creating ? "wait" : "pointer", opacity: !listing || !newWorkspaceName.trim() || selecting ? 0.6 : 1 }}><FolderPlus size={15} aria-hidden="true" />{creating ? t("app.creating") : t("general.create")}</button>
          </form>
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: 8, marginLeft: "auto" }}>
            <button type="button" onClick={onClose} style={{ minHeight: 34, padding: "0 13px", background: "var(--bg)", border: "1px solid var(--border)", borderRadius: 5, color: "var(--text)", cursor: "pointer" }}>{t("general.cancel")}</button>
            <button type="button" onClick={() => void chooseDirectory()} disabled={!listing || loading || selecting || creating} style={{ minHeight: 34, padding: "0 13px", background: "var(--accent)", border: "1px solid var(--accent)", borderRadius: 5, color: "#fff", cursor: selecting ? "wait" : "pointer", opacity: !listing || loading || creating ? 0.6 : 1 }}>{selecting ? t("app.selecting") : t("general.select")}</button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

const DROPDOWN_ANIMATION_MS = 140;
const MOBILE_MORE_MENU_MAX_HEIGHT = 280;

type WorkspaceActionMenu = {
  project: string;
  anchor: HTMLDivElement;
  inOverflow: boolean;
  focusOnOpen: boolean;
};

type WorkspaceActionMenuSnapshot = {
  openingId: number;
  project: string;
  above: boolean;
  maxHeight: number;
  position: CSSProperties;
};

function AnimatedDropdown({
  open, children, style, slide = "down", reverseVertical = false,
}: {
  open: boolean;
  children: ReactNode;
  style: CSSProperties;
  slide?: "down" | "right";
  reverseVertical?: boolean;
}) {
  const [mounted, setMounted] = useState(open);

  useEffect(() => {
    if (open) {
      setMounted(true);
    } else if (mounted) {
      const timeout = setTimeout(() => setMounted(false), DROPDOWN_ANIMATION_MS);
      return () => clearTimeout(timeout);
    }
  }, [open, mounted]);

  if (!open && !mounted) return null;

  return (
    <div
      className="overlay-surface animated-dropdown"
      data-slide={reverseVertical ? "up" : slide}
      data-state={open ? "open" : "closed"}
      style={{
        ...style,
        animationDuration: `${DROPDOWN_ANIMATION_MS}ms`,
        pointerEvents: open ? "auto" : "none",
      }}
    >
      {children}
    </div>
  );
}



interface SessionArchiveActions {
  ids: ReadonlySet<string>;
  searching: boolean;
  onChange: (id: string, archived: boolean) => Promise<void>;
}

interface SessionTreeNode {
  session: SessionInfo;
  children: SessionTreeNode[];
}

function sessionTreeParent(session: SessionInfo, showForks: boolean, childBranches: boolean) {
  if (session.subagent) return childBranches ? session.subagent.parentSessionId : undefined;
  return showForks ? session.parentSessionId : undefined;
}

function buildSessionTree(sessions: SessionInfo[], showForkHierarchy: boolean, childBranches=false): SessionTreeNode[] {
  if (!showForkHierarchy && !childBranches) {
    return sessions
      .map((session) => ({ session, children: [] }))
      .sort((a, b) => b.session.modified.localeCompare(a.session.modified));
  }

  const byId = new Map<string, SessionTreeNode>();
  for (const s of sessions) {
    byId.set(s.id, { session: s, children: [] });
  }

  // Build a map of parentSessionId chains so we can resolve missing ancestors
  const parentOf = new Map<string, string>();
  for (const s of sessions) {
    const parent = sessionTreeParent(s, showForkHierarchy, childBranches);
    if (parent) parentOf.set(s.id, parent);
  }

  // Walk up the parentSessionId chain to find the nearest ancestor that exists in byId.
  // Native subagent children attach only to their direct parent (orphans stay top-level
  // instead of being adopted by an unrelated grandparent).
  function resolveAncestor(id: string): string | null {
    const node = byId.get(id);
    if (node?.session.subagent) {
      const directParent = parentOf.get(id);
      return directParent && byId.has(directParent) ? directParent : null;
    }
    let cur = parentOf.get(id);
    const visited = new Set<string>();
    while (cur) {
      if (visited.has(cur)) return null; // cycle guard
      visited.add(cur);
      if (byId.has(cur)) return cur;
      cur = parentOf.get(cur);
    }
    return null;
  }

  const roots: SessionTreeNode[] = [];
  for (const node of byId.values()) {
    const ancestor = resolveAncestor(node.session.id);
    if (ancestor) {
      byId.get(ancestor)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  // Sort each level by modified desc
  const sort = (nodes: SessionTreeNode[]) => {
    nodes.sort((a, b) => b.session.modified.localeCompare(a.session.modified));
    nodes.forEach((n) => sort(n.children));
  };
  sort(roots);
  return roots;
}

const SCRAMBLE_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*";

function useScramble(target: string, running: boolean): string {
  const [display, setDisplay] = useState(target);
  const frameRef = useRef<number | null>(null);
  const iterRef = useRef(0);

  useEffect(() => {
    if (!running) {
      setDisplay(target);
      return;
    }
    iterRef.current = 0;
    const totalFrames = target.length * 4;

    const step = () => {
      iterRef.current += 1;
      const progress = iterRef.current / totalFrames;
      const resolved = Math.floor(progress * target.length);

      setDisplay(
        target
          .split("")
          .map((char, i) => {
            if (char === " ") return " ";
            if (i < resolved) return char;
            return SCRAMBLE_CHARS[Math.floor(Math.random() * SCRAMBLE_CHARS.length)];
          })
          .join("")
      );

      if (iterRef.current < totalFrames) {
        frameRef.current = requestAnimationFrame(step);
      } else {
        setDisplay(target);
      }
    };

    frameRef.current = requestAnimationFrame(step);
    return () => { if (frameRef.current) cancelAnimationFrame(frameRef.current); };
  }, [target, running]);

  return display;
}

function PiAgentTitle() {
  const [showVersion, setShowVersion] = useState(false);
  const [scrambling, setScrambling] = useState(false);
  const revertTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const target = showVersion ? `${process.env.NEXT_PUBLIC_APP_VERSION ?? "0.0.0"}p${process.env.NEXT_PUBLIC_PI_VERSION ?? "0.0.0"}` : "Pivot UI ";
  const display = useScramble(target, scrambling);

  const triggerScramble = useCallback((toVersion: boolean) => {
    setShowVersion(toVersion);
    setScrambling(true);
    setTimeout(() => setScrambling(false), (toVersion ? 6 : 8) * 4 * (1000 / 60) + 100);
  }, []);

  const handleClick = useCallback(() => {
    if (revertTimerRef.current) clearTimeout(revertTimerRef.current);

    const next = !showVersion;
    triggerScramble(next);

    if (next) {
      revertTimerRef.current = setTimeout(() => triggerScramble(false), 3000);
    }
  }, [showVersion, triggerScramble]);

  useEffect(() => () => { if (revertTimerRef.current) clearTimeout(revertTimerRef.current); }, []);

  return (
    <button
      className="sidebar-brand-title"
      onClick={handleClick}
      style={{
        background: "none", border: "none", padding: 0, cursor: "default",
        fontWeight: 700, fontSize: 15, letterSpacing: "-0.01em",
        color: showVersion ? "var(--accent)" : "var(--text)",
        fontFamily: "var(--font-mono)",
        minWidth: "6ch",
      }}
    >
      {display}
    </button>
  );
}

function SidebarNavigationAction({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      className="sidebar-navigation-action"
      onClick={onClick}
      disabled={disabled}
    >
      <span className="sidebar-navigation-icon" aria-hidden="true">{children}</span>
      <span>{label}</span>
    </button>
  );
}

export function SessionSidebar({ childLayout = "branch", showChildren = true, showRunningChildrenOnly = false, onChildListClick, selectedSessionId, selectedSessionIsSubagent = false, visibleChildSessionId = null, onSelectSession, onSessionsChange, onSessionRenamed, onNewSession, restoringInitialSession, initialNewSessionCwd, onInitialRestoreDone, refreshKey, recentUserMessageWorkspaces = new Map(), onSessionDeleted, selectedCwd: selectedCwdProp, selectedProjectRoot, onCwdChange, onOpenFile, explorerRefreshKey, onAtMention, showExplorer = true, onOpenSkills, onOpenMcp, onOpenPlugins, onOpenPacks, onOpenSettings, onClose }: Props) {
  const isMobile = useIsMobile();
  const { t } = useI18n();
  const { preferences } = usePreferences();
  const [allSessions, setAllSessions] = useState<SessionInfo[]>([]);
  const [archivedIds, setArchivedIds] = useState<Set<string>>(() => new Set());
  const [viewingArchive, setViewingArchive] = useState(false);
  const [archiveError, setArchiveError] = useState<"read" | "save" | null>(null);
  const archiveUpdateRef = useRef(0);
  const toggleArchiveView = () => setViewingArchive((current) => !current);
  const sessionListRef = useRef<HTMLDivElement>(null);
  const viewToggleRef = useRef<HTMLButtonElement>(null);
  const archiveFocus = useRef<{ id: string; index: number } | null>(null);
  const showForks = preferences["fork-hierarchy-enabled"];
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const toggleCollapsed = (id: string) => {
    setCollapsedIds((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  };
  const revealSearchResult = useRef<string | null>(null);
  const [searchExpanded, setSearchExpanded] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const search = useSessionSearch(searchQuery);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedCwd, setSelectedCwd] = useState<string | null>(null);
  const [homeDir, setHomeDir] = useState<string>("");
  const [workspaceMenu, setWorkspaceMenu] = useState<WorkspaceActionMenu | "new" | null>(null);
  const workspaceActionMenu = workspaceMenu === "new" ? null : workspaceMenu;
  // Keep the last target and position while the dropdown animates out.
  const [workspaceActionMenuSnapshot, setWorkspaceActionMenuSnapshot] = useState<WorkspaceActionMenuSnapshot | null>(null);
  const workspaceActionMenuRef = useRef<HTMLDivElement>(null);
  const [workspaceArchiveConfirmation, setWorkspaceArchiveConfirmation] = useState<string | null>(null);
  const [copiedWorkspacePath, setCopiedWorkspacePath] = useState<string | null>(null);
  const workspaceCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const moreWorkspacesCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [moreWorkspacesOpen, setMoreWorkspacesOpen] = useState(false);
  const moreWorkspacesAnchorRef = useRef<HTMLDivElement>(null);
  const [moreWorkspacesMenu, setMoreWorkspacesMenu] = useState<HTMLDivElement | null>(null);
  const [moreMenuPlacement, setMoreMenuPlacement] = useState({ above: false, maxHeight: MOBILE_MORE_MENU_MAX_HEIGHT, listMaxHeight: 233 });
  const [directoryPickerOpen, setDirectoryPickerOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const newWorkspaceMenuRef = useRef<HTMLDivElement>(null);
  const [explorerOpen, setExplorerOpen] = useState(true);
  const [explorerKey, setExplorerKey] = useState(0);
  const [sessionRefreshDone, setSessionRefreshDone] = useState(false);
  const [explorerRefreshDone, setExplorerRefreshDone] = useState(false);
  const [runningSessionIds, setRunningSessionIds] = useState<Set<string>>(() => new Set());
  const [unreadSessions, setUnreadSessions] = useState<UnreadSessions>({});
  const [unreadStateCorrupt, setUnreadStateCorrupt] = useState(false);
  const [rebuildingUnread, setRebuildingUnread] = useState(false);
  const [unreadRebuildError, setUnreadRebuildError] = useState<string | null>(null);
  const [readPending, setReadPending] = useState<Set<string>>(() => new Set());
  const subagentSessionIds = useMemo(() => new Set(allSessions.filter((s) => Boolean(s.subagent)).map((s) => s.id)), [allSessions]);
  const unreadSessionIds = useMemo(() => new Set(Object.keys(unreadSessions).filter((id) => unreadSessions[id] === "success" && !readPending.has(id) && !subagentSessionIds.has(id))), [unreadSessions, readPending, subagentSessionIds]);
  const errorSessionIds = useMemo(() => new Set(Object.keys(unreadSessions).filter((id) => unreadSessions[id] === "error" && !readPending.has(id))), [unreadSessions, readPending]);
  const waitingSessionIds = useMemo(() => new Set(Object.keys(unreadSessions).filter((id) => unreadSessions[id] === "waiting")), [unreadSessions]);
  // Both searches span the two lists but still respect subagent visibility.
  const searchableSessions = useMemo(() => {
    if (showChildren && !showRunningChildrenOnly) return allSessions;
    return allSessions.filter((session) => {
      if (!session.subagent) return true;
      return showChildren && (runningSessionIds.has(session.id) || unreadSessions[session.id] === "error");
    });
  }, [allSessions, showChildren, showRunningChildrenOnly, runningSessionIds, unreadSessions]);
  const { records: workspaceRecords, ready: workspacesReady, error: workspaceError, refresh: refreshWorkspaces, update: updateWorkspace } = useWorkspaceRegistry();
  const hiddenWorkspaces = useMemo(() => new Set(workspaceRecords.filter((record) => record.removed).map((record) => record.path)), [workspaceRecords]);
  const activeRoot = allSessions.find((session) => session.cwd === selectedCwd)?.projectRoot
    ?? (selectedCwd === selectedCwdProp ? selectedProjectRoot : null) ?? selectedCwd;
  const { draftSessionIds, workspaceDraftUpdates } = useDraftActivity(allSessions, activeRoot);
  const workspaceEntries = useMemo(() => getWorkspaceEntries(allSessions, workspaceRecords, activeRoot, workspaceDraftUpdates.keys()),
    [allSessions, workspaceRecords, activeRoot, workspaceDraftUpdates]);
  const customWorkspaces = useMemo(() => workspaceEntries.map((entry) => entry.path), [workspaceEntries]);
  const workspaceTags = useMemo(() => new Map(workspaceRecords.map((record) => [record.path, record.tag])), [workspaceRecords]);
  const [allWorkspacesOpen, setAllWorkspacesOpen] = useState(false);
  const [tagWorkspace, setTagWorkspace] = useState<string | null>(null);
  // A fresh list request can detect on-disk damage or a manual repair, but may
  // not overwrite a live update or repair that arrived while it was in flight.
  const unreadUpdateRef = useRef(0);
  const applyUnreadSnapshot = useCallback((snapshot: Partial<UnreadSnapshot>) => {
    setUnreadSessions(snapshot.unreadSessions ?? {});
    setUnreadStateCorrupt(snapshot.unreadStateCorrupt === true);
    if (!snapshot.unreadStateCorrupt) setUnreadRebuildError(null);
  }, []);
  const pendingReadRef = useRef(new Set<string>());
  // Once the SSE stream has delivered a frame it is the source of truth for
  // running/error state; late /api/sessions responses must not overwrite it.
  const sseAuthoritativeRef = useRef(false);
  const sessionRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const explorerRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const onSessionsChangeRef = useRef(onSessionsChange);
  onSessionsChangeRef.current = onSessionsChange;
  const listRequestRef = useRef(0);
  const loadSessions = useCallback(async (showLoading = false, manualRefresh = false) => {
    const request = ++listRequestRef.current;
    const archiveUpdate = archiveUpdateRef.current;
    const unreadUpdate = unreadUpdateRef.current;
    try {
      if (showLoading) setLoading(true);
      const res = await fetch("/api/sessions");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json() as { sessions: SessionInfo[]; archivedSessionIds: string[] | null; runningSessionIds?: string[] } & Partial<UnreadSnapshot>;
      if (listRequestRef.current !== request) return;
      if (archiveUpdate === archiveUpdateRef.current) {
        if (data.archivedSessionIds === null) setArchiveError("read");
        else {
          setArchivedIds(new Set(data.archivedSessionIds));
          setArchiveError(null);
        }
      }
      setAllSessions(data.sessions);
      onSessionsChangeRef.current?.(data.sessions);
      // Treat the fetched status sets as an initial fallback only. Once SSE is
      // live it owns this state, so a slow fetch can't revive a stale snapshot.
      if (!sseAuthoritativeRef.current) {
        setRunningSessionIds(new Set(data.runningSessionIds ?? []));
      }
      if (unreadUpdate === unreadUpdateRef.current) applyUnreadSnapshot(data);
      setError(null);
      if (manualRefresh) {
        setSessionRefreshDone(true);
        if (sessionRefreshTimerRef.current) clearTimeout(sessionRefreshTimerRef.current);
        sessionRefreshTimerRef.current = setTimeout(() => setSessionRefreshDone(false), 2000);
      }
    } catch (e) {
      if (listRequestRef.current === request) setError(String(e));
    } finally {
      if (listRequestRef.current === request) setLoading(false);
    }
  }, [applyUnreadSnapshot]);

  const changeArchive = async (id: string, archived: boolean) => {
    try {
      const response = await fetch(`/api/sessions/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archived }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      // Track the focused row at commit time, not on click: the user may
      // have moved to another control while the request was pending.
      const list = sessionListRef.current;
      const focused = document.activeElement?.closest<HTMLElement>("[data-session-id]");
      if (list && focused?.dataset.sessionId === id && list.contains(focused)) {
        const rows = Array.from(list.querySelectorAll<HTMLElement>("[data-session-id]"));
        archiveFocus.current = { id, index: rows.indexOf(focused) };
      }
      // Ignore older list responses without reloading every session per click.
      archiveUpdateRef.current++;
      setArchivedIds((current) => {
        const next = new Set(current);
        if (archived) next.add(id);
        else next.delete(id);
        return next;
      });
      setArchiveError(null);
    } catch {
      setArchiveError((current) => current === "read" ? current : "save");
    }
  };

  useLayoutEffect(() => {
    const pending = archiveFocus.current;
    const list = sessionListRef.current;
    if (!pending || !list) return;
    archiveFocus.current = null;
    // Mixed search keeps the row; a regular list removes it. Prefer the
    // next visible row, then the previous one, then the active toolbar.
    const rows = list.querySelectorAll<HTMLElement>("[data-session-id]");
    const current = list.querySelector<HTMLElement>(`[data-session-id="${CSS.escape(pending.id)}"]`);
    const row = current ?? rows[pending.index] ?? rows[pending.index - 1];
    const target = row?.querySelector<HTMLElement>(".sidebar-session-main, input, button")
      ?? (searchExpanded ? list.parentElement?.querySelector<HTMLInputElement>(".session-search-input-row input") : viewToggleRef.current);
    target?.focus();
  }, [archivedIds, searchExpanded]);

  const rebuildUnread = async () => {
    if (rebuildingUnread || !unreadStateCorrupt) return;
    setRebuildingUnread(true);
    setUnreadRebuildError(null);
    const unreadUpdate = unreadUpdateRef.current;
    try {
      const res = await fetch("/api/sessions/unread/rebuild", { method: "POST" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      const snapshot: UnreadSnapshot = await res.json();
      if (unreadUpdate === unreadUpdateRef.current) {
        unreadUpdateRef.current++;
        applyUnreadSnapshot(snapshot);
      }
    } catch (error) {
      const detail = error instanceof Error ? ` ${error.message}` : "";
      setUnreadRebuildError(t("sidebar.unreadRebuildFailed") + detail);
    } finally {
      setRebuildingUnread(false);
    }
  };

  const initialLoadDone = useRef(false);
  useEffect(() => {
    const isFirst = !initialLoadDone.current;
    initialLoadDone.current = true;
    loadSessions(isFirst);
  }, [loadSessions, refreshKey]);

  useEffect(() => {
    const onFocus = () => { void loadSessions(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [loadSessions]);

  // The confirmation is intentionally scoped to the open workspace menu. A
  // menu close, workspace switch, or opening the new-workspace menu starts the
  // archive flow over from its first click.
  useEffect(() => {
    setWorkspaceArchiveConfirmation(null);
    setCopiedWorkspacePath(null);
    if (workspaceCopyTimerRef.current !== null) {
      clearTimeout(workspaceCopyTimerRef.current);
      workspaceCopyTimerRef.current = null;
    }
  }, [workspaceMenu]);

  useEffect(() => () => {
    if (workspaceCopyTimerRef.current !== null) clearTimeout(workspaceCopyTimerRef.current);
    if (moreWorkspacesCloseTimerRef.current !== null) clearTimeout(moreWorkspacesCloseTimerRef.current);
  }, []);

  const cancelMoreWorkspacesClose = useCallback(() => {
    if (moreWorkspacesCloseTimerRef.current !== null) {
      clearTimeout(moreWorkspacesCloseTimerRef.current);
      moreWorkspacesCloseTimerRef.current = null;
    }
  }, []);

  const closeMoreWorkspacesSoon = useCallback(() => {
    cancelMoreWorkspacesClose();
    if (isMobile || workspaceActionMenu?.inOverflow) return;
    moreWorkspacesCloseTimerRef.current = setTimeout(() => {
      moreWorkspacesCloseTimerRef.current = null;
      setMoreWorkspacesOpen(false);
    }, 200);
  }, [cancelMoreWorkspacesClose, isMobile, workspaceActionMenu?.inOverflow]);

  // Live running status via SSE — no polling. The server pushes the current
  // set of running session ids whenever any session starts/stops working.
  useEffect(() => {
    const source = new EventSource("/api/agent/running/events");

    source.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data) as { type?: string; runningSessionIds?: string[] } & Partial<UnreadSnapshot>;
        if (data.type === "running") {
          sseAuthoritativeRef.current = true;
          setRunningSessionIds(new Set(data.runningSessionIds ?? []));
        } else if (data.type === "unread" && data.unreadSessions) {
          unreadUpdateRef.current++;
          applyUnreadSnapshot(data);
        } else if (data.type === "session-index-rebuilt") {
          void loadSessions();
        }
      } catch {
        // ignore malformed frames
      }
    };

    // On error EventSource auto-reconnects; keep the last known state meanwhile.
    return () => source.close();
  }, [applyUnreadSnapshot, loadSessions]);

  useEffect(() => {
    const markSessionRead = (id: string, isSubagent: boolean) => {
      if (document.visibilityState !== "visible" || runningSessionIds.has(id) || pendingReadRef.current.has(id)) return;
      const status = unreadSessions[id];
      // Native subagents never surface "success" unread dots, so only clear their
      // failure ("error") flag when viewed; ordinary sessions clear both.
      if (isSubagent ? status !== "error" : (status !== "success" && status !== "error")) return;
      pendingReadRef.current.add(id);
      setReadPending((previous) => new Set(previous).add(id));
      void fetch(`/api/sessions/${encodeURIComponent(id)}/read`, { method: "POST" })
        .then((response) => {
          if (response.status === 409) { void loadSessions(); return; }
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          setUnreadSessions((previous) => {
            if (previous[id] !== status) return previous;
            const next = { ...previous };
            delete next[id];
            return next;
          });
        })
        .catch((error) => console.error("[pivot-ui] failed to mark session read:", error))
        .finally(() => {
          pendingReadRef.current.delete(id);
          setReadPending((previous) => { const next = new Set(previous); next.delete(id); return next; });
        });
    };
    const markRead = () => {
      if (selectedSessionId) {
        markSessionRead(selectedSessionId, selectedSessionIsSubagent || subagentSessionIds.has(selectedSessionId));
      }
      if (visibleChildSessionId && visibleChildSessionId !== selectedSessionId) {
        markSessionRead(visibleChildSessionId, true);
      }
    };
    markRead();
    document.addEventListener("visibilitychange", markRead);
    return () => document.removeEventListener("visibilitychange", markRead);
  }, [selectedSessionId, selectedSessionIsSubagent, visibleChildSessionId, runningSessionIds, unreadSessions, subagentSessionIds, loadSessions]);

  useEffect(() => {
    if (explorerRefreshKey !== undefined) setExplorerKey((k) => k + 1);
  }, [explorerRefreshKey]);

  useEffect(() => {
    fetch("/api/home").then((r) => r.json()).then((d: { home?: string }) => {
      if (d.home) setHomeDir(d.home);
    }).catch(() => {});
  }, []);

  const restoredRef = useRef(false);
  const [restoringWorkspace, setRestoringWorkspace] = useState(false);

  /** Resolve the project root for a cwd from the loaded session data. */
  const projectRootFor = useCallback((cwd: string | null): string | null => {
    if (!cwd) return null;
    const match = allSessions.find((s) => s.cwd === cwd);
    return match?.projectRoot ?? (cwd === selectedCwdProp ? selectedProjectRoot : null) ?? cwd;
  }, [allSessions, selectedCwdProp, selectedProjectRoot]);

  // Notify parent only when the effective cwd actually changes (not when
  // projectRootFor identity changes due to session/worktree refreshes).
  const lastNotifiedCwdRef = useRef<string | null>(null);
  useEffect(() => {
    if (lastNotifiedCwdRef.current === selectedCwd) return;
    lastNotifiedCwdRef.current = selectedCwd;
    onCwdChange?.(selectedCwd, projectRootFor(selectedCwd));
  }, [selectedCwd, onCwdChange, projectRootFor]);

  // Keep the selected workspace in sync with the active chat or a worktree
  // chosen from the input toolbar. A local project click is not snapped back
  // because the parent receives it through the selectedCwd effect above.
  const lastSyncedCwdPropRef = useRef<string | null>(null);
  useEffect(() => {
    if (selectedCwdProp && selectedCwdProp !== lastSyncedCwdPropRef.current) {
      lastSyncedCwdPropRef.current = selectedCwdProp;
      setSelectedCwd(selectedCwdProp);
    }
  }, [selectedCwdProp]);

  // Show the target's indexed conversations immediately, but only commit
  // a working directory (and mount its tools) after server validation.
  const [pendingProject, setPendingProject] = useState<string | null>(null);
  const selection = useRef<AbortController | null>(null);
  const cancelSelection = useCallback(() => {
    selection.current?.abort();
    selection.current = null;
    setPendingProject(null);
  }, []);
  useEffect(() => {
    cancelSelection();
    return () => selection.current?.abort();
  }, [selectedCwd, selectedCwdProp, cancelSelection]);

  // Workspace metadata is not filesystem permission. Revalidate before
  // selecting a workspace or restoring a sessionless composer.
  const handleProjectSelect = useCallback(async (project: string, onSettled?: () => void, picker?: { tag?: string }) => {
    selection.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    selection.current = controller;
    if (!picker && !onSettled) {
      setPendingProject(project);
      setMoreWorkspacesOpen(false);
    } else setPendingProject(null);
    try {
      let { cwd, projectRoot: root } = await validateWorkspaceDirectory(project, signal);
      if (signal.aborted) return null;
      if (picker && (picker.tag || hiddenWorkspaces.has(root))) {
        const { tag } = picker;
        await updateWorkspace({ path: root, removed: false, ...(tag ? { tag, tagIfEmpty: true } : {}) });
        if (signal.aborted) return null;
      }
      // Homepage new-chat restoration is explicit and must not consult a
      // workspace's older session record. Ordinary switches restore it.
      const remembered = onSettled ? null : loadLastChat(root);
      let target = remembered?.kind === "session"
        ? allSessions.find((s) => s.id === remembered.sessionId && !archivedIds.has(s.id) && (s.projectRoot ?? s.cwd) === root)
        : undefined;
      if (target && target.cwd !== cwd) {
        try {
          cwd = (await validateWorkspaceDirectory(target.cwd, signal)).cwd;
        } catch {
          target = undefined;
        }
      } else if (remembered?.kind === "new" && remembered.cwd !== cwd) {
        try {
          cwd = (await validateWorkspaceDirectory(remembered.cwd, signal)).cwd;
        } catch {
          // A removed worktree falls back to the project's new-chat screen.
        }
      }
      if (signal.aborted) return null;
      setViewingArchive(false);
      setSelectedCwd(cwd);
      if (target) onSelectSession(target);
      else onNewSession?.("", cwd, root);
      setWorkspaceMenu(null);
      setMoreWorkspacesOpen(false);
      setError(null);
    } catch (error) {
      if (signal.aborted) return null;
      setError(String(error));
      return error instanceof Error ? error.message : String(error);
    } finally {
      if (selection.current === controller) {
        selection.current = null;
        setPendingProject(null);
      }
      onSettled?.();
    }
    return null;
  }, [allSessions, archivedIds, onSelectSession, onNewSession, hiddenWorkspaces, updateWorkspace]);

  // AppShell owns restoration by session ID. Only choose a default workspace
  // when it has no session to restore.
  useEffect(() => {
    if (selection.current || !workspacesReady || loading || restoringWorkspace || restoringInitialSession) return;

    if (selectedCwd === null && !selectedCwdProp) {
      if (initialNewSessionCwd && !restoredRef.current) {
        restoredRef.current = true;
        // Registry metadata does not grant filesystem access: validate even
        // remembered, sessionless workspaces before opening the composer.
        setRestoringWorkspace(true);
        void handleProjectSelect(initialNewSessionCwd, () => {
          setRestoringWorkspace(false);
          onInitialRestoreDone?.();
        });
        return;
      }
      const projects = getWorkspaceProjects(allSessions, customWorkspaces, hiddenWorkspaces, recentUserMessageWorkspaces, workspaceDraftUpdates);
      if (projects.length > 0) void handleProjectSelect(projects[0]);
    }
  }, [allSessions, selectedCwd, selectedCwdProp, restoringInitialSession, initialNewSessionCwd, onInitialRestoreDone, customWorkspaces, hiddenWorkspaces, recentUserMessageWorkspaces, workspaceDraftUpdates, workspacesReady, loading, restoringWorkspace, handleProjectSelect]);

  // An automatic `tag` is sent as `tagIfEmpty`, so a tag another client already
  // stored is never overwritten.
  const selectWorkspaceDirectory = useCallback((path: string, tag?: string) =>
    handleProjectSelect(path, undefined, { tag }), [handleProjectSelect]);

  const handleDefaultCwd = useCallback(async (): Promise<string | null> => {
    cancelSelection();
    const controller = new AbortController();
    selection.current = controller;
    try {
      // Read the browser's local calendar on each click, including after a time zone change.
      const now = new Date();
      const month = String(now.getMonth() + 1).padStart(2, "0");
      const day = String(now.getDate()).padStart(2, "0");
      const date = `${now.getFullYear()}${month}${day}`;
      const res = await fetch(`/api/default-cwd?date=${date}`, { method: "POST", signal: controller.signal });
      const data = await res.json().catch(() => ({})) as { cwd?: string; error?: string };
      if (controller.signal.aborted) return null;
      if (!res.ok || data.error) return data.error ?? `HTTP ${res.status}`;
      if (!data.cwd) return "Workspace creation did not return a path";
      return selectWorkspaceDirectory(data.cwd, DEFAULT_WORKSPACE_TAG);
    } catch (error) {
      if (controller.signal.aborted) return null;
      return error instanceof Error ? error.message : String(error);
    } finally {
      if (selection.current === controller) selection.current = null;
    }
  }, [selectWorkspaceDirectory, cancelSelection]);

  useEffect(() => {
    const outsidePress = (event: PointerEvent) => {
      const target = event.target as Node;
      if (workspaceActionMenuRef.current?.contains(target) || workspaceActionMenu?.anchor.contains(target)) return;
      if (workspaceActionMenu || (!dropdownRef.current?.contains(target) && !newWorkspaceMenuRef.current?.contains(target))) {
        setWorkspaceMenu(null);
      }
      if (!moreWorkspacesAnchorRef.current?.contains(target)) setMoreWorkspacesOpen(false);
    };
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !workspaceMenu) return;
      if (workspaceActionMenuRef.current?.contains(document.activeElement)) {
        workspaceActionMenu?.anchor.querySelector<HTMLButtonElement>(".sidebar-project-menu-button")?.focus({ preventScroll: true });
      }
      setWorkspaceMenu(null);
    };
    document.addEventListener("pointerdown", outsidePress);
    document.addEventListener("keydown", dismissOnEscape);
    return () => {
      document.removeEventListener("pointerdown", outsidePress);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, [workspaceActionMenu, workspaceMenu]);

  // Clicking a session moves the effective cwd to that session's worktree.
  // Done on the click path (not via the selectedCwd prop sync) so it also
  // works when the prop value won't change — e.g. re-clicking the already
  // open session after manually switching worktrees. Unlike a workspace's
  // remembered-session restore, an explicit pick closes the mobile drawer.
  const handleSelectSessionFromList = useCallback((s: SessionInfo) => {
    cancelSelection();
    if (s.cwd) setSelectedCwd(s.cwd);
    const archived = archivedIds.has(s.id);
    // Reveal only this branch, including nested forks in the current list.
    if ((allWorkspacesOpen || search.phrase) && collapsedIds.size) {
      const byId = new Map(searchableSessions.map((session) => [session.id, session]));
      const next = new Set(collapsedIds);
      const visited = new Set<string>();
      let parent = sessionTreeParent(s, showForks, childLayout === "branch");
      while (parent && !visited.has(parent)) {
        visited.add(parent);
        const ancestor = byId.get(parent);
        if (!ancestor || archivedIds.has(parent) !== archived || (ancestor.projectRoot ?? ancestor.cwd) !== (s.projectRoot ?? s.cwd)) break;
        next.delete(parent);
        parent = sessionTreeParent(ancestor, showForks, childLayout === "branch");
      }
      setCollapsedIds(next);
    }
    // Keep local results for browsing unless navigation changes the list.
    // Global results must never be hidden behind a previous local query.
    if (archived !== viewingArchive || allWorkspacesOpen) {
      revealSearchResult.current = s.id;
      setSearchQuery("");
      setSearchExpanded(false);
    }
    setViewingArchive(archived);
    if (s.subagent && onChildListClick) onChildListClick(s);
    else onSelectSession(s);
    if (isMobile) onClose?.();
  }, [isMobile, onClose, onSelectSession, onChildListClick, cancelSelection, archivedIds, viewingArchive, allWorkspacesOpen, search.phrase, collapsedIds, searchableSessions, showForks, childLayout]);

  const handleNewSession = useCallback(() => {
    if (!selectedCwd) return;
    // Generate a temporary UUID client-side — no backend call needed.
    // Pi will be spawned lazily when the user sends the first message.
    const tempId = typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
    cancelSelection();
    setViewingArchive(false);
    onNewSession?.(tempId, selectedCwd, projectRootFor(selectedCwd) ?? selectedCwd);
    if (isMobile && onNewSession) onClose?.();
  }, [selectedCwd, onNewSession, projectRootFor, isMobile, onClose, cancelSelection]);

  const handleNewWorkspace = useCallback(() => {
    setMoreWorkspacesOpen(false);
    setWorkspaceArchiveConfirmation(null);
    setCopiedWorkspacePath(null);
    setWorkspaceMenu((current) => current === "new" ? null : "new");
  }, []);

  // User messages and draft edits both count as activity; selection and
  // assistant replies do not. Inactive workspaces retain their saved order.
  const workspaceProjects = useMemo(() => workspacesReady
    ? getWorkspaceProjects(allSessions, customWorkspaces, hiddenWorkspaces, recentUserMessageWorkspaces, workspaceDraftUpdates) : [],
    [workspacesReady, allSessions, customWorkspaces, hiddenWorkspaces, recentUserMessageWorkspaces, workspaceDraftUpdates]);
  const selectedProject = pendingProject ?? activeRoot;
  const { resident: residentWorkspaceProjects, overflow: overflowWorkspaceProjects } = getWorkspaceDisplayGroups(workspaceProjects, selectedProject);

  const updateMoreWorkspacesPlacement = useCallback(() => {
    const anchor = moreWorkspacesAnchorRef.current;
    if (!anchor || !moreWorkspacesMenu) return;
    const list = moreWorkspacesMenu.querySelector<HTMLElement>(".sidebar-workspace-overflow-list");
    const footer = moreWorkspacesMenu.querySelector<HTMLElement>(".sidebar-workspace-overflow-footer");
    if (!list || !footer) return;

    const { top, bottom } = anchor.getBoundingClientRect();
    const viewport = window.visualViewport;
    const viewportTop = viewport?.offsetTop ?? 0;
    const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
    const roomBelow = Math.max(0, Math.floor(viewportBottom - bottom - 8));
    const roomAbove = Math.max(0, Math.floor(top - viewportTop - 8));
    // scrollHeight includes rows hidden by the current list cap.
    const preferredHeight = Math.min(MOBILE_MORE_MENU_MAX_HEIGHT, list.scrollHeight + footer.offsetHeight + 2);
    // If neither side fits, use the roomier side and cap the scrolling list.
    const above = roomBelow < preferredHeight && roomAbove > roomBelow;
    const maxHeight = Math.min(MOBILE_MORE_MENU_MAX_HEIGHT, above ? roomAbove : roomBelow);
    const listMaxHeight = Math.max(0, maxHeight - footer.offsetHeight - 2);
    setMoreMenuPlacement((current) =>
      current.above === above && current.maxHeight === maxHeight && current.listMaxHeight === listMaxHeight
        ? current
        : { above, maxHeight, listMaxHeight },
    );
  }, [moreWorkspacesMenu]);

  useLayoutEffect(() => {
    if (isMobile && moreWorkspacesOpen) updateMoreWorkspacesPlacement();
  }, [isMobile, moreWorkspacesOpen, overflowWorkspaceProjects.length, updateMoreWorkspacesPlacement]);

  useEffect(() => {
    if (!isMobile || !moreWorkspacesOpen || !moreWorkspacesMenu) return;
    const observer = new ResizeObserver(updateMoreWorkspacesPlacement);
    observer.observe(moreWorkspacesMenu);
    if (moreWorkspacesAnchorRef.current) observer.observe(moreWorkspacesAnchorRef.current);
    const footer = moreWorkspacesMenu.querySelector(".sidebar-workspace-overflow-footer");
    if (footer) observer.observe(footer);
    const viewport = window.visualViewport;
    window.addEventListener("resize", updateMoreWorkspacesPlacement);
    window.addEventListener("scroll", updateMoreWorkspacesPlacement, { passive: true });
    viewport?.addEventListener("resize", updateMoreWorkspacesPlacement);
    viewport?.addEventListener("scroll", updateMoreWorkspacesPlacement);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updateMoreWorkspacesPlacement);
      window.removeEventListener("scroll", updateMoreWorkspacesPlacement);
      viewport?.removeEventListener("resize", updateMoreWorkspacesPlacement);
      viewport?.removeEventListener("scroll", updateMoreWorkspacesPlacement);
    };
  }, [isMobile, moreWorkspacesOpen, moreWorkspacesMenu, updateMoreWorkspacesPlacement]);

  useEffect(() => {
    if (overflowWorkspaceProjects.length === 0) setMoreWorkspacesOpen(false);
  }, [overflowWorkspaceProjects.length]);

  const actionRowVisible = workspaceActionMenu && (workspaceActionMenu.inOverflow
    ? moreWorkspacesOpen && overflowWorkspaceProjects.includes(workspaceActionMenu.project)
    : residentWorkspaceProjects.includes(workspaceActionMenu.project));

  useLayoutEffect(() => {
    if (workspaceActionMenu && !actionRowVisible) setWorkspaceMenu(null);
  }, [actionRowVisible, workspaceActionMenu]);

  const bindWorkspaceActionMenu = useCallback((menu: HTMLDivElement | null) => {
    workspaceActionMenuRef.current = menu;
    if (actionRowVisible && workspaceActionMenu?.focusOnOpen) {
      menu?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
    }
  }, [actionRowVisible, workspaceActionMenu]);

  // Archiving on any device also moves this browser off the archived workspace.
  useEffect(() => {
    if (!selection.current && workspacesReady && activeRoot && hiddenWorkspaces.has(activeRoot)) {
      const next = workspaceProjects[0];
      if (next) void handleProjectSelect(next);
      else setSelectedCwd(null);
    }
  }, [workspacesReady, activeRoot, hiddenWorkspaces, workspaceProjects, handleProjectSelect]);

  const sessionsByProject = useMemo(() => {
    const groups = new Map<string, SessionInfo[]>();
    for (const session of allSessions) {
      if (archivedIds.has(session.id)) continue;
      const root = session.projectRoot ?? session.cwd;
      const group = groups.get(root);
      if (group) group.push(session);
      else groups.set(root, [session]);
    }
    return groups;
  }, [allSessions, archivedIds]);
  const workspaceActivityByProject = useMemo(() => {
    const activity = new Map<string, WorkspaceActivity>();
    for (const [root, group] of sessionsByProject) {
      activity.set(root, getWorkspaceActivity(root, group, runningSessionIds, unreadSessionIds, errorSessionIds, waitingSessionIds));
    }
    return activity;
  }, [sessionsByProject, runningSessionIds, unreadSessionIds, errorSessionIds, waitingSessionIds]);

  const handleWorkspaceArchive = useCallback((project: string) => {
    if (workspaceArchiveConfirmation !== project) {
      setCopiedWorkspacePath(null);
      setWorkspaceArchiveConfirmation(project);
      return;
    }
    setWorkspaceMenu(null);
    setWorkspaceArchiveConfirmation(null);
    void updateWorkspace({ path: project, removed: true }).catch(() => {});
  }, [updateWorkspace, workspaceArchiveConfirmation]);

  const handleCopyWorkspacePath = useCallback((project: string) => {
    setWorkspaceArchiveConfirmation(null);
    setCopiedWorkspacePath(null);
    void copyText(project).then(() => {
      setCopiedWorkspacePath(project);
      if (workspaceCopyTimerRef.current !== null) clearTimeout(workspaceCopyTimerRef.current);
      workspaceCopyTimerRef.current = setTimeout(() => {
        setCopiedWorkspacePath(null);
        workspaceCopyTimerRef.current = null;
      }, 1200);
    }).catch(() => {
      // Clipboard access can be unavailable in an insecure browsing context.
    });
  }, []);

  const openWorkspaceActions = (project: string, anchor: HTMLDivElement, inOverflow: boolean, source: "context" | "button" | "keyboard") => {
    const picker = dropdownRef.current?.getBoundingClientRect();
    if (!picker) return;
    cancelMoreWorkspacesClose();
    if (!inOverflow) setMoreWorkspacesOpen(false);
    if (source !== "context" && workspaceActionMenu?.project === project) {
      setWorkspaceMenu(null);
      return;
    }

    const row = anchor.getBoundingClientRect();
    const viewport = window.visualViewport;
    const viewportLeft = viewport?.offsetLeft ?? 0;
    const viewportTop = viewport?.offsetTop ?? 0;
    const viewportWidth = viewport?.width ?? document.documentElement.clientWidth;
    const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
    const width = Math.min(320, viewportWidth - 16);
    const below = viewportBottom - row.bottom - 12;
    const above = row.top - viewportTop - 12;
    const openAbove = below < 160 && above > below;

    const snapshot = {
      project, above: openAbove,
      maxHeight: Math.max(0, openAbove ? above : below),
      position: {
        left: Math.min(Math.max(row.left, viewportLeft + 8), viewportLeft + viewportWidth - width - 8) - picker.left,
        ...(openAbove ? { bottom: picker.bottom - row.top + 4 } : { top: row.bottom - picker.top + 4 }),
        width,
      },
    };
    setWorkspaceActionMenuSnapshot((previous) => ({ ...snapshot, openingId: (previous?.openingId ?? 0) + 1 }));
    setWorkspaceMenu({ project, anchor, inOverflow, focusOnOpen: source === "keyboard" });
  };

  const renderWorkspaceRow = (project: string, inOverflow = false) => {
    const isSelected = project === selectedProject;
    const actionsOpen = workspaceActionMenu?.project === project && workspaceActionMenu.inOverflow === inOverflow;
    const activity = workspaceActivityByProject.get(project);
    return (
      <div
        key={project}
        className={isSelected ? "sidebar-project-row is-active" : "sidebar-project-row"}
        onContextMenu={(event) => {
          event.preventDefault();
          openWorkspaceActions(project, event.currentTarget, inOverflow, "context");
        }}
      >
        <button
          type="button"
          className="sidebar-project-select"
          onClick={() => { setWorkspaceMenu(null); void handleProjectSelect(project); }}
          title={displayCwd(project, homeDir)}
        >
          {activity?.isRunning
            ? <RunningSessionIndicator />
            : <><WorkspaceActivityIndicator activity={activity} /><Folder size={17} strokeWidth={1.8} aria-hidden="true" /></>}
          <WorkspaceTag tag={workspaceTags.get(project)} />
          <PathLabel text={projectLabel(project)} style={{ flex: 1 }} />
          {workspaceDraftUpdates.has(project) && <DraftIndicator />}
        </button>
        <button
          type="button"
          className="sidebar-project-menu-button"
          onClick={(event) => {
            const row = event.currentTarget.parentElement;
            if (row instanceof HTMLDivElement) openWorkspaceActions(project, row, inOverflow, event.detail === 0 ? "keyboard" : "button");
          }}
          title={t("app.workspaceActions")}
          aria-label={t("app.workspaceActions")}
          aria-haspopup="menu"
          aria-expanded={actionsOpen}
        >
          <MoreHorizontal size={16} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </div>
    );
  };

  const seeAllWorkspaces = (
    <div className="sidebar-project-row">
      <button type="button" className="sidebar-project-select" disabled={!workspacesReady}
        onClick={() => {
          setWorkspaceMenu(null);
          setMoreWorkspacesOpen(false);
          setAllWorkspacesOpen(true);
          void refreshWorkspaces();
          void loadSessions();
        }}>
        <List size={17} strokeWidth={1.8} aria-hidden="true" />
        <span>{t("workspaces.seeAll")}</span>
      </button>
    </div>
  );

  const filteredSessions = useMemo(() => {
    const scoped = selectedProject
      ? searchableSessions.filter((s) => (s.projectRoot ?? s.cwd) === selectedProject)
      : searchableSessions;
    if (search.phrase) return rankSessionMatches(scoped, search.phrase, search.contentIds);
    return scoped.filter((s) => archivedIds.has(s.id) === viewingArchive);
  }, [viewingArchive, archivedIds, searchableSessions, selectedProject, search.phrase, search.contentIds]);

  // Search is flat and already ranked; the normal tree sorts by activity.
  const sessionTree = useMemo(() => search.phrase
    ? filteredSessions.map((session) => ({ session, children: [] }))
    : buildSessionTree(filteredSessions, showForks, childLayout === "branch"),
    [filteredSessions, search.phrase, showForks, childLayout]);

  useLayoutEffect(() => {
    const id = revealSearchResult.current;
    if (!id || allWorkspacesOpen || search.phrase) return;
    revealSearchResult.current = null;
    const button = sessionListRef.current?.querySelector<HTMLButtonElement>(
      `[data-session-id="${CSS.escape(id)}"] .sidebar-session-main`
    );
    if (!isMobile) button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: "nearest" });
  }, [allWorkspacesOpen, viewingArchive, search.phrase, isMobile]);

  return (
    <>
    <div className="sidebar-content" style={{ display: "flex", flex: "1 1 0", flexDirection: "column", minHeight: 0, overflow: "hidden" }}>
      {/* Header */}
      <div
        className="sidebar-header"
        style={{
          padding: "12px 10px 10px",
          borderBottom: "1px solid var(--border)",
          flexShrink: 0,
        }}
      >
        <div className="sidebar-brand-row">
          <div className="sidebar-brand-identity">
            <img className="sidebar-brand-icon" src="/pi-agent-mark.svg" width={32} height={32} alt="" />
            <PiAgentTitle />
          </div>
          <div className="sidebar-brand-actions">
            {onClose && (
              <button type="button" className="sidebar-close-button" onClick={onClose} title={t("app.closeNavigation")} aria-label={t("app.closeNavigation")}>
                <PanelLeftClose size={17} strokeWidth={1.8} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <nav className="sidebar-primary-navigation" aria-label={t("app.settings")}>
          <SidebarNavigationAction label="Skills" disabled={!selectedCwd || pendingProject !== null || !onOpenSkills} onClick={() => onOpenSkills?.()}>
            <ScrollText size={19} strokeWidth={1.8} aria-hidden="true" />
          </SidebarNavigationAction>
          <SidebarNavigationAction label={t("tools.title")} disabled={!selectedCwd || pendingProject !== null || !onOpenMcp} onClick={() => onOpenMcp?.()}>
            <Network size={19} strokeWidth={1.8} aria-hidden="true" />
          </SidebarNavigationAction>
          <SidebarNavigationAction label="Packs" disabled={!selectedCwd || pendingProject !== null || !onOpenPacks} onClick={() => onOpenPacks?.()}>
            <Box size={19} strokeWidth={1.8} aria-hidden="true" />
          </SidebarNavigationAction>
          <SidebarNavigationAction label="Plugins" disabled={!selectedCwd || pendingProject !== null || !onOpenPlugins} onClick={() => onOpenPlugins?.()}>
            <PlugZap size={19} strokeWidth={1.8} aria-hidden="true" />
          </SidebarNavigationAction>
          <SidebarNavigationAction label={t("app.settings")} disabled={!onOpenSettings} onClick={() => onOpenSettings?.()}>
            <Settings size={19} strokeWidth={1.8} aria-hidden="true" />
          </SidebarNavigationAction>
        </nav>

        <div className="sidebar-section-label sidebar-workspace-heading">
          <span className="sidebar-workspace-title">
            {t("app.workspaces")}
            <span className="sidebar-workspace-count">{workspaceProjects.length}</span>
          </span>
          <div ref={newWorkspaceMenuRef} style={{ position: "relative" }}>
            <button
              type="button"
              className="sidebar-workspace-add"
              onClick={handleNewWorkspace}
              title={t("app.newWorkspace")}
              aria-label={t("app.newWorkspace")}
              aria-haspopup="menu"
              aria-expanded={workspaceMenu === "new"}
            >
              <FolderPlus size={14} strokeWidth={1.8} aria-hidden="true" />
            </button>
            <AnimatedDropdown
              open={workspaceMenu === "new"}
              style={{
                position: "absolute",
                top: "calc(100% + 4px)",
                right: 0,
                zIndex: 110,
                minWidth: 182,
                border: "1px solid var(--border)",
                borderRadius: 7,
                boxShadow: "0 6px 20px rgba(0,0,0,0.10)",
                overflow: "hidden",
              }}
            >
              <div role="menu">
                <button
                  type="button"
                  className="sidebar-workspace-menu-item"
                  role="menuitem"
                  onClick={(e) => { e.stopPropagation(); setWorkspaceMenu(null); setDirectoryPickerOpen(true); }}
                >
                  <Folder size={14} strokeWidth={1.8} aria-hidden="true" />
                  <span>{t("app.chooseFolder")}</span>
                </button>
                <button
                  type="button"
                  className="sidebar-workspace-menu-item"
                  role="menuitem"
                  onClick={(e) => { e.stopPropagation(); setWorkspaceMenu(null); void handleDefaultCwd(); }}
                >
                  <Folder size={14} strokeWidth={1.8} aria-hidden="true" />
                  <span>{t("app.useDefaultDir")}</span>
                </button>
              </div>
            </AnimatedDropdown>
          </div>
        </div>
        <div ref={dropdownRef} className="sidebar-project-picker" style={{ position: "relative" }}>
          <div className="sidebar-project-list">
            {residentWorkspaceProjects.map((project) => renderWorkspaceRow(project))}
            {overflowWorkspaceProjects.length > 0 && (
              <div
                ref={moreWorkspacesAnchorRef}
                style={{ position: "relative" }}
                onMouseEnter={() => {
                  // Touch browsers can synthesize mouseenter before a tap's click.
                  if (isMobile) return;
                  cancelMoreWorkspacesClose();
                  setMoreWorkspacesOpen(true);
                }}
                onMouseLeave={closeMoreWorkspacesSoon}
              >
                <div className="sidebar-project-row sidebar-more-workspaces">
                  <button
                    type="button"
                    className="sidebar-project-select"
                    onClick={() => {
                      cancelMoreWorkspacesClose();
                      setMoreWorkspacesOpen((open) => isMobile ? !open : true);
                    }}
                    title={t("app.moreWorkspaces")}
                    aria-label={t("app.moreWorkspaces")}
                    aria-haspopup="menu"
                    aria-expanded={moreWorkspacesOpen}
                  >
                    <MoreHorizontal size={17} strokeWidth={1.8} aria-hidden="true" />
                    <span>{t("app.moreWorkspaces")}</span>
                  </button>
                </div>
                <AnimatedDropdown
                  open={moreWorkspacesOpen}
                  slide={isMobile ? "down" : "right"}
                  reverseVertical={isMobile && moreMenuPlacement.above}
                  style={{
                    position: "absolute",
                    zIndex: 110,
                    border: "1px solid var(--border)",
                    borderRadius: 7,
                    boxShadow: "0 6px 20px rgba(0,0,0,0.10)",
                    overflow: "hidden",
                    ...(isMobile
                      ? ({
                          ...(moreMenuPlacement.above ? { bottom: "100%" } : { top: "100%" }),
                          left: 0,
                          right: 0,
                          maxHeight: moreMenuPlacement.maxHeight,
                          "--more-workspaces-list-max-height": `${moreMenuPlacement.listMaxHeight}px`,
                        } as CSSProperties & { "--more-workspaces-list-max-height": string })
                      : {
                          top: 0,
                          left: "100%",
                          marginLeft: 6,
                          width: "min(260px, calc(100vw - 292px))",
                          maxHeight: 320,
                        }),
                  }}
                >
                  <div role="menu" ref={isMobile ? setMoreWorkspacesMenu : undefined} className="sidebar-workspace-overflow-menu" style={{ maxHeight: isMobile ? 278 : 318 }}>
                    <div className="sidebar-workspace-overflow-list" onScroll={() => {
                      if (workspaceActionMenu?.inOverflow) setWorkspaceMenu(null);
                    }}>
                      {overflowWorkspaceProjects.map((project) => renderWorkspaceRow(project, true))}
                    </div>
                    <div className="sidebar-workspace-overflow-footer">
                      <div className="sidebar-workspace-menu-divider" role="separator" />
                      {seeAllWorkspaces}
                    </div>
                  </div>
                </AnimatedDropdown>
              </div>
            )}
            {residentWorkspaceProjects.length === 0 && (
              <div className="sidebar-project-row">
                <button
                  type="button"
                  className="sidebar-project-select"
                  onClick={() => setWorkspaceMenu("new")}
                  title={t("app.selectWorkspace")}
                >
                  <Folder size={17} strokeWidth={1.8} aria-hidden="true" />
                  <span>{!workspacesReady || loading ? t("general.loading") : t("app.selectWorkspace")}</span>
                </button>
              </div>
            )}
            {overflowWorkspaceProjects.length === 0 && seeAllWorkspaces}
          </div>
          <AnimatedDropdown key={workspaceActionMenuSnapshot?.openingId} open={Boolean(workspaceActionMenu)} reverseVertical={workspaceActionMenuSnapshot?.above} style={{
            ...workspaceActionMenuSnapshot?.position,
            position: "absolute",
            zIndex: 115,
            border: "1px solid var(--border)",
            borderRadius: 7,
            boxShadow: "0 6px 20px rgba(0,0,0,0.10)",
            overflow: "hidden",
          }}>
            {workspaceActionMenuSnapshot && (() => {
              const { project, maxHeight } = workspaceActionMenuSnapshot;
              return (
                <div ref={bindWorkspaceActionMenu} role="menu" inert={!workspaceActionMenu} style={{ maxHeight, overflowY: "auto" }}>
                  <div className="sidebar-workspace-menu-path" title={project}>
                    <Folder size={14} strokeWidth={1.8} aria-hidden="true" />
                    <span>{project}</span>
                  </div>
                  <button type="button" className="sidebar-workspace-menu-item" role="menuitem"
                    onClick={() => handleCopyWorkspacePath(project)}>
                    <Copy size={14} strokeWidth={1.8} aria-hidden="true" />
                    <span>{copiedWorkspacePath === project ? t("fileTree.pathCopied") : t("fileTree.copyFullPath")}</span>
                  </button>
                  <button type="button" className="sidebar-workspace-menu-item" role="menuitem"
                    onClick={() => { setWorkspaceMenu(null); setTagWorkspace(project); }}>
                    <Tag size={14} strokeWidth={1.8} aria-hidden="true" />
                    <span>{t("workspaces.setTag")}</span>
                  </button>
                  <div className="sidebar-workspace-menu-divider" role="separator" />
                  <button type="button" className="sidebar-workspace-menu-item" role="menuitem"
                    onClick={() => handleWorkspaceArchive(project)}
                    aria-label={workspaceArchiveConfirmation === project ? t("app.confirmWorkspaceArchive") : t("workspaces.archive")}>
                    <Archive size={14} strokeWidth={1.8} aria-hidden="true" />
                    <span>{workspaceArchiveConfirmation === project ? t("app.confirmWorkspaceArchive") : t("workspaces.archive")}</span>
                  </button>
                </div>
              );
            })()}
          </AnimatedDropdown>
          {workspaceError && <div role="alert" className="workspace-error">{workspaceError}</div>}
        </div>

      </div>
      {/* Recent conversations */}
      <div className="sidebar-session-section" style={{ flex: explorerOpen && (selectedCwdProp || selectedCwd) ? "1 1 0" : "1 1 auto", minHeight: 80, background: isMobile ? "var(--overlay-bg)" : undefined }}>
        <div className="sidebar-session-heading">
          <button
            type="button"
            className={`sidebar-session-view-toggle${viewingArchive ? " is-archive" : ""}`}
            ref={viewToggleRef}
            onClick={toggleArchiveView}
            inert={searchExpanded}
            title={t(viewingArchive ? "app.showRecentSessions" : "app.showArchivedSessions")}
            aria-label={viewingArchive
              ? `${t("app.archivedSessions")} · ${t("app.showRecentSessions")}`
              : `${t("app.recentSessions")} · ${t("app.showArchivedSessions")}`}
          >
            <span className="sidebar-session-view-label">
              {t(viewingArchive ? "app.archivedSessions" : "app.recentSessions")}
            </span>
            <ArrowLeftRight size={11} strokeWidth={2} aria-hidden="true" className="sidebar-session-view-switch" />
          </button>
          <div className="sidebar-session-actions">
            <button type="button" className="sidebar-new-session" inert={searchExpanded} disabled={!selectedCwd || pendingProject !== null} onClick={handleNewSession} title={t("nav.newSession")}>
              <Plus size={16} strokeWidth={1.8} aria-hidden="true" />
              <span>{t("nav.newSession")}</span>
            </button>
            <SessionSearchControl query={searchQuery} onChange={setSearchQuery} enabled={search.enabled}
              expanded={searchExpanded} onExpandedChange={setSearchExpanded} />
            <button
              type="button"
              inert={searchExpanded}
              onClick={() => loadSessions(false, true)}
              title={t("app.refreshSessions")}
              aria-label={t("app.refreshSessions")}
            >
              {sessionRefreshDone ? <Check size={16} strokeWidth={2.5} color="#4ade80" aria-hidden="true" /> : <RefreshCw size={16} strokeWidth={1.8} aria-hidden="true" />}
            </button>
          </div>
        </div>
        <div className="session-search-spacer" aria-hidden="true" />
        <div ref={sessionListRef} className="sidebar-session-list" key={viewingArchive ? "archived" : "recent"}
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
            if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            const target = event.target;
            if (!(target instanceof HTMLButtonElement) || !target.matches(".sidebar-session-main")) return;
            const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(".sidebar-session-main"));
            event.preventDefault();
            buttons[buttons.indexOf(target) + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
          }}>
          {archiveError && <div className="workspace-error" role="alert">
            {t(archiveError === "read" ? "app.sessionArchiveReadFailed" : "app.sessionArchiveSaveFailed")}
          </div>}
          {unreadStateCorrupt && <UnreadStateRecoveryNotice rebuilding={rebuildingUnread} error={unreadRebuildError} onRebuild={rebuildUnread} />}
          {(search.pending || search.indexing) && <div className="session-search-status" role="status">{t(search.indexing ? "sessionSearch.indexing" : "general.searching")}</div>}
          {search.error && <div className="workspace-error" role="alert">{search.error}</div>}
          {loading && (
            <div style={{ padding: "16px 14px", color: "var(--text-muted)", fontSize: 12 }}>
              {t("general.loading")}
            </div>
          )}
          {error && (
            <div style={{ padding: "12px 14px", color: "#f87171", fontSize: 12 }}>
              {error}
            </div>
          )}
          {!loading && !error && filteredSessions.length === 0 && (
            <div style={{ padding: "16px 14px", color: "var(--text-muted)", fontSize: 12 }}>
              {t(viewingArchive && !search.phrase ? "app.noArchivedSessions" : "app.noSessions")}
            </div>
          )}
          {sessionTree.map((node) => (
            <SessionTreeItem
              key={node.session.id}
              node={node}
              collapse={{ ids: collapsedIds, toggle: toggleCollapsed }}
              archive={{ ids: archivedIds, searching: Boolean(search.phrase), onChange: changeArchive }}
              selectedSessionId={selectedSessionId}
              runningSessionIds={runningSessionIds}
              errorSessionIds={errorSessionIds}
              waitingSessionIds={waitingSessionIds}
              unreadSessionIds={unreadSessionIds}
              draftSessionIds={draftSessionIds}
              onSelectSession={handleSelectSessionFromList}
              onRenamed={(id, name) => {
                onSessionRenamed?.(id, name);
                void loadSessions();
              }}
              onSessionDeleted={(id) => {
                onSessionDeleted?.(id);
                loadSessions();
              }}
              depth={0}
            />
          ))}
        </div>
      </div>

      {/* File Explorer section */}
      {showExplorer && (selectedCwdProp || selectedCwd) && (
        <div
          className="sidebar-file-explorer"
          style={{
            borderTop: "1px solid var(--border)",
            display: "flex",
            flexDirection: "column",
            flex: explorerOpen ? "1 1 0" : "0 0 auto",
            minHeight: 0,
            overflow: "hidden",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", flexShrink: 0 }}>
            <button
              onClick={() => setExplorerOpen((v) => !v)}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                flex: 1,
                padding: "6px 10px",
                background: "none",
                border: "none",
                color: "var(--text-muted)",
                cursor: "pointer",
                fontSize: 11,
                fontWeight: 600,
                letterSpacing: "0.05em",
                textTransform: "uppercase",
                textAlign: "left",
              }}
            >
              <ChevronRight size={9} strokeWidth={1.8} aria-hidden="true" style={{ transform: explorerOpen ? "rotate(90deg)" : "none", transition: "transform 0.15s", flexShrink: 0 }} />
              Explorer
            </button>
            <button
              onClick={() => {
                setExplorerKey((k) => k + 1);
                setExplorerRefreshDone(true);
                if (explorerRefreshTimerRef.current) clearTimeout(explorerRefreshTimerRef.current);
                explorerRefreshTimerRef.current = setTimeout(() => setExplorerRefreshDone(false), 2000);
              }}
              title={t("app.refreshExplorer")}
              style={{
                display: "flex", alignItems: "center", justifyContent: "center",
                width: 26, height: 26, padding: 0, marginRight: 6,
                background: explorerRefreshDone ? "rgba(74,222,128,0.18)" : "none",
                border: "none",
                color: explorerRefreshDone ? "#4ade80" : "var(--text-dim)",
                cursor: "pointer",
                borderRadius: 5,
                flexShrink: 0,
                transition: "color 0.3s, background 0.3s",
              }}
              onMouseEnter={(e) => { if (explorerRefreshDone) return; e.currentTarget.style.color = "var(--text-muted)"; e.currentTarget.style.background = "var(--bg-hover)"; }}
              onMouseLeave={(e) => { if (explorerRefreshDone) return; e.currentTarget.style.color = "var(--text-dim)"; e.currentTarget.style.background = "none"; }}
            >
              {explorerRefreshDone ? (
                <Check size={13} strokeWidth={2.5} aria-hidden="true" style={{ color: "#4ade80" }} />
              ) : (
                <RefreshCw size={13} strokeWidth={2} aria-hidden="true" />
              )}
            </button>
          </div>
          {explorerOpen && (
            <div style={{ flex: 1, overflowY: "auto", overflowX: "hidden" }}>
              <WorkspaceFileTree
                cwd={selectedCwd ?? selectedCwdProp!}
                onOpenFile={onOpenFile ?? (() => {})}
                refreshKey={explorerKey}
                onAtMention={onAtMention}
                showToolbar={false}
                allowMutations={false}
              />
            </div>
          )}
        </div>
      )}
    </div>
    <DirectoryPickerModal open={directoryPickerOpen} onClose={() => setDirectoryPickerOpen(false)} onSelect={selectWorkspaceDirectory} />
    {allWorkspacesOpen && <AllWorkspacesModal entries={workspaceEntries} sessions={searchableSessions} archivedIds={archivedIds}
      draftSessionIds={draftSessionIds} workspaceDraftUpdates={workspaceDraftUpdates}
      onClose={() => setAllWorkspacesOpen(false)} onSelect={handleProjectSelect} onSelectSession={handleSelectSessionFromList}
      onTag={setTagWorkspace} onUpdate={updateWorkspace} />}
    {tagWorkspace && <WorkspaceTagDialog key={tagWorkspace} path={tagWorkspace} tag={workspaceTags.get(tagWorkspace) ?? ""}
      onClose={() => setTagWorkspace(null)} onSave={updateWorkspace} />}
    </>
  );
}

function SessionTreeItem({
  node,
  collapse,
  archive,
  selectedSessionId,
  runningSessionIds,
  errorSessionIds,
  waitingSessionIds,
  unreadSessionIds,
  draftSessionIds,
  onSelectSession,
  onRenamed,
  onSessionDeleted,
  depth,
  isLastChild = false,
}: {
  node: SessionTreeNode;
  collapse: { ids: ReadonlySet<string>; toggle: (id: string) => void };
  archive: SessionArchiveActions;
  selectedSessionId: string | null;
  runningSessionIds: Set<string>;
  errorSessionIds: Set<string>;
  waitingSessionIds: Set<string>;
  unreadSessionIds: Set<string>;
  draftSessionIds: ReadonlySet<string>;
  onSelectSession: (s: SessionInfo) => void;
  onRenamed?: (sessionId: string, name: string | undefined) => void;
  onSessionDeleted?: (id: string) => void;
  depth: number;
  isLastChild?: boolean;
}) {
  const collapsed = collapse.ids.has(node.session.id);
  const hasChildren = node.children.length > 0;

  return (
    <div>
      <div style={{ position: "relative" }}>
        {/* Indent line for child sessions */}
        {depth > 0 && (
          <div style={{
            position: "absolute",
            left: depth * 12 + 6,
            top: 0, bottom: isLastChild ? "50%" : 0,
            width: 1,
            background: "var(--border)",
            pointerEvents: "none",
          }} />
        )}
        <SessionItem
          session={node.session}
          archive={archive}
          isSelected={node.session.id === selectedSessionId}
          isRunning={runningSessionIds.has(node.session.id)}
          isWaiting={waitingSessionIds.has(node.session.id)}
          isError={errorSessionIds.has(node.session.id)}
          isUnread={!node.session.subagent && unreadSessionIds.has(node.session.id)}
          hasDraft={draftSessionIds.has(node.session.id)}
          onClick={() => onSelectSession(node.session)}
          onRenamed={onRenamed}
          onDeleted={(id) => onSessionDeleted?.(id)}
          depth={depth}
          hasChildren={hasChildren}
          collapsed={collapsed}
          onToggleCollapse={() => collapse.toggle(node.session.id)}
        />
      </div>
      {hasChildren && !collapsed && (
        <div>
          {node.children.map((child, index) => (
            <SessionTreeItem
              key={child.session.id}
              isLastChild={index === node.children.length - 1}
              node={child}
              collapse={collapse}
              archive={archive}
              selectedSessionId={selectedSessionId}
              runningSessionIds={runningSessionIds}
              errorSessionIds={errorSessionIds}
              waitingSessionIds={waitingSessionIds}
              unreadSessionIds={unreadSessionIds}
              draftSessionIds={draftSessionIds}
              onSelectSession={onSelectSession}
              onRenamed={onRenamed}
              onSessionDeleted={onSessionDeleted}
              depth={depth + 1}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function WorkspaceActivityIndicator({ activity }: { activity?: WorkspaceActivity }) {
  if (!activity || (!activity.isWaiting && !activity.isError && !activity.isRunning && !activity.hasUnread)) return null;

  return (
    <span
      style={{
        width: 14,
        height: 14,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flex: "0 0 14px",
      }}
    >
      {activity.isWaiting ? <WaitingSessionIndicator /> : activity.isError
        ? <ErrorSessionIndicator />
        : activity.isRunning ? <RunningSessionIndicator /> : <UnreadSessionIndicator />}
    </span>
  );
}

function WaitingSessionIndicator() {
  return <span title="Waiting for user interaction" aria-label="Waiting for user interaction" style={{ width: 14, height: 14, display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: "50%", background: "#eab308", boxShadow: "0 0 0 2px rgba(234, 179, 8, 0.18)" }} /></span>;
}

function ErrorSessionIndicator() {
  return (
    <span
      title="Execution failed"
      aria-label="Execution failed"
      style={{
        width: 14,
        height: 14,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        color: "#ef4444",
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 8,
          height: 8,
          borderRadius: "50%",
          background: "currentColor",
          boxShadow: "0 0 0 2px rgba(239, 68, 68, 0.18)",
        }}
      />
    </span>
  );
}

function RunningSessionIndicator() {
  return (
    <span
      title="Agent running…"
      aria-label="Agent running"
      className="sidebar-running-indicator"
      style={{
        width: 14,
        height: 14,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        color: "var(--accent)",
      }}
    >
      <LoaderCircle size={14} strokeWidth={2.8} aria-hidden="true" style={{ display: "block", animation: "spin 0.9s linear infinite" }} />
    </span>
  );
}

function UnreadSessionIndicator() {
  return (
    <span
      title="New activity"
      aria-label="New session activity"
      style={{
        width: 14,
        height: 14,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        color: "#0891b2",
      }}
    >
      <span aria-hidden="true" style={{ position: "relative", display: "block", width: 14, height: 14 }}>
        <span style={{ position: "absolute", inset: 4, borderRadius: "50%", background: "currentColor" }} />
        <span style={{ position: "absolute", inset: 2, border: "1.4px solid currentColor", borderRadius: "50%", opacity: 0.32, animation: "pulse 1.6s ease-in-out infinite" }} />
      </span>
    </span>
  );
}

function SessionItem({
  session,
  archive,
  isSelected,
  isRunning,
  isWaiting,
  isError,
  isUnread,
  hasDraft,
  onClick,
  onRenamed,
  onDeleted,
  depth = 0,
  hasChildren = false,
  collapsed = false,
  onToggleCollapse,
}: {
  session: SessionInfo;
  archive: SessionArchiveActions;
  isSelected: boolean;
  isRunning?: boolean;
  isWaiting?: boolean;
  isError?: boolean;
  isUnread?: boolean;
  hasDraft?: boolean;
  onClick: () => void;
  onRenamed?: (sessionId: string, name: string | undefined) => void;
  onDeleted?: (id: string) => void;
  depth?: number;
  hasChildren?: boolean;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}) {
  const { t } = useI18n();
  const [hovered, setHovered] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const mainRef = useRef<HTMLButtonElement>(null);
  const restoreMainFocus = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const title = sessionTitle(session);
  const archived = archive.ids.has(session.id);
  const status = isWaiting ? t("session.waiting") : isRunning ? t("session.running")
    : isError ? t("session.failed") : isUnread ? t("session.unread") : "";
  const tooltip = [title, archive.searching && archived && t("session.archived"), status].filter(Boolean).join(" · ");
  const archiveLabel = t(archived ? "app.restoreSession" : "app.archiveSession");
  const collapseLabel = t(collapsed ? "session.expandForks" : "session.collapseForks");

  useLayoutEffect(() => {
    if (!actionsOpen) return;
    rowRef.current?.scrollIntoView({ block: "nearest" });
    const dismiss = (event: MouseEvent) => {
      if (!rowRef.current?.contains(event.target as Node)) setActionsOpen(false);
    };
    document.addEventListener("click", dismiss, true);
    return () => document.removeEventListener("click", dismiss, true);
  }, [actionsOpen]);

  useLayoutEffect(() => {
    if (restoreMainFocus.current && !renaming && !confirmDelete) {
      restoreMainFocus.current = false;
      mainRef.current?.focus();
    }
  }, [renaming, confirmDelete]);

  const startRename = useCallback(() => {
    setActionsOpen(false);
    setRenameValue(session.name ?? "");
    setRenaming(true);
    setTimeout(() => inputRef.current?.select(), 0);
  }, [session.name]);

  const commitRename = useCallback(async () => {
    const name = renameValue.trim();
    setRenaming(false);
    if (name === (session.name ?? "")) return;
    try {
      const response = await fetch(`/api/sessions/${encodeURIComponent(session.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!response.ok) throw new Error("Failed to rename session");
      onRenamed?.(session.id, name || undefined);
    } catch {
      // ignore
    }
  }, [renameValue, session.id, session.name, onRenamed]);

  const handleArchiveClick = async () => {
    if (archiving || deleting) return;
    setArchiving(true);
    try {
      await archive.onChange(session.id, !archived);
    } finally {
      setArchiving(false);
      setActionsOpen(false);
    }
  };

  const handleDeleteClick = useCallback(() => {
    setActionsOpen(false);
    setConfirmDelete(true);
  }, []);

  const handleDeleteConfirm = useCallback(async () => {
    setConfirmDelete(false);
    setDeleting(true);
    try {
      const response = await fetch(`/api/sessions/${encodeURIComponent(session.id)}`, { method: "DELETE" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      onDeleted?.(session.id);
    } catch {
      setDeleting(false);
    }
  }, [session.id, onDeleted]);

  const handleDeleteCancel = useCallback(() => {
    restoreMainFocus.current = true;
    setConfirmDelete(false);
  }, []);

  const ITEM_HEIGHT = 54;

  return (
    <div
      ref={rowRef}
      className={`sidebar-session-item${isSelected ? " is-selected" : ""}${actionsOpen ? " is-actions-open" : ""}`}
      data-session-id={session.id}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || (!actionsOpen && !confirmDelete)) return;
        event.stopPropagation();
        if (confirmDelete) handleDeleteCancel();
        else {
          setActionsOpen(false);
          moreRef.current?.focus();
        }
      }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => { setHovered(false); }}
      style={{
        height: ITEM_HEIGHT,
        display: "flex",
        alignItems: "center",
        paddingLeft: depth > 0 ? depth * 12 + 14 : 14,
        paddingRight: 8,
        background: confirmDelete
          ? "rgba(239,68,68,0.06)"
          : isSelected ? "var(--bg-selected)" : hovered ? "var(--bg-hover)" : "transparent",
        borderLeft: confirmDelete
          ? "2px solid #ef4444"
          : isSelected ? "2px solid var(--accent)" : "2px solid transparent",
        transition: "background 0.1s",
        opacity: deleting ? 0.5 : 1,
        gap: 6,
        overflow: "hidden",
      }}
    >
      {confirmDelete ? (
        /* ── Delete confirmation: same height, two flat buttons ── */
        <>
          <div style={{ flex: 1, minWidth: 0, fontSize: 12, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {t("session.deleteConfirm", { title })}
          </div>
          <div style={{ display: "flex", gap: 5, flexShrink: 0 }}>
            <button
              aria-label={`${t("general.delete")} · ${title}`}
              onClick={handleDeleteConfirm}
              style={{
                display: "flex", alignItems: "center", justifyContent: "center", gap: 4,
                height: 30, padding: "0 11px",
                background: "#ef4444", border: "none",
                borderRadius: 6, color: "#fff",
                cursor: "pointer", fontSize: 12, fontWeight: 600,
                whiteSpace: "nowrap",
              }}
            >
              <Trash2 size={12} strokeWidth={2} aria-hidden="true" />
              {t("general.delete")}
            </button>
            <button
              autoFocus
              aria-label={`${t("general.cancel")} · ${title}`}
              onClick={handleDeleteCancel}
              style={{
                display: "flex", alignItems: "center", justifyContent: "center",
                height: 30, padding: "0 11px",
                background: "var(--bg)", border: "1px solid var(--border)",
                borderRadius: 6, color: "var(--text-muted)",
                cursor: "pointer", fontSize: 12, fontWeight: 500,
                whiteSpace: "nowrap",
              }}
            >
              {t("general.cancel")}
            </button>
          </div>
        </>
      ) : renaming ? (
        /* ── Rename: input fills the same row ── */
        <input
          ref={inputRef}
          value={renameValue}
          aria-label={`${t("general.rename")} · ${title}`}
          onChange={(e) => setRenameValue(e.target.value)}
          onBlur={commitRename}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
            e.stopPropagation();
            restoreMainFocus.current = true;
            if (e.key === "Enter") e.currentTarget.blur();
            else setRenaming(false);
          }}
          autoFocus
          style={{
            flex: 1,
            fontSize: 12,
            padding: "5px 8px",
            border: "1px solid var(--accent)",
            borderRadius: 5,
            outline: "none",
            background: "var(--bg)",
            color: "var(--text)",
            height: 30,
          }}
        />
      ) : (
        /* ── Normal view ── */
        <>
          <button
            ref={mainRef}
            type="button"
            className="sidebar-session-main"
            aria-current={isSelected ? "true" : undefined}
            title={tooltip}
            onClick={() => { setActionsOpen(false); onClick(); }}
          >
            {/* Icon by session type: native subagent always uses Bot across Children, Flat, and Search; normal Fork uses GitFork when nested. */}
            {session.subagent ? (
              <Bot size={13} strokeWidth={2} aria-hidden="true" style={{ color: "var(--text-dim)", flexShrink: 0 }} />
            ) : depth > 0 ? (
              <GitFork size={10} strokeWidth={2} aria-hidden="true" style={{ color: "var(--text-dim)", flexShrink: 0 }} />
            ) : null}
            {isRunning && !isWaiting && <RunningSessionIndicator />}
            <span style={{ flex: 1, minWidth: 0 }}>
              <span
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                  minWidth: 0,
                  fontSize: 12,
                  fontWeight: isSelected ? 500 : 400,
                  lineHeight: 1.4,
                  color: "var(--text)",
                }}
              >
                {archive.searching && archived && <SessionArchiveIndicator />}
                {isWaiting ? <WaitingSessionIndicator /> : !isRunning && (isError ? <ErrorSessionIndicator /> : (!session.subagent && isUnread) ? <UnreadSessionIndicator /> : null)}
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>
                  {title}
                </span>
              </span>
              <span style={{ marginTop: 2, display: "flex", alignItems: "center", gap: 8, color: "var(--text-dim)", fontSize: 11, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden" }}>
                {session.subagent && (
                  <span className="sidebar-subagent-role" title={session.subagent.name}>
                    {session.subagent.name}
                  </span>
                )}
                <span title={session.modified}>{formatRelativeTime(session.modified)}</span>
                <span>{session.messageCount} msgs</span>
                {session.worktreeBranch && (
                  <span
                    title={`Worktree: ${session.cwd}`}
                    style={{ display: "flex", alignItems: "center", gap: 3, color: "var(--accent)", minWidth: 0, overflow: "hidden" }}
                  >
                    <GitFork size={9} strokeWidth={2.4} aria-hidden="true" style={{ flexShrink: 0 }} />
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{session.worktreeBranch}</span>
                  </span>
                )}
                {hasDraft && <DraftIndicator />}
              </span>
            </span>
          </button>

          {hasChildren && (
            <button
              type="button"
              className="sidebar-session-collapse"
              onClick={onToggleCollapse}
              aria-expanded={!collapsed}
              title={collapseLabel}
              aria-label={`${collapseLabel} · ${title}`}
            >
              <ChevronDown size={12} strokeWidth={1.8} aria-hidden="true" />
            </button>
          )}
          <button
            ref={moreRef}
            type="button"
            className="sidebar-session-more"
            aria-label={`${t("session.moreActions")} · ${title}`}
            aria-expanded={actionsOpen}
            onClick={() => setActionsOpen((open) => !open)}
          >
            <MoreHorizontal size={17} aria-hidden="true" />
          </button>
          <div className="sidebar-session-row-actions" data-busy={archiving || undefined}>
            {!session.subagent && (
              <button
                type="button"
                className="sidebar-session-row-action"
                onClick={handleArchiveClick}
                disabled={deleting}
                aria-disabled={archiving || undefined}
                aria-busy={archiving || undefined}
                title={archiveLabel}
                aria-label={`${archiveLabel} · ${title}`}
              >
                {archiving ? (
                  <LoaderCircle size={13} strokeWidth={2.2} aria-hidden="true" className="sidebar-session-action-spinner" />
                ) : archived ? (
                  <ArchiveRestore size={13} strokeWidth={2} aria-hidden="true" />
                ) : (
                  <Archive size={13} strokeWidth={2} aria-hidden="true" />
                )}
                <span className="sidebar-session-action-label">{t(archived ? "session.restore" : "session.archive")}</span>
              </button>
            )}
            <button
              type="button"
              className="sidebar-session-row-action"
              onClick={startRename}
              disabled={archiving || deleting}
              title={t("general.rename")}
              aria-label={`${t("general.rename")} · ${title}`}
            >
              <Pencil size={13} strokeWidth={2} aria-hidden="true" />
              <span className="sidebar-session-action-label">{t("general.rename")}</span>
            </button>
            <button
              type="button"
              className="sidebar-session-row-action is-danger"
              onClick={handleDeleteClick}
              disabled={archiving || deleting}
              title={t("general.delete")}
              aria-label={`${t("general.delete")} · ${title}`}
            >
              <Trash2 size={13} strokeWidth={2} aria-hidden="true" />
              <span className="sidebar-session-action-label">{t("general.delete")}</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
}
