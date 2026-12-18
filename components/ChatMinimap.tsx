"use client";

import { memo, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useCallback, useMemo, type CSSProperties, type RefObject } from "react";
import type { AgentMessage, TextContent } from "@/lib/types";
import styles from "./ChatMinimap.module.css";

interface Props {
  messages: AgentMessage[];
  streamingMessage: Partial<AgentMessage> | null;
  scrollContainer: RefObject<HTMLDivElement | null>;
  visibleCount: number;
  onLoadEarlier: () => boolean;
  onScrollIntent: (event: WheelEvent) => void;
  onJumpToMessage: (message: HTMLDivElement) => void;
  messageRefs: RefObject<(HTMLDivElement | null)[]>;
}

const MINIMAP_WIDTH = 36;

const CARD_HEIGHT = 22;
const CARD_STEP = CARD_HEIGHT + 2;
const CARD_GUTTER = 6;
const PREVIEW_LENGTH = 200;

function getMessageText(msg: Partial<AgentMessage>): string {
  if (msg.role !== "user" && msg.role !== "assistant") return "";
  if (typeof msg.content === "string") return msg.content;
  const text = (msg.content ?? [])
    .filter((block): block is TextContent => block.type === "text")
    .map((block) => block.text)
    .join("\n");
  if (text || msg.role !== "assistant") return text;
  return (msg.content ?? []).filter((block) => block.type === "toolCall").map((block) => block.toolName).join(", ");
}

function getNodeColor(msg: AgentMessage | Partial<AgentMessage>): { bg: string; border: string } {
  if (msg.role === "user") {
    return { bg: "rgba(37,99,235,0.18)", border: "rgba(37,99,235,0.7)" };
  }
  return { bg: "rgba(107,114,128,0.12)", border: "rgba(107,114,128,0.5)" };
}

interface NodeInfo {
  topRatio: number;
  msg: Partial<AgentMessage>;
  text: string;
  index: number;
  refIndex: number;
}

const MinimapDot = memo(function MinimapDot({ node, isNearest }: { node: NodeInfo; isNearest: boolean }) {
  const color = getNodeColor(node.msg);
  const isUser = node.msg.role === "user";
  const dotTop = node.topRatio * 100;

  return (
    <div
      style={{
        position: "absolute",
        top: `${dotTop}%`,
        transform: "translateY(-50%)",
        left: 0,
        right: 0,
        height: "12px",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        cursor: "pointer",
        zIndex: 2,
      }}
    >
      {/* Dot */}
      <div
        style={{
          width: isUser ? 8 : 6,
          height: isUser ? 8 : 6,
          borderRadius: isUser ? 2 : "50%",
          background: color.bg,
          border: `1.5px solid ${color.border}`,
          flexShrink: 0,
          transition: "transform 0.1s",
          transform: isNearest ? "scale(1.6)" : "scale(1)",
        }}
      />
    </div>
  );
});

type PreviewRow = { node: NodeInfo; top: number };

// Keep offscreen positions too: only the rows inside the card window mount.
function getPreviewRows(nodes: NodeInfo[], anchor: number, height: number, pinned: PreviewRow[] | null) {
  if (anchor < 0 || height < CARD_HEIGHT) return [];
  const rows = nodes.filter((node) => node.text).map((node) => ({
    node,
    top: Math.max(0, Math.min(height - CARD_HEIGHT, Math.round(node.topRatio * height - CARD_HEIGHT / 2))),
  }));
  if (!rows.length) return [];

  // Prepending history changes every marker ratio and ordinal, but not its
  // message ref slot. Preserve the rows under the pointer and extend both ends.
  const saved = new Map(pinned?.map(({ node, top }) => [node.refIndex, top] as const));
  let center = rows.findIndex(({ node }) => saved.has(node.refIndex));
  if (center < 0) {
    saved.clear();
    center = rows.findIndex(({ node }) => node.index >= anchor);
    if (center < 0) center = rows.length - 1;
  } else {
    rows[center].top = saved.get(rows[center].node.refIndex)!;
  }
  for (const direction of [-1, 1]) {
    for (let i = center + direction; i >= 0 && i < rows.length; i += direction) {
      const row = rows[i];
      const limit = rows[i - direction].top + direction * CARD_STEP;
      const desired = saved.size ? saved.get(row.node.refIndex) ?? limit : row.top;
      row.top = direction < 0 ? Math.min(desired, limit) : Math.max(desired, limit);
    }
  }
  return rows;
}

export function ChatMinimap({
  messages, streamingMessage, scrollContainer, visibleCount, onLoadEarlier, onScrollIntent, onJumpToMessage, messageRefs,
}: Props) {
  const [scrollRatio, setScrollRatio] = useState(0);
  const [viewportRatio, setViewportRatio] = useState(1);
  const [visible, setVisible] = useState(false);
  const [nodes, setNodes] = useState<NodeInfo[]>([]);
  const [pinnedRows, setPinnedRows] = useState<PreviewRow[] | null>(null);
  const [cardOffset, setCardOffset] = useState(0);
  const pendingScroll = useRef(0);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [mouseYRatio, setMouseYRatio] = useState<number | null>(null);
  const [hoveredCard, setHoveredCard] = useState<{ refIndex: number; expanded: boolean } | null>(null);
  const draggingRef = useRef(false);
  const surfaceRef = useRef<HTMLDivElement>(null);

  const releaseCards = useCallback(() => {
    pendingScroll.current = 0;
    setPinnedRows(null);
    setCardOffset(0);
    setHoveredCard(null);
  }, []);

  const closePreviews = useCallback(() => {
    setMouseYRatio(null);
    releaseCards();
  }, [releaseCards]);

  const allMessages = useMemo(
    () => (streamingMessage ? [...messages, streamingMessage] : messages) as (AgentMessage | Partial<AgentMessage>)[],
    [messages, streamingMessage]
  );
  const allMessagesRef = useRef(allMessages);
  allMessagesRef.current = allMessages;

  // Scrolling only changes the viewport indicator, not message geometry.
  const updateScroll = useCallback(() => {
    const scrollEl = scrollContainer.current;
    if (!scrollEl) return;
    const totalH = scrollEl.scrollHeight;
    const clientH = scrollEl.clientHeight;
    const scrollable = totalH - clientH;
    setVisible(scrollable > 20);
    if (scrollable <= 20) closePreviews();
    if (scrollable <= 0) {
      setScrollRatio(0);
      setViewportRatio(1);
    } else {
      setScrollRatio(scrollEl.scrollTop / scrollable);
      setViewportRatio(clientH / totalH);
    }
  }, [scrollContainer, closePreviews]);

  const measureThrottleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const measureNow = useCallback(() => {
    if (measureThrottleRef.current) clearTimeout(measureThrottleRef.current);
    measureThrottleRef.current = null;
    const scrollEl = scrollContainer.current;
    if (!scrollEl) return;
    const totalH = scrollEl.scrollHeight;
    if (totalH <= 0) return;

    const refs = messageRefs.current;
    const newNodes: NodeInfo[] = [];
    const origin = scrollEl.getBoundingClientRect().top - scrollEl.scrollTop;
    let nextRefIndex = 0;
    for (const msg of allMessagesRef.current) {
      if (msg.role !== "user" && msg.role !== "assistant") continue;
      // Unmounted history and non-text messages still occupy ref slots.
      const refIndex = nextRefIndex++;
      const el = refs[refIndex];
      if (!el || (msg.role === "assistant" && !msg.content?.some((block) => block.type === "text"))) continue;
      const top = el.getBoundingClientRect().top - origin;
      newNodes.push({ topRatio: top / totalH, msg, text: getMessageText(msg), index: newNodes.length, refIndex });
    }
    setNodes(newNodes);
  }, [scrollContainer, messageRefs]);

  const measureNodes = useCallback(() => {
    if (!measureThrottleRef.current) measureThrottleRef.current = setTimeout(measureNow, 150);
  }, [measureNow]);

  // On page changes, make newly mounted cards available before the next wheel
  // event. The latest end is always mounted, including incoming messages.
  useLayoutEffect(() => {
    measureNow();
  }, [visibleCount, allMessages.length, messages.length, measureNow]);

  // A live tail can gain text without a height change.
  useEffect(() => {
    if (streamingMessage) measureNodes();
  }, [streamingMessage, measureNodes]);

  // scroll 事件 → 只更新视口，不碰 DOM
  useEffect(() => {
    const el = scrollContainer.current;
    if (!el) return;
    el.addEventListener("scroll", updateScroll, { passive: true });
    return () => el.removeEventListener("scroll", updateScroll);
  }, [scrollContainer, updateScroll]);

  // Keep both node positions and viewport ratios in sync with layout changes.
  useEffect(() => {
    const el = scrollContainer.current;
    if (!el) return;
    const syncLayout = () => {
      const width = Math.max(0, el.clientWidth - CARD_GUTTER * 2);
      const height = el.clientHeight;
      setSize((prev) => prev.width === width && prev.height === height ? prev : { width, height });
      updateScroll();
      measureNodes();
    };
    const ro = new ResizeObserver(syncLayout);
    ro.observe(el);
    // Also observe the scroll content for height changes
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    syncLayout();
    return () => {
      ro.disconnect();
      if (measureThrottleRef.current) {
        clearTimeout(measureThrottleRef.current);
        measureThrottleRef.current = null;
      }
    };
  }, [scrollContainer, measureNodes, updateScroll]);

  const scrollToMinimapRatio = useCallback((viewportTopRatio: number) => {
    const el = scrollContainer.current;
    if (!el) return;
    const scrollable = el.scrollHeight - el.clientHeight;
    if (scrollable <= 0) return;
    const clamped = Math.max(0, Math.min(1 - viewportRatio, viewportTopRatio));
    el.scrollTop = (clamped / (1 - viewportRatio)) * scrollable;
  }, [scrollContainer, viewportRatio]);

  const handleMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (!visible) return;

    draggingRef.current = true;
    const rect = e.currentTarget.getBoundingClientRect();
    const clickRatio = (e.clientY - rect.top) / rect.height;
    const grabOffset = clickRatio - scrollRatio * (1 - viewportRatio);
    const insideBox = grabOffset >= 0 && grabOffset <= viewportRatio;
    const offset = insideBox ? grabOffset : viewportRatio / 2;

    scrollToMinimapRatio(clickRatio - offset);

    const onMove = (ev: MouseEvent) => {
      if (!draggingRef.current) return;
      const r = (ev.clientY - rect.top) / rect.height;
      scrollToMinimapRatio(r - offset);
    };
    const onUp = () => {
      draggingRef.current = false;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }, [visible, viewportRatio, scrollRatio, scrollToMinimapRatio]);

  const nearestIndex = useMemo(() => {
    if (mouseYRatio === null || !nodes.length) return -1;
    return nodes.reduce((best, node) =>
      Math.abs(node.topRatio - mouseYRatio) < Math.abs(nodes[best].topRatio - mouseYRatio)
        ? node.index : best, 0);
  }, [nodes, mouseYRatio]);
  const layout = useMemo(() => getPreviewRows(nodes, nearestIndex, size.height, pinnedRows),
    [nodes, nearestIndex, size.height, pinnedRows]);
  const minOffset = Math.min(0, layout[0]?.top ?? 0);
  const maxOffset = Math.max(0, (layout.at(-1)?.top ?? 0) + CARD_HEIGHT - size.height);
  const offset = Math.max(minOffset, Math.min(maxOffset, cardOffset));
  const rows = layout.filter(({ top }) => top >= offset && top + CARD_HEIGHT <= offset + size.height);
  const activeRef = hoveredCard?.refIndex ?? nodes[nearestIndex]?.refIndex;

  // Apply the requesting wheel movement after a prepend, and clamp the stored
  // offset when resizing or folding a turn shortens the list.
  useLayoutEffect(() => {
    const delta = pendingScroll.current;
    pendingScroll.current = 0;
    setCardOffset((current) => Math.max(minOffset, Math.min(maxOffset, current + delta)));
  }, [layout, minOffset, maxOffset]);

  const onWheel = useEffectEvent((event: WheelEvent) => {
    const el = scrollContainer.current;
    const target = event.target;
    if (!el || event.ctrlKey || event.defaultPrevented || !(target instanceof Element)) return;
    if (target.closest("[data-minimap-detail]")) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientHeight : 1;
    const delta = event.deltaY * unit;
    if (!delta) return;
    event.preventDefault();

    if (target.closest("[data-minimap-cards]")) {
      const next = Math.max(minOffset, Math.min(maxOffset, offset + delta));
      const loadingEarlier = delta < 0 && next === minOffset && onLoadEarlier();
      if (loadingEarlier) {
        // Carry only the part of the gesture beyond the old top into the new page.
        pendingScroll.current = Math.max(-size.height, pendingScroll.current + offset + delta - next);
      }
      if (next !== offset) {
        setCardOffset((current) => Math.max(minOffset, Math.min(maxOffset, current + delta)));
      }
      if (loadingEarlier || next !== offset) return;
    }

    // Only the track or an exhausted card edge scrolls the actual chat.
    onScrollIntent(event);
    el.scrollTop += delta;
  });

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    surface.addEventListener("wheel", onWheel, { passive: false });
    return () => surface.removeEventListener("wheel", onWheel);
  }, [visible]);

  if (!visible) return null;

  // Reserve space for the side preview before hover, so the card column never moves.
  const availableWidth = Math.max(0, size.width - CARD_GUTTER);
  const cardWidth = Math.min(200, Math.floor(availableWidth * 0.4));
  const viewportBoxTop = scrollRatio * (1 - viewportRatio) * 100;
  const viewportBoxHeight = viewportRatio * 100;
  const trackPointer = (event: React.MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setMouseYRatio((event.clientY - rect.top) / rect.height);
  };

  return (
    <div
      ref={surfaceRef}
      onMouseLeave={closePreviews}
      style={{ width: MINIMAP_WIDTH, flexShrink: 0, position: "relative" }}
    >
      <div
        onMouseDown={handleMouseDown}
        onMouseEnter={trackPointer}
        onMouseMove={trackPointer}
        style={{
          position: "absolute",
          inset: 0,
          cursor: "default",
          userSelect: "none",
          borderLeft: "1px solid var(--border)",
          background: "var(--bg-panel)",
        }}
      >
        {/* Viewport indicator */}
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: `${viewportBoxTop}%`,
            height: `${viewportBoxHeight}%`,
            background: "rgba(100,100,100,0.1)",
            borderTop: "1px solid rgba(100,100,100,0.2)",
            borderBottom: "1px solid rgba(100,100,100,0.2)",
            pointerEvents: "none",
            zIndex: 1,
          }}
        />

        {nodes.map((node) => (
          <MinimapDot key={node.refIndex} node={node} isNearest={activeRef === node.refIndex} />
        ))}

        {/* Center line */}
        <div
          style={{
            position: "absolute",
            left: "50%",
            top: 0,
            bottom: 0,
            width: 1,
            background: "var(--border)",
            transform: "translateX(-50%)",
            zIndex: 0,
          }}
        />
      </div>

      {rows.length > 0 && (
        <div
          data-minimap-cards=""
          onMouseEnter={() => setPinnedRows(layout)}
          onMouseLeave={releaseCards}
          style={{
            position: "absolute",
            insetBlock: 0,
            right: "100%",
            width: cardWidth + CARD_GUTTER,
            zIndex: 100,
            "--card-gap": `${CARD_GUTTER}px`,
            "--detail-width": `${availableWidth - cardWidth}px`,
            "--card-height": `${size.height}px`,
          } as CSSProperties}
        >
          {rows.map(({ node, top: position }) => {
            const top = position - offset;
            const { refIndex, text } = node;
            const active = activeRef === refIndex;
            const expanded = hoveredCard?.refIndex === refIndex && hoveredCard.expanded;
            return (
              <div
                key={refIndex}
                onMouseLeave={() => setHoveredCard(null)}
                style={{
                  position: "absolute",
                  top,
                  left: 0,
                  right: CARD_GUTTER,
                  height: CARD_HEIGHT,
                  zIndex: active ? 1 : 0,
                  "--card-color": getNodeColor(node.msg).border,
                  "--space-below": `${size.height - top}px`,
                } as CSSProperties}
              >
                <button
                  type="button"
                  className={`overlay-surface ${styles.card}`}
                  data-active={active || undefined}
                  onClick={() => {
                    const message = messageRefs.current[node.refIndex];
                    if (message) onJumpToMessage(message);
                  }}
                  onMouseEnter={(event) => {
                    const line = event.currentTarget.firstElementChild!;
                    const truncated = text.length > PREVIEW_LENGTH || line.scrollWidth > line.clientWidth;
                    setHoveredCard({ refIndex, expanded: truncated });
                  }}
                >
                  <span className={styles.text}>{text.slice(0, PREVIEW_LENGTH)}</span>
                </button>
                {expanded && (
                  <div className={styles.detail} data-minimap-detail="">
                    <div className={`overlay-surface ${styles.fullText}`}>
                      {text}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Hook to create a stable array of refs for messages
export function useMessageRefs(count: number): RefObject<(HTMLDivElement | null)[]> {
  const refs = useRef<(HTMLDivElement | null)[]>([]);
  refs.current = Array(count).fill(null).map((_, i) => refs.current[i] ?? null);
  return refs;
}
