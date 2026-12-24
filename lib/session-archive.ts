import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { getPivotUiConfigDir } from "./attachment-config";

const archivePath = () => join(getPivotUiConfigDir(), "session-archive.json");

export function readArchivedSessionIds(): Set<string> {
  let text: string;
  try {
    text = readFileSync(archivePath(), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Set();
    throw error;
  }
  const ids: unknown = JSON.parse(text);
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string" && id.length > 0)) {
    throw new Error("Invalid session archive");
  }
  return new Set(ids);
}

// Keep the read/modify/replace synchronous like session-unread so requests in
// this server cannot overwrite each other's changes. Never touch Pi's JSONL.
export function setSessionArchived(id: string, archived: boolean): void {
  const ids = readArchivedSessionIds();
  if (ids.has(id) === archived) return;
  if (archived) ids.add(id);
  else ids.delete(id);

  mkdirSync(getPivotUiConfigDir(), { recursive: true });
  const target = archivePath();
  const temporary = `${target}.tmp-${randomUUID()}`;
  try {
    writeFileSync(temporary, `${JSON.stringify([...ids])}\n`, { mode: 0o600, flush: true });
    renameSync(temporary, target);
  } finally {
    try { unlinkSync(temporary); } catch { /* already moved */ }
  }
}
