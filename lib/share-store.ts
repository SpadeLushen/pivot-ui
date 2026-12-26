import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getPivotUiConfigDir } from "./attachment-config";
import type { ShareAccess, ShareInfo } from "./share-types";

export interface Grant extends ShareInfo {
  sessionId: string;
  file: string;
}

const globals = globalThis as typeof globalThis & { __pivotShareDbV2?: DatabaseSync };

function database() {
  if (globals.__pivotShareDbV2) return globals.__pivotShareDbV2;
  const dir = getPivotUiConfigDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, "session-shares.sqlite");
  closeSync(openSync(path, "a", 0o600));
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      PRAGMA busy_timeout = 3000;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS shares (
        id TEXT PRIMARY KEY, digest TEXT UNIQUE NOT NULL,
        sessionId TEXT NOT NULL, file TEXT NOT NULL,
        access TEXT NOT NULL CHECK(access IN ('read','write')),
        createdAt INTEGER NOT NULL, expiresAt INTEGER NOT NULL,
        idleMinutes INTEGER
      );
      CREATE INDEX IF NOT EXISTS bySession ON shares(sessionId);
      CREATE TABLE IF NOT EXISTS shareAliases (
        shareId TEXT PRIMARY KEY REFERENCES shares(id) ON DELETE CASCADE,
        digest TEXT UNIQUE NOT NULL
      );
    `);
  } catch (e) {
    db.close();
    throw e;
  }
  globals.__pivotShareDbV2 = db;
  return db;
}

// Keep the derivation key separate from the database and gateway credentials.
// A random share ID yields the same bearer on creation and later owner copies.
function shareToken(id: string) {
  const path = join(getPivotUiConfigDir(), "session-shares.key");
  let key: Buffer;
  try {
    key = readFileSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    try {
      writeFileSync(path, randomBytes(32), { flag: "wx", mode: 0o600 });
    } catch (conflict) {
      if ((conflict as NodeJS.ErrnoException).code !== "EEXIST") throw conflict;
    }
    key = readFileSync(path);
  }
  if (key.length !== 32) throw new Error("Invalid session share key");
  return createHmac("sha256", key).update(id).digest("base64url");
}

const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const infoColumns = "id, access, createdAt, expiresAt, idleMinutes";

export type Expiry = { mode: "fixed"; expiresAt: number } | { mode: "idle"; idleMinutes: number };

function resolveExpiry(expiry: Expiry, now: number) {
  const idleMinutes = expiry.mode === "idle" ? expiry.idleMinutes : null;
  const expiresAt = expiry.mode === "fixed" ? expiry.expiresAt : now + expiry.idleMinutes * 60_000;
  if (expiresAt <= now || !Number.isSafeInteger(expiresAt) || expiresAt > 8.64e15) return null;
  return { expiresAt, idleMinutes };
}

export function issueShare(sessionId: string, file: string, access: ShareAccess, expiry: Expiry) {
  const createdAt = Date.now();
  const timing = resolveExpiry(expiry, createdAt);
  if (!timing) return null;
  const { expiresAt, idleMinutes } = timing;
  const info: ShareInfo = { id: randomUUID(), access, createdAt, expiresAt, idleMinutes };
  const db = database();
  const token = shareToken(info.id);
  db.prepare("DELETE FROM shares WHERE expiresAt <= ?").run(createdAt);
  db.prepare(`INSERT INTO shares (${infoColumns}, sessionId, file, digest) VALUES (?,?,?,?,?,?,?,?)`)
    .run(info.id, access, createdAt, expiresAt, idleMinutes, sessionId, file, digest(token));
  return { info, token };
}

export function updateShare(sessionId: string, id: string, access?: ShareAccess, expiry?: Expiry) {
  const now = Date.now();
  const timing = expiry && resolveExpiry(expiry, now);
  if (timing === null) return null;

  // Apply only edited settings. Unchanged idle windows retain their latest
  // visitor deadline, including activity while the editor was open.
  return database().prepare(`UPDATE shares SET
    access = coalesce(@access, access),
    expiresAt = CASE WHEN idleMinutes = @minutes THEN expiresAt ELSE coalesce(@deadline, expiresAt) END,
    idleMinutes = CASE WHEN @deadline IS NULL THEN idleMinutes ELSE @minutes END
    WHERE sessionId = @session AND id = @id AND expiresAt > @now
    RETURNING ${infoColumns}`).get({
      "@access": access ?? null, "@deadline": timing?.expiresAt ?? null, "@minutes": timing?.idleMinutes ?? null,
      "@session": sessionId, "@id": id, "@now": now,
    });
}

export function listShares(sessionId: string) {
  return database().prepare(`SELECT ${infoColumns} FROM shares
    WHERE sessionId = ? AND expiresAt > ? ORDER BY createdAt DESC`).all(sessionId, Date.now());
}

export function copyShare(sessionId: string, id: string) {
  const db = database();
  const row = db.prepare(`SELECT ${infoColumns}, digest FROM shares
    WHERE sessionId = ? AND id = ? AND expiresAt > ?`).get(sessionId, id, Date.now());
  if (!row) return null;
  const { digest: original, ...info } = row;
  const token = shareToken(id);
  const hash = digest(token);
  if (hash !== original) {
    // Older shares used random, unrecoverable tokens. Keep their original digest
    // valid and bind the owner's copy to the same grant, never a new expiry.
    db.prepare(`INSERT INTO shareAliases (shareId, digest)
      SELECT id, ? FROM shares WHERE sessionId = ? AND id = ? AND expiresAt > ?
      ON CONFLICT(shareId) DO UPDATE SET digest = excluded.digest
        WHERE digest != excluded.digest`).run(hash, sessionId, id, Date.now());
  }
  return { info, token };
}

export function revokeShare(sessionId: string, id: string) {
  database().prepare("DELETE FROM shares WHERE sessionId = ? AND id = ?").run(sessionId, id);
}

export function authorizeShare(req: Request): Grant | undefined {
  const token = /^Bearer ([\w-]{43})$/i.exec(req.headers.get("authorization") ?? "")?.[1];
  if (!token) return;
  const hash = digest(token);
  const row = database().prepare(`SELECT ${infoColumns}, sessionId, file FROM shares
    WHERE (digest = ? OR id = (SELECT shareId FROM shareAliases WHERE digest = ?))
      AND expiresAt > ?`).get(hash, hash, Date.now());
  return row as unknown as Grant | undefined;
}

// Recheck after slow uploads/session starts and on every stream tick. Never
// renew a fixed deadline or apply a stale idle duration after an owner edit.
export function currentAccess(grant: Grant, activity?: ShareAccess): ShareAccess | undefined {
  const now = Date.now();
  const db = database();
  if (activity) {
    const renewed = db.prepare(`UPDATE shares SET expiresAt = max(expiresAt, ? + idleMinutes * 60000)
      WHERE id = ? AND expiresAt > ? AND idleMinutes IS NOT NULL
        AND (? = 'read' OR access = 'write') RETURNING access`).get(now, grant.id, now, activity);
    if (renewed) return renewed.access as ShareAccess;
  }
  const row = db.prepare("SELECT access FROM shares WHERE id = ? AND expiresAt > ?").get(grant.id, now);
  return row?.access as ShareAccess | undefined;
}
