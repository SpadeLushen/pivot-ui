import type { AgentMessage, AssistantMessage, SessionInfo, ToolResultMessage, ToolResultView } from "./types";

export interface SubagentChildMeta {
  childId: string;
  role?: string;
  title?: string;
}

export interface SubagentToolDisplay {
  role?: string;
  title?: string;
  /** True when title falls back to a raw childId instead of a human-readable title. */
  isFallbackId?: boolean;
}

const NON_TARGET_SUBAGENT_TOOLS = new Set([
  "subagent_list",
  "subagent_list_roles",
  "subagent_inbox",
]);

const SINGLE_CHILD_ID_TOOLS = new Set([
  "subagent_send",
  "subagent_wait",
  "subagent_status",
  "subagent_result",
  "subagent_stop",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyTrimmed(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function sessionCurrentTitle(session: SessionInfo): string | undefined {
  const explicit = nonEmptyTrimmed(session.name);
  if (explicit) return explicit;
  const first = nonEmptyTrimmed(session.firstMessage);
  if (first && first !== "(no messages)") {
    return first.replace(/\s+/g, " ").slice(0, 50);
  }
  return undefined;
}

interface ParsedResultRecord {
  childId: string;
  parentSessionId?: string;
  role?: string;
  title?: string;
}

function parseRecord(raw: unknown): ParsedResultRecord | null {
  if (!isRecord(raw)) return null;
  const childId = nonEmptyTrimmed(raw.childId);
  if (!childId) return null;
  return {
    childId,
    parentSessionId: nonEmptyTrimmed(raw.parentSessionId),
    role: nonEmptyTrimmed(raw.name) ?? nonEmptyTrimmed(raw.role),
    title: nonEmptyTrimmed(raw.title),
  };
}

function extractResultPayload(result: ToolResultView | undefined): unknown {
  if (!result || result.isError) return undefined;
  if (result.details !== undefined) return result.details;
  if (!Array.isArray(result.content)) return undefined;
  const textBlock = result.content.find((block) => block.type === "text" && typeof block.text === "string");
  if (!textBlock || textBlock.type !== "text") return undefined;
  const trimmed = textBlock.text.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

function extractResultRecords(result: ToolResultView | undefined): ParsedResultRecord[] {
  const payload = extractResultPayload(result);
  if (payload === undefined) return [];
  if (Array.isArray(payload)) {
    const records: ParsedResultRecord[] = [];
    for (const item of payload) {
      const parsed = parseRecord(item);
      if (parsed) records.push(parsed);
    }
    return records;
  }
  const single = parseRecord(payload);
  return single ? [single] : [];
}

export function isSingleChildSubagentTool(
  toolName: string,
  input?: Record<string, unknown>,
): boolean {
  if (!toolName.startsWith("subagent_") || NON_TARGET_SUBAGENT_TOOLS.has(toolName)) {
    return false;
  }
  if (toolName === "subagent_spawn" || SINGLE_CHILD_ID_TOOLS.has(toolName)) {
    return true;
  }
  return typeof input?.childId === "string";
}

export function extractDirectSubagentChildren(
  sessions: readonly SessionInfo[] | undefined,
  parentSessionId: string | undefined,
): Map<string, SubagentChildMeta> {
  const map = new Map<string, SubagentChildMeta>();
  if (!parentSessionId || !sessions?.length) return map;
  for (const session of sessions) {
    if (!session.subagent || session.subagent.parentSessionId !== parentSessionId) continue;
    map.set(session.id, {
      childId: session.id,
      role: nonEmptyTrimmed(session.subagent.name),
      title: sessionCurrentTitle(session),
    });
  }
  return map;
}

export function buildSubagentChildMap(
  sessions: readonly SessionInfo[] | undefined,
  parentSessionId: string | undefined,
  messages: readonly AgentMessage[],
  toolResults: ReadonlyMap<string, ToolResultMessage>,
): Map<string, SubagentChildMeta> {
  const live = extractDirectSubagentChildren(sessions, parentSessionId);
  const transcript = new Map<string, SubagentChildMeta>();

  const mergeTranscript = (childId: string, role?: string, title?: string) => {
    const prev = transcript.get(childId);
    transcript.set(childId, {
      childId,
      role: role ?? prev?.role,
      title: title ?? prev?.title,
    });
  };

  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const block of (message as AssistantMessage).content ?? []) {
      if (block.type !== "toolCall" || !block.toolName.startsWith("subagent_")) continue;
      if (block.toolName === "subagent_list_roles" || block.toolName === "subagent_inbox") continue;
      const result = toolResults.get(block.toolCallId);
      if (!result || result.isError) continue;
      const records = extractResultRecords(result);
      for (const record of records) {
        if (parentSessionId && record.parentSessionId && record.parentSessionId !== parentSessionId) {
          continue;
        }
        let role = record.role;
        let title = record.title;
        if (block.toolName === "subagent_spawn") {
          role ??= nonEmptyTrimmed(block.input?.role);
          title ??= nonEmptyTrimmed(block.input?.title);
        } else if (block.toolName === "subagent_send") {
          const explicitTitle = nonEmptyTrimmed(block.input?.title);
          if (explicitTitle) title = explicitTitle;
        }
        mergeTranscript(record.childId, role, title);
      }
    }
  }

  const merged = new Map<string, SubagentChildMeta>(transcript);
  for (const [childId, liveMeta] of live) {
    const fallback = transcript.get(childId);
    merged.set(childId, {
      childId,
      role: liveMeta.role ?? fallback?.role,
      title: liveMeta.title ?? fallback?.title,
    });
  }
  return merged;
}

export function areSubagentChildMapsEqual(
  a: ReadonlyMap<string, SubagentChildMeta> | undefined,
  b: ReadonlyMap<string, SubagentChildMeta> | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return (a?.size ?? 0) === 0 && (b?.size ?? 0) === 0;
  if (a.size !== b.size) return false;
  for (const [id, left] of a) {
    const right = b.get(id);
    if (!right || left.role !== right.role || left.title !== right.title) return false;
  }
  return true;
}

export function resolveSubagentToolDisplay(
  toolName: string,
  input: Record<string, unknown> | undefined,
  result: ToolResultView | undefined,
  childMap: ReadonlyMap<string, SubagentChildMeta> | undefined,
): SubagentToolDisplay | null {
  if (!isSingleChildSubagentTool(toolName, input)) return null;

  const ownRecords = extractResultRecords(result);
  const ownRecord = ownRecords.length === 1 ? ownRecords[0] : null;

  if (toolName === "subagent_spawn") {
    const childId = ownRecord?.childId;
    const meta = childId ? childMap?.get(childId) : undefined;
    const role = nonEmptyTrimmed(input?.role) ?? ownRecord?.role ?? meta?.role;
    const title = nonEmptyTrimmed(input?.title) ?? ownRecord?.title ?? meta?.title;
    if (!title && childId) {
      return { role, title: childId, isFallbackId: true };
    }
    return { role, title };
  }

  const inputChildId = nonEmptyTrimmed(input?.childId);
  const matchedOwn = ownRecord && (!inputChildId || ownRecord.childId === inputChildId) ? ownRecord : null;
  const childId = inputChildId ?? matchedOwn?.childId;
  const meta = childId ? childMap?.get(childId) : undefined;
  const explicitTitle = toolName === "subagent_send" ? nonEmptyTrimmed(input?.title) : undefined;

  const role = meta?.role ?? matchedOwn?.role;
  const title = explicitTitle ?? meta?.title ?? matchedOwn?.title;

  if (!title && childId) {
    return { role, title: childId, isFallbackId: true };
  }
  return { role, title };
}
