import type { SessionContext, SessionInfo, SessionTreeNode } from "./types";

export interface SessionData {
  sessionId: string;
  filePath: string;
  missingCwd?: boolean;
  historyRevision?: string;
  info?: SessionInfo | null;
  tree: SessionTreeNode[];
  leafId: string | null;
  context: SessionContext;
}

// A small per-tab cache of immutable disk projections. Never serve it until
// the server confirms the revision; live state and workspace metadata are not cached.
const history = new Map<string, { data: SessionData; chars: number }>();
const MAX_HISTORY_CHARS = 8 * 1024 * 1024;

export function cachedTranscript(id: string) {
  return history.get(id)?.data;
}

export async function readSessionDetail(response: Response, previous?: SessionData): Promise<SessionData> {
  const raw = await response.text();
  const result = JSON.parse(raw) as SessionData | { unchanged: true; missingCwd?: boolean };
  if ("unchanged" in result) {
    if (!previous) throw new Error("Missing session snapshot");
    const entry = history.get(previous.sessionId);
    if (entry?.data === previous) {
      history.delete(previous.sessionId);
      history.set(previous.sessionId, entry);
    }
    return { ...previous, missingCwd: result.missingCwd };
  }

  const { sessionId, historyRevision } = result;
  history.delete(sessionId);
  if (historyRevision && raw.length <= MAX_HISTORY_CHARS) {
    let total = raw.length;
    for (const item of history.values()) total += item.chars;
    for (const [key, item] of history) {
      if (history.size < 8 && total <= MAX_HISTORY_CHARS) break;
      history.delete(key);
      total -= item.chars;
    }
    history.set(sessionId, { data: { ...result, info: undefined, missingCwd: undefined }, chars: raw.length });
  }
  return result;
}

export function sessionDetailUrl(id: string, checkCwd = false) {
  return `/api/sessions/${encodeURIComponent(id)}?deferThinking=1&deferMedia=1${checkCwd ? "&checkCwd=1" : ""}`;
}
