import { findMessageMatch } from "@/lib/session-search-text";

// Markdown and syntax highlighting can split a single match over many spans.
// Map it back to a DOM range without modifying React's rendered text nodes.
export function findChatSearchRange(message: HTMLElement, phrase: string): Range | null {
  const bodies = message.querySelectorAll(".markdown-body:not(.markdown-thinking-preview, .markdown-thinking-message)");
  for (const body of bodies) {
    const match = findMessageMatch(body.textContent ?? "", phrase);
    if (!match) continue;
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    const range = new Range();
    let offset = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const next = offset + (node.nodeValue?.length ?? 0);
      if (offset <= match.start && match.start < next) range.setStart(node, match.start - offset);
      if (match.end <= next) {
        range.setEnd(node, match.end - offset);
        return range;
      }
      offset = next;
    }
  }
  return null;
}

export function highlightChatSearchRange(range: Range | null) {
  if (!range || !CSS.highlights || typeof Highlight === "undefined") return;
  const name = "pivot-message-hit";
  const highlight = CSS.highlights.get(name) ?? new Highlight();
  highlight.add(range);
  CSS.highlights.set(name, highlight);
  return () => {
    highlight.delete(range);
    if (!highlight.size) CSS.highlights.delete(name);
  };
}
