export type ShareAccess = "read" | "write";
export type ShareMode = "fixed" | "idle";
export const MAX_SHARE_FILES = 8;

export interface ShareInfo {
  id: string;
  access: ShareAccess;
  createdAt: number;
  expiresAt: number;
  idleMinutes: number | null;
}

export interface SharedMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  images?: string[];
  files?: string[];
}

export interface ShareSnapshot {
  title: string;
  access: ShareAccess;
  messages: SharedMessage[];
  running: boolean;
  partial: string;
  maxUploadBytes?: number;
}

export type ShareEvent =
  | ({ type: "snapshot" } & ShareSnapshot)
  | ({ type: "update" } & Omit<ShareSnapshot, "access" | "maxUploadBytes">)
  | { type: "unavailable" };
