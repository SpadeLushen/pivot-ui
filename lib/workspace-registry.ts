import type { SessionInfo } from "./types";
import { rankSessionMatches, sessionTitle } from "./session-display";

export interface WorkspaceRecord {
  path: string;
  tag: string;
  /** Archived state; keep the legacy field name for registry/API compatibility. */
  removed: boolean;
}

export interface WorkspaceRegistry {
  version: 1;
  workspaces: WorkspaceRecord[];
}

export type WorkspacePatch = { path: string; tag?: string; removed?: boolean; tagIfEmpty?: boolean };
export type WorkspaceEntry = WorkspaceRecord & { name: string };

/** Tag automatically applied to workspaces created via "Use default directory". */
export const DEFAULT_WORKSPACE_TAG = "default";
const workspaceNames = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

export interface WorkspaceGroup {
  key: string;
  tag?: string;
  removed?: boolean;
  entries: WorkspaceEntry[];
}

/** Match the whole phrase (including spaces), not separate search tokens. */
export function matchingWorkspaceSessions(sessions: readonly SessionInfo[], query: string, contentMatches: ReadonlySet<string> = new Set()): Map<string, SessionInfo[]> {
  const byWorkspace = new Map<string, SessionInfo[]>();
  if (!query.trim()) return byWorkspace;
  for (const session of rankSessionMatches(sessions, query, contentMatches)) {
    const root = session.projectRoot ?? session.cwd;
    const matches = byWorkspace.get(root) ?? [];
    matches.push(session);
    byWorkspace.set(root, matches);
  }
  return byWorkspace;
}

export function groupWorkspaces(
  entries: readonly WorkspaceEntry[],
  query: string,
  mode: "status" | "tag",
  sessionMatches: ReadonlyMap<string, readonly SessionInfo[]> | ReadonlySet<string> = new Map(),
): WorkspaceGroup[] {
  const phrase = query.trim().toLowerCase();
  function rank(entry: WorkspaceEntry) {
    if (entry.name.toLowerCase().includes(phrase)) return 0;
    if (entry.path.toLowerCase().includes(phrase)) return 1;
    if (sessionMatches.has(entry.path)) {
      // Sessions are title-first, so the first hit determines the workspace rank.
      const best = "get" in sessionMatches && sessionMatches.get(entry.path)?.[0];
      return best && sessionTitle(best).toLowerCase().includes(phrase) ? 2 : 3;
    }
    return entry.tag.toLowerCase().includes(phrase) ? 4 : -1;
  }
  const matches = entries.map((entry) => ({ entry, rank: rank(entry) }))
    .filter((item) => item.rank >= 0)
    .sort((a, b) => a.rank - b.rank
      || workspaceNames.compare(a.entry.name, b.entry.name)
      || a.entry.path.localeCompare(b.entry.path))
    .map(({ entry }) => entry);
  if (mode === "status") {
    return [
      { key: "active", entries: matches.filter((entry) => !entry.removed) },
      { key: "removed", removed: true, entries: matches.filter((entry) => entry.removed) },
    ];
  }
  const tags = [...new Set(matches.map((entry) => entry.tag))]
    .sort((a, b) => !a ? 1 : !b ? -1 : a.localeCompare(b));
  // Each tag has one non-collapsible section. Keep search order within
  // each status, with archived workspaces at the end of that same section.
  return tags.map((tag) => {
    const tagged = matches.filter((entry) => entry.tag === tag);
    return {
      key: `tag:${tag}`,
      tag,
      entries: [...tagged.filter((entry) => !entry.removed), ...tagged.filter((entry) => entry.removed)],
    };
  });
}

export function workspaceName(path: string): string {
  const normalized = path.replace(/[\\/]+$/, "");
  if (!normalized) return path || "/";
  const separator = Math.max(normalized.lastIndexOf("/"), normalized.lastIndexOf("\\"));
  return normalized.slice(separator + 1) || normalized;
}

/** Sessions, nonempty drafts and the open directory determine membership; records only supply metadata. */
export function getWorkspaceEntries(
  sessions: readonly Pick<SessionInfo, "cwd" | "projectRoot">[],
  records: readonly WorkspaceRecord[],
  activePath: string | null = null,
  draftRoots: Iterable<string> = [],
): WorkspaceEntry[] {
  const byPath = new Map<string, WorkspaceRecord>();
  for (const session of sessions) {
    const path = session.projectRoot ?? session.cwd;
    if (path) byPath.set(path, { path, tag: "", removed: false });
  }
  for (const path of draftRoots) {
    byPath.set(path, { path, tag: "", removed: false });
  }
  if (activePath) byPath.set(activePath, { path: activePath, tag: "", removed: false });
  for (const record of records) {
    if (byPath.has(record.path)) byPath.set(record.path, record);
  }
  return [...byPath.values()].map((record) => ({ ...record, name: workspaceName(record.path) }))
    .sort((a, b) => workspaceNames.compare(a.name, b.name) || a.path.localeCompare(b.path));
}
