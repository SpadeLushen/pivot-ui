"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronsUpDown, Search } from "lucide-react";
import styles from "./SubagentsSettings.module.css";
import type { SubagentsCopy } from "@/lib/i18n/subagents";

export interface SubagentModelCatalogEntry {
  provider: string;
  id: string;
  name: string;
}

interface SubagentsModelComboboxProps {
  id: string;
  value: string;
  customMode: boolean;
  disabled: boolean;
  invalid: boolean;
  models: SubagentModelCatalogEntry[];
  copy: SubagentsCopy;
  onSelectModel: (modelRef: string) => void;
  onSelectCustom: () => void;
  triggerRef?: React.RefObject<HTMLButtonElement | null>;
}

type ComboItem =
  | { type: "model"; value: string; provider: string; id: string; name: string }
  | { type: "custom"; value: "__custom__" };

export function splitModelRef(ref: string): { provider: string; id: string } {
  const text = ref.trim();
  const slash = text.indexOf("/");
  if (slash <= 0 || slash === text.length - 1) return { provider: "", id: "" };
  const provider = text.slice(0, slash).trim();
  const id = text.slice(slash + 1).trim();
  if (!provider || !id || /\s/.test(provider) || /\s/.test(id)) return { provider: "", id: "" };
  return { provider, id };
}

export function findCatalogModel(
  models: readonly SubagentModelCatalogEntry[],
  ref: string,
): SubagentModelCatalogEntry | null {
  const { provider, id } = splitModelRef(ref);
  if (!provider || !id) return null;
  return models.find((m) => m.provider === provider && m.id === id) ?? null;
}

export function SubagentsModelCombobox({
  id,
  value,
  customMode,
  disabled,
  invalid,
  models,
  copy,
  onSelectModel,
  onSelectCustom,
  triggerRef,
}: SubagentsModelComboboxProps) {
  const internalTriggerRef = useRef<HTMLButtonElement | null>(null);
  const resolvedTriggerRef = triggerRef ?? internalTriggerRef;
  const panelRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const [panelStyle, setPanelStyle] = useState<React.CSSProperties>({});

  const trimmedValue = value.trim();
  const catalogHit = useMemo(() => findCatalogModel(models, trimmedValue), [models, trimmedValue]);

  const { items, grouped } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered: ComboItem[] = [];
    const groups = new Map<string, Array<{ item: Extract<ComboItem, { type: "model" }>; flatIdx: number }>>();

    // Group by provider while keeping each provider's models together in deterministic order.
    const byProvider = new Map<string, SubagentModelCatalogEntry[]>();
    for (const m of models) {
      if (q) {
        const full = `${m.provider}/${m.id}`.toLowerCase();
        const match =
          full.includes(q) ||
          m.name.toLowerCase().includes(q) ||
          m.provider.toLowerCase().includes(q);
        if (!match) continue;
      }
      const bucket = byProvider.get(m.provider);
      if (bucket) bucket.push(m);
      else byProvider.set(m.provider, [m]);
    }

    for (const [provider, entries] of byProvider) {
      const rendered: Array<{ item: Extract<ComboItem, { type: "model" }>; flatIdx: number }> = [];
      for (const m of entries) {
        const flatIdx = filtered.length;
        const item: Extract<ComboItem, { type: "model" }> = {
          type: "model",
          value: `${m.provider}/${m.id}`,
          provider: m.provider,
          id: m.id,
          name: m.name,
        };
        filtered.push(item);
        rendered.push({ item, flatIdx });
      }
      groups.set(provider, rendered);
    }

    filtered.push({ type: "custom", value: "__custom__" });
    return { items: filtered, grouped: groups };
  }, [models, query]);

  const clampedActiveIdx = items.length === 0 ? 0 : Math.min(activeIdx, items.length - 1);

  const updatePosition = useCallback(() => {
    const trigger = resolvedTriggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const width = Math.min(Math.max(rect.width, 250), window.innerWidth - 16);
    let left = rect.left;
    if (left + width > window.innerWidth - 8) {
      left = Math.max(8, window.innerWidth - width - 8);
    }
    const spaceBelow = window.innerHeight - rect.bottom - 10;
    const spaceAbove = rect.top - 10;
    if (spaceBelow >= 190 || spaceBelow >= spaceAbove) {
      setPanelStyle({
        width: `${width}px`,
        left: `${left}px`,
        top: `${rect.bottom + 4}px`,
        bottom: "auto",
        maxHeight: `${Math.max(150, Math.min(280, spaceBelow))}px`,
      });
    } else {
      setPanelStyle({
        width: `${width}px`,
        left: `${left}px`,
        top: "auto",
        bottom: `${window.innerHeight - rect.top + 4}px`,
        maxHeight: `${Math.max(150, Math.min(280, spaceAbove))}px`,
      });
    }
  }, [resolvedTriggerRef]);

  const closePanel = useCallback(
    (returnFocus: boolean) => {
      setOpen(false);
      if (returnFocus) {
        requestAnimationFrame(() => resolvedTriggerRef.current?.focus());
      }
    },
    [resolvedTriggerRef],
  );

  const openPanel = useCallback(() => {
    if (disabled) return;
    setQuery("");
    const currentIdx = items.findIndex((it) => it.type === "model" && it.value === trimmedValue);
    setActiveIdx(currentIdx >= 0 ? currentIdx : 0);
    setOpen(true);
    requestAnimationFrame(() => {
      searchRef.current?.focus();
    });
  }, [disabled, items, trimmedValue]);

  useEffect(() => {
    if (disabled && open) setOpen(false);
  }, [disabled, open]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const onReposition = () => updatePosition();
    window.addEventListener("resize", onReposition);
    window.addEventListener("scroll", onReposition, true);
    return () => {
      window.removeEventListener("resize", onReposition);
      window.removeEventListener("scroll", onReposition, true);
    };
  }, [open, updatePosition, query]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target) || resolvedTriggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closePanel(true);
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, closePanel, resolvedTriggerRef]);

  const chooseItem = (idx: number) => {
    const chosen = items[idx];
    if (!chosen) return;
    if (chosen.type === "custom") {
      setOpen(false);
      onSelectCustom();
      return;
    }
    closePanel(true);
    onSelectModel(chosen.value);
  };

  const scrollActiveIntoView = () => {
    requestAnimationFrame(() => {
      const el = listRef.current?.querySelector(`.${styles.isActive}`);
      if (el instanceof HTMLElement) el.scrollIntoView({ block: "nearest" });
    });
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (items.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((clampedActiveIdx + 1) % items.length);
      scrollActiveIntoView();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((clampedActiveIdx - 1 + items.length) % items.length);
      scrollActiveIntoView();
    } else if (e.key === "Enter") {
      e.preventDefault();
      chooseItem(clampedActiveIdx);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closePanel(true);
    }
  };

  const renderTriggerDisplay = () => {
    if (customMode) {
      return (
        <>
          <span className={styles.comboProv}>{copy.roleModelCustom}</span>
          <span className={`${styles.comboName} ${styles.mono}`}>{trimmedValue || "provider/model-id"}</span>
        </>
      );
    }
    if (catalogHit) {
      return (
        <>
          <span className={styles.comboProv}>{catalogHit.provider}</span>
          <span className={styles.comboName}>{catalogHit.name}</span>
        </>
      );
    }
    if (trimmedValue) {
      const parts = splitModelRef(trimmedValue);
      if (parts.provider && parts.id) {
        return (
          <>
            <span className={styles.comboProv}>{parts.provider}</span>
            <span className={`${styles.comboName} ${styles.mono}`}>{parts.id}</span>
          </>
        );
      }
      return <span className={`${styles.comboName} ${styles.mono}`}>{trimmedValue}</span>;
    }
    return <span className={styles.comboPlaceholder}>{copy.roleModelInherit}</span>;
  };

  const customIdx = items.length - 1;
  const hasCustomValue = Boolean(trimmedValue && !catalogHit);
  const customSubLabel = hasCustomValue ? trimmedValue : copy.roleModelCustomHint;

  return (
    <div className={styles.combo}>
      <button
        ref={resolvedTriggerRef}
        id={id}
        type="button"
        className={styles.comboTrigger}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-invalid={invalid ? "true" : "false"}
        onClick={() => {
          if (open) closePanel(false);
          else openPanel();
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            if (!open) openPanel();
          }
        }}
      >
        <span className={styles.comboVal}>{renderTriggerDisplay()}</span>
        <span className={styles.comboCaret} aria-hidden="true">
          <ChevronsUpDown size={14} strokeWidth={2} />
        </span>
      </button>

      {open && typeof document !== "undefined" && createPortal(
        <div
          ref={panelRef}
          className={styles.comboPanel}
          style={panelStyle}
          role="listbox"
          aria-label={copy.roleModelListboxAria}
        >
          <div className={styles.comboSearchWrap}>
            <Search size={13} strokeWidth={2} className={styles.comboSearchIcon} aria-hidden="true" />
            <input
              ref={searchRef}
              type="search"
              className={styles.comboSearch}
              value={query}
              placeholder={copy.roleModelSearchPlaceholder}
              aria-label={copy.roleModelSearchPlaceholder}
              autoComplete="off"
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveIdx(0);
              }}
              onKeyDown={handleSearchKeyDown}
            />
          </div>

          <div ref={listRef} className={styles.comboList}>
            {grouped.size > 0 ? (
              Array.from(grouped.entries()).map(([provider, group]) => (
                <div key={provider}>
                  <div className={styles.comboGroupLabel}>{provider}</div>
                  {group.map(({ item, flatIdx }) => {
                    const selected = !customMode && trimmedValue === item.value;
                    const active = flatIdx === clampedActiveIdx;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        className={`${styles.comboOpt} ${active ? styles.isActive : ""}`}
                        onMouseMove={() => {
                          if (activeIdx !== flatIdx) setActiveIdx(flatIdx);
                        }}
                        onClick={() => chooseItem(flatIdx)}
                      >
                        <span className={styles.comboOptMain}>
                          <span className={styles.comboOptTitle}>{item.name}</span>
                          <span className={styles.comboOptId}>{item.value}</span>
                        </span>
                        {selected && (
                          <span className={styles.comboOptCheck} aria-hidden="true">
                            <Check size={14} strokeWidth={2.4} />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ))
            ) : (
              <div className={styles.comboEmpty}>{copy.roleModelNoMatch}</div>
            )}

            <div className={styles.comboCustomOpt}>
              <button
                type="button"
                role="option"
                aria-selected={customMode}
                className={`${styles.comboOpt} ${clampedActiveIdx === customIdx ? styles.isActive : ""}`}
                onMouseMove={() => {
                  if (activeIdx !== customIdx) setActiveIdx(customIdx);
                }}
                onClick={() => chooseItem(customIdx)}
              >
                <span className={styles.comboOptMain}>
                  <span className={styles.comboOptTitle}>{copy.roleModelCustomLabel}</span>
                  <span className={styles.comboOptId}>{customSubLabel}</span>
                </span>
                {customMode && (
                  <span className={styles.comboOptCheck} aria-hidden="true">
                    <Check size={14} strokeWidth={2.4} />
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
