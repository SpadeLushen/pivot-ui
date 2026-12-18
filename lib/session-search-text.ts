import type { SessionMessagePreview } from "./session-search-types";

export function searchableMessageText(content: unknown, user: boolean): string {
  const texts = typeof content === "string" ? [content] : Array.isArray(content)
    ? content.filter((b) => b?.type === "text" && typeof b.text === "string").map((b) => b.text as string) : [];
  // Attachments (including legacy inline file contents) are not message text.
  return texts.map((text) => user
    ? text.replace(/<file\b[^>]*>[\s\S]*?<\/file>/gi, "") : text).join("\n").trim();
}

/** Phrase must already be trimmed and lowercased. Offsets refer to the original text. */
export function findMessageMatch(text: string, phrase: string) {
  const lower = text.toLowerCase();
  let start = lower.indexOf(phrase);
  if (!phrase || start < 0) return null;
  let end = start + phrase.length;
  // Lowercasing can expand a character (e.g. İ). Map the matched interval
  // back to whole characters of the original, not offsets in the folded copy.
  if (lower.length !== text.length) {
    let offset = 0;
    let folded = 0;
    for (const char of text) {
      const next = folded + char.toLowerCase().length;
      if (folded <= start && start < next) start = offset;
      offset += char.length;
      if (next >= end) { end = offset; break; }
      folded = next;
    }
  }
  return { start, end };
}

export function messagePreview(text: string, phrase: string, beforeLength = 256): SessionMessagePreview | null {
  const match = findMessageMatch(text, phrase);
  if (!match) return null;
  const { start, end } = match;
  // Keep the payload bounded; the UI fits both sides to the actual row width.
  const left = Math.max(0, start - beforeLength);
  const right = Math.min(text.length, end + 256);
  const before = text.slice(left, start).replace(/^[\uDC00-\uDFFF]/, "");
  const after = text.slice(end, right).replace(/[\uD800-\uDBFF]$/, "");
  return {
    before: (left ? "…" : "") + before.replace(/\s+/g, " "),
    match: text.slice(start, end).replace(/[\r\n\t\u2028\u2029]+/g, " "),
    after: after.replace(/\s+/g, " ") + (right < text.length ? "…" : ""),
  };
}
