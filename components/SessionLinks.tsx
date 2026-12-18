"use client";

import {
  createContext, useContext, useEffect, useLayoutEffect, useRef, useState,
  type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Copy, FileText, Link2, CornerUpRight } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { copyText } from "@/lib/clipboard";
import { resolveWorkspaceRelativeHref } from "@/lib/file-links";
import { encodeFilePathForApi } from "@/lib/file-paths";

interface LinkMenu {
  origin: HTMLElement;
  x: number;
  y: number;
  text: string;
  address: string;
  open: () => void;
}

type Notify = (notice: { message: string; type: "success" | "warning" }) => void;
const ShowLinkMenu = createContext<((menu: LinkMenu) => void) | null>(null);

interface ScopeProps {
  enabled: boolean;
  cwd?: string;
  sessionId?: string;
  notify: Notify;
  children: ReactNode;
}

export function SessionLinkScope({ enabled, cwd, sessionId, notify, children }: ScopeProps) {
  const [menu, setMenu] = useState<LinkMenu | null>(null);
  useEffect(() => setMenu(null), [enabled, cwd, sessionId]);

  return (
    <ShowLinkMenu.Provider value={enabled ? setMenu : null}>
      {children}
      {enabled && menu && <LinkMenuPopup menu={menu} cwd={cwd} notify={notify} dismiss={setMenu} />}
    </ShowLinkMenu.Provider>
  );
}

// Leave pointerdown alone so the browser can select text, including across
// link boundaries. A drag can still end in a click, even on the same glyph.
export function useSessionLink(address: string, openFile?: () => void) {
  const show = useContext(ShowLinkMenu);
  const { t } = useI18n();
  const start = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  if (!show) return undefined;

  const track = (e: MouseEvent) => {
    const p = start.current;
    if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) >= 4) p.moved = true;
  };

  return {
    title: t("chat.linkHint"),
    draggable: false,
    "aria-haspopup": "menu" as const,
    onPointerDownCapture(e: MouseEvent) {
      if (e.button === 0) start.current = { x: e.clientX, y: e.clientY, moved: false };
    },
    onPointerMoveCapture: track,
    onPointerLeave: track,
    onAuxClickCapture(e: MouseEvent) {
      if (e.button === 1 && !e.ctrlKey) e.preventDefault();
    },
    onClickCapture(e: MouseEvent<HTMLElement>) {
      // A Markdown link may itself contain a file name or zoomable image.
      e.stopPropagation();
      track(e);
      const moved = start.current?.moved;
      start.current = null;
      const origin = e.currentTarget;
      const selection = window.getSelection();
      if (e.detail && (moved || (selection && !selection.isCollapsed && selection.containsNode(origin, true)))) {
        e.preventDefault();
        return;
      }
      if (e.ctrlKey) {
        if (openFile) {
          e.preventDefault();
          openFile();
        }
        return;
      }
      e.preventDefault();
      const rect = origin.getBoundingClientRect();
      show({
        origin, address,
        x: e.detail ? e.clientX : rect.left,
        y: e.detail ? e.clientY : rect.bottom,
        text: origin.innerText || origin.querySelector("img")?.alt || address,
        open: openFile ?? (() => window.open(address, "_blank", "noopener,noreferrer")),
      });
    },
  };
}

// Use selectable inline text instead of a native button while guarded.
export function SessionFileLink({ address, onClick, ...props }: {
  address: string;
  onClick: () => void;
  title: string;
  className: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const link = useSessionLink(address, onClick);
  if (!link) return <button type="button" {...props} onClick={onClick} />;
  return <span {...props} {...link} role="link" tabIndex={0} onKeyDown={event => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (event.ctrlKey) onClick();
    else event.currentTarget.click();
  }} />;
}

function LinkMenuPopup({ menu, cwd, notify, dismiss }: {
  menu: LinkMenu;
  cwd?: string;
  notify: Notify;
  dismiss: (value: null) => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const path = resolveWorkspaceRelativeHref(menu.address, cwd);
  const [verified, setVerified] = useState<{ path: string; nativePath: string } | null>(null);
  const file = verified?.path === path ? verified.nativePath : null;
  useEffect(() => {
    setVerified(null);
    if (!path) return;
    const controller = new AbortController();
    const { signal } = controller;
    void fetch(`/api/files/${encodeFilePathForApi(path)}?type=stat`, { signal, cache: "no-store" })
      .then(response => response.ok ? response.json() : null)
      .then(stat => {
        if (!signal.aborted && stat?.isFile === true && typeof stat.nativePath === "string") {
          setVerified({ path, nativePath: stat.nativePath });
        }
      })
      .catch(() => { /* An unverified file never gets a copy-path action. */ });
    return () => controller.abort();
  }, [path]);

  useLayoutEffect(() => {
    const node = ref.current!;
    const { width, height } = node.getBoundingClientRect();
    // Reserve one row near the bottom so stat cannot move actions under the pointer.
    const [first, second] = node.children;
    const extra = path && !file
      ? second.getBoundingClientRect().top - first.getBoundingClientRect().top
      : 0;
    node.style.left = `${Math.max(8, Math.min(menu.x, window.innerWidth - 8 - width))}px`;
    node.style.top = `${Math.max(8, Math.min(menu.y + 4, window.innerHeight - 8 - height - extra))}px`;
  }, [menu, path, file, t]);

  useLayoutEffect(() => {
    ref.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [menu]);

  useEffect(() => {
    const outside = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) dismiss(null);
    };
    const close = () => dismiss(null);
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && event.target.contains(menu.origin)) close();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [dismiss, menu]);

  const closeMenu = () => {
    dismiss(null);
    menu.origin.focus({ preventScroll: true });
  };
  const copy = (value: string) => {
    closeMenu();
    void copyText(value).then(
      () => notify({ message: t("general.copied"), type: "success" }),
      () => notify({ message: t("chat.linkCopyFailed"), type: "warning" }),
    );
  };
  const navigate = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End", "Escape"].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") return closeMenu();
    const items = Array.from(event.currentTarget.querySelectorAll("button"));
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
      : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  };

  return createPortal(
    <div className="session-link-menu" ref={ref} role="menu" aria-label={menu.text} onKeyDown={navigate}>
      <button type="button" role="menuitem" onClick={() => { closeMenu(); menu.open(); }}>
        <CornerUpRight size={14} />{t("chat.linkOpen")}
      </button>
      <button type="button" role="menuitem" onClick={() => copy(menu.text)}>
        <Copy size={14} />{t("chat.copyLinkText")}
      </button>
      <button type="button" role="menuitem" onClick={() => copy(menu.address)}>
        <Link2 size={14} />{t("chat.copyLinkAddress")}
      </button>
      {file && (
        <button type="button" role="menuitem" onClick={() => copy(file)}>
          <FileText size={14} />{t("chat.copyFilePath")}
        </button>
      )}
    </div>,
    document.body,
  );
}
