"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Search, X } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { messagePreview, searchableMessageText } from "@/lib/session-search-text";
import type { AgentMessage } from "@/lib/types";
import styles from "./ChatMessageSearch.module.css";

export interface MessageSearchControl {
  triggerRef: RefObject<HTMLButtonElement | null>;
  close: () => void;
}

export interface SearchRow {
  key: string;
  rowIndex: number;
  processGroupId?: string;
  message: Partial<AgentMessage>;
}

export function MessageSearchButton({ triggerRef, open, onClick, embedded }: {
  triggerRef: MessageSearchControl["triggerRef"];
  open: boolean;
  onClick: () => void;
  embedded?: boolean;
}) {
  const { t } = useI18n();
  return (
    <button type="button" ref={triggerRef} className={embedded ? "right-panel-action" : styles.trigger}
      title={t("chat.searchMessages")} aria-label={t("chat.searchMessages")}
      aria-expanded={open} onClick={onClick}>
      <Search size={embedded ? 15 : 13} strokeWidth={1.8} aria-hidden="true" />
      {!embedded && <span>{t("general.search")}</span>}
    </button>
  );
}

function searchRows(rows: SearchRow[], phrase: string) {
  if (!phrase) return [];
  return rows.flatMap((row) => {
    const { role, content } = row.message;
    const preview = messagePreview(searchableMessageText(content, role === "user"), phrase, 16);
    return preview ? [{ row, preview }] : [];
  }).reverse();
}

export function ChatMessageSearch({ control, rows, hour12, onJump }: {
  control?: MessageSearchControl;
  rows: SearchRow[];
  hour12: boolean;
  onJump: (row: SearchRow, phrase: string) => void;
}) {
  const { t } = useI18n();
  const panel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const selected = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const phrase = query.trim().toLowerCase();
  const results = useMemo(() => searchRows(rows, phrase), [rows, phrase]);
  const current = Math.min(index, results.length - 1);
  const open = Boolean(control);
  const time = useMemo(() => new Intl.DateTimeFormat(undefined, {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12,
  }), [hour12]);

  useLayoutEffect(() => {
    if (!open) return;
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, [open]);

  useLayoutEffect(() => {
    selected.current?.scrollIntoView({ block: "nearest" });
  }, [open, current, phrase]);

  useEffect(() => {
    if (!control) return;
    const dismiss = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && !panel.current?.contains(target) &&
          !control.triggerRef.current?.contains(target)) control.close();
    };
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("focusin", dismiss);
    };
  }, [control]);
  if (!control) return null;

  const close = () => {
    control.close();
    control.triggerRef.current?.focus({ preventScroll: true });
  };
  const choose = (position: number) => {
    setIndex(position);
    onJump(results[position].row, phrase);
    close();
  };
  const label = t("chat.searchMessages");
  return (
    <div ref={panel} className={styles.panel} role="search" aria-label={label}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          close();
        } else if (event.target === input.current && results.length) {
          if (event.key === "Enter") {
            event.preventDefault();
            choose(current);
          } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setIndex((current + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length);
          }
        }
      }}>
      <div className={styles.bar}>
        <Search size={16} aria-hidden="true" />
        <input type="text" role="combobox" aria-autocomplete="list" aria-label={label}
          aria-expanded={results.length > 0} aria-controls={results.length ? listId : undefined}
          aria-activedescendant={current >= 0 ? `${listId}-${current}` : undefined}
          placeholder={label} autoComplete="off" spellCheck={false}
          ref={input} value={query} onChange={(event) => { setQuery(event.target.value); setIndex(0); }} />
        {results.length > 0 && <span className={styles.count} role="status">{results.length}</span>}
        <button type="button" className={styles.close} onClick={close} aria-label={t("general.close")}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      {phrase && !results.length && <div className={styles.empty} role="status">{t("general.noResults")}</div>}
      {results.length > 0 && (
        <div id={listId} className={styles.results} role="listbox" aria-label={label}>
          {results.map(({ row, preview }, i) => (
            <button type="button" role="option" tabIndex={-1} key={row.key} id={`${listId}-${i}`}
              ref={i === current ? selected : undefined} aria-selected={i === current}
              className={styles.result} onClick={() => choose(i)}>
              <span className={styles.meta}>
                <span>{t(row.message.role === "user" ? "session.user" : "session.assistant")}</span>
                {row.message.timestamp ? <time>{time.format(row.message.timestamp)}</time> : null}
              </span>
              <span className={styles.preview}>
                {preview.before}<mark>{preview.match}</mark>{preview.after}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
