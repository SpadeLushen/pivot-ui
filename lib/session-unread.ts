import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { getPivotUiConfigDir } from "./attachment-config";

export type UnreadStatus = "success" | "error" | "waiting";
export type UnreadSessions = Record<string, UnreadStatus>;
export interface UnreadSnapshot {
  unreadSessions: UnreadSessions;
  unreadStateCorrupt: boolean;
}
type Listener = (snapshot: UnreadSnapshot) => void;

declare global {
  var __pivotUnreadListeners: Set<Listener> | undefined;
}

const path = () => join(getPivotUiConfigDir(), "session-unread.json");

function emptySnapshot(unreadStateCorrupt: boolean): UnreadSnapshot {
  return { unreadSessions: Object.create(null), unreadStateCorrupt };
}

export function readUnreadSnapshot(): UnreadSnapshot {
  let text: string;
  try { text = readFileSync(path(), "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptySnapshot(false);
    throw error;
  }
  let value: unknown;
  try { value = JSON.parse(text); }
  catch (error) {
    if (error instanceof SyntaxError) return emptySnapshot(true);
    throw error;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return emptySnapshot(true);
  const result: UnreadSessions = Object.create(null);
  for (const [id, status] of Object.entries(value)) {
    if (status !== "success" && status !== "error" && status !== "waiting") return emptySnapshot(true);
    result[id] = status;
  }
  return { unreadSessions: result, unreadStateCorrupt: false };
}

export function subscribeUnreadSessions(listener: Listener): () => void {
  const listeners = globalThis.__pivotUnreadListeners ??= new Set();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function publish(snapshot: UnreadSnapshot): UnreadSnapshot {
  for (const listener of globalThis.__pivotUnreadListeners ?? []) {
    try { listener(snapshot); } catch { /* disconnected listener */ }
  }
  return snapshot;
}

function saveUnreadSessions(state: UnreadSessions): UnreadSnapshot {
  const target = path();
  mkdirSync(getPivotUiConfigDir(), { recursive: true });
  const temporary = `${target}.tmp-${randomUUID()}`;
  try {
    writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600, flush: true });
    renameSync(temporary, target);
  } finally { try { unlinkSync(temporary); } catch { /* already moved */ } }
  return publish({ unreadSessions: state, unreadStateCorrupt: false });
}

export function setUnreadSession(id: string, status: UnreadStatus | null, only?: UnreadStatus | "readable"): UnreadSnapshot {
  const snapshot = readUnreadSnapshot();
  // Only an explicit rebuild may replace corrupt data, never ordinary badge updates.
  if (snapshot.unreadStateCorrupt) return publish(snapshot);
  const state = snapshot.unreadSessions;
  const current = state[id];
  if (only && (only === "readable" ? current !== "success" && current !== "error" : current !== only)) return snapshot;
  if (current === status || (!current && status === null)) return snapshot;
  if (status) state[id] = status;
  else delete state[id];
  return saveUnreadSessions(state);
}

export function rebuildCorruptUnreadState(): UnreadSnapshot {
  const current = readUnreadSnapshot();
  // A different tab or a manual repair may already have restored valid markers.
  if (!current.unreadStateCorrupt) return publish(current);
  return saveUnreadSessions({});
}
