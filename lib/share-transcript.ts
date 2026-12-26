import { statSync } from "node:fs";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { getRpcSession } from "./rpc-manager";
import { shareUploadLimit } from "./share-input";
import type { Grant } from "./share-store";
import type { ShareSnapshot, SharedMessage } from "./share-types";
import type { AgentMessage } from "./types";

// Whitelist message content, not just roles: SDK messages can also carry
// thinking, tool calls, child results, usage, provider errors and metadata.
function visibleMessage(id: string, raw: unknown): SharedMessage | undefined {
  const message = raw as AgentMessage | undefined;
  if (message?.role !== "user" && message?.role !== "assistant") return;
  const { role, content } = message;
  const parts: string[] = [];
  const images: string[] = [];
  if (typeof content === "string") parts.push(content);
  else if (Array.isArray(content)) {
    for (const block of content) {
      if (block.type === "text" && typeof block.text === "string") parts.push(block.text);
      if (block.type !== "image") continue;
      const mime = block.mimeType ?? block.source?.media_type;
      const data = block.data ?? block.source?.data;
      if (typeof data === "string" && mime && /^image\/(png|jpeg|gif|webp)$/.test(mime)) {
        images.push(`data:${mime};base64,${data}`);
      }
    }
  }
  // The host's saved-file tags contain absolute paths. Only expose the
  // display names, without resolving paths or granting download access.
  const files: string[] = [];
  const contentText = parts.join("\n");
  const text = role === "user" ? contentText.replace(
    /(?:\r?\n)?<file name="([^"\r\n]*)">[^<\r\n]*[\\/]\.pivot-ui[\\/]attachments[\\/][^<\r\n]+<\/file>/g,
    (_, name: string) => { files.push(name); return ""; },
  ) : contentText;
  if (!text && !images.length && !files.length) return;
  return { id, role, text, ...(images.length ? { images } : {}), ...(files.length ? { files } : {}) };
}

function history(sm: SessionManager) {
  const messages: SharedMessage[] = [];
  for (const entry of sm.getBranch()) {
    if (entry.type !== "message") continue;
    const message = visibleMessage(entry.id, entry.message);
    if (message) messages.push(message);
  }
  const first = messages.find(m => m.role === "user");
  const title = sm.getSessionName() || first?.text.slice(0, 50) || first?.files?.[0] || "";
  return { title, messages };
}

// Follow the same session through cold starts and idle disposal. Only re-read
// history when the selected branch changes or a cold file is rewritten.
export function sharedTranscript(grant: Grant) {
  let uploadLimit: number | undefined;
  let revision: string | undefined;
  let saved: ReturnType<typeof history>;
  return (access = grant.access): ShareSnapshot => {
    const { sessionId, file } = grant;
    const maxUploadBytes = access === "write" ? (uploadLimit ??= shareUploadLimit()) : undefined;
    const session = getRpcSession(sessionId);
    const live = session?.isAlive() ? session : undefined;
    const stat = statSync(file);
    const manager = live?.inner.sessionManager;
    const current = manager ? `live:${manager.getLeafId()}` : `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}`;
    if (revision !== current) {
      const sm = manager ?? SessionManager.open(file);
      if (sm.getSessionId() !== sessionId) throw new Error("Session unavailable");
      saved = history(sm);
      revision = current;
    }
    const running = live?.isRunning() ?? false;
    const pending = running ? visibleMessage("", live?.streamingMessage) : undefined;
    return { ...saved, access, maxUploadBytes, running, partial: pending?.role === "assistant" ? pending.text : "" };
  };
}
