"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronsUpDown, Search } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { CatalogModelType } from "@/lib/model-catalog";
import type { ProviderCatalogModel } from "@/lib/provider-catalog";
import styles from "./ModelIdCombobox.module.css";

interface ModelIdComboboxProps {
  id?: string;
  providerName: string;
  modelType: CatalogModelType;
  value: string;
  catalog: ProviderCatalogModel[];
  placeholder?: string;
  onChangeId: (value: string) => void;
  onSelectCatalogModel: (item: ProviderCatalogModel) => void;
}

type ComboItem =
  | { type: "model"; key: string; model: ProviderCatalogModel; hasDistinctName: boolean }
  | { type: "custom"; key: "__custom__" };

const TYPE_GROUP_ORDER = ["chat", "classifier", "image"];

function findSelectedCatalogItem(
  catalog: readonly ProviderCatalogModel[],
  trimmedValue: string,
  modelType: CatalogModelType,
): ProviderCatalogModel | null {
  if (!trimmedValue) return null;
  const matches = catalog.filter((item) => item.id === trimmedValue);
  if (matches.length === 0) return null;
  if (matches.length === 1) return matches[0];
  return matches.find((item) => (item.type ?? "chat") === modelType) ?? matches[0];
}

export function ModelIdCombobox({
  id,
  providerName,
  modelType,
  value,
  catalog,
  placeholder = "model-id",
  onChangeId,
  onSelectCatalogModel,
}: ModelIdComboboxProps) {
  const { t } = useI18n();
  const listboxId = useId();
  const controlRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const openerRef = useRef<"trigger" | "input">("trigger");

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const [panelStyle, setPanelStyle] = useState<React.CSSProperties>({});

  const hasCatalog = catalog.length > 0;
  const trimmedValue = value.trim();
  const selectedCatalogItem = useMemo(
    () => findSelectedCatalogItem(catalog, trimmedValue, modelType),
    [catalog, trimmedValue, modelType],
  );

  const hasMultipleTypes = useMemo(() => {
    const types = new Set<string>();
    for (const item of catalog) {
      types.add(item.type ?? "chat");
      if (types.size > 1) return true;
    }
    return false;
  }, [catalog]);

  const { items, grouped } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered: ComboItem[] = [];
    const groups = new Map<string, Array<{ item: Extract<ComboItem, { type: "model" }>; flatIdx: number }>>();
    const byGroup = new Map<string, Array<{ model: ProviderCatalogModel; sourceIdx: number }>>();
    const defaultGroup = providerName.trim();

    for (let i = 0; i < catalog.length; i++) {
      const m = catalog[i];
      if (q) {
        const match =
          m.id.toLowerCase().includes(q) ||
          (m.name ? m.name.toLowerCase().includes(q) : false) ||
          (m.type ? m.type.toLowerCase().includes(q) : false);
        if (!match) continue;
      }
      const groupKey = hasMultipleTypes ? (m.type ?? "chat") : defaultGroup;
      const bucket = byGroup.get(groupKey);
      if (bucket) bucket.push({ model: m, sourceIdx: i });
      else byGroup.set(groupKey, [{ model: m, sourceIdx: i }]);
    }

    const orderedEntries = hasMultipleTypes
      ? Array.from(byGroup.entries()).sort(([a], [b]) => {
          const ia = TYPE_GROUP_ORDER.indexOf(a);
          const ib = TYPE_GROUP_ORDER.indexOf(b);
          if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
          return a.localeCompare(b);
        })
      : Array.from(byGroup.entries());

    for (const [groupKey, entries] of orderedEntries) {
      const rendered: Array<{ item: Extract<ComboItem, { type: "model" }>; flatIdx: number }> = [];
      for (const { model: m, sourceIdx } of entries) {
        const flatIdx = filtered.length;
        const hasDistinctName = Boolean(m.name && m.name.trim() && m.name.trim() !== m.id);
        const item: Extract<ComboItem, { type: "model" }> = {
          type: "model",
          key: `${m.id}\0${m.type ?? ""}\0${sourceIdx}`,
          model: m,
          hasDistinctName,
        };
        filtered.push(item);
        rendered.push({ item, flatIdx });
      }
      groups.set(groupKey, rendered);
    }

    filtered.push({ type: "custom", key: "__custom__" });
    return { items: filtered, grouped: groups };
  }, [catalog, query, hasMultipleTypes, providerName]);

  const clampedActiveIdx = items.length === 0 ? 0 : Math.min(activeIdx, items.length - 1);

  const updatePosition = useCallback(() => {
    const anchor = controlRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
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
  }, []);

  const closePanel = useCallback((returnFocusTarget?: "trigger" | "input") => {
    setOpen(false);
    setQuery("");
    if (returnFocusTarget === "trigger") {
      requestAnimationFrame(() => toggleRef.current?.focus());
    } else if (returnFocusTarget === "input") {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, []);

  const openPanel = useCallback(
    (opener: "trigger" | "input") => {
      if (!hasCatalog) return;
      openerRef.current = opener;
      setQuery("");
      const currentIdx = selectedCatalogItem
        ? items.findIndex((it) => it.type === "model" && it.model === selectedCatalogItem)
        : -1;
      setActiveIdx(currentIdx >= 0 ? currentIdx : 0);
      setOpen(true);
      requestAnimationFrame(() => {
        searchRef.current?.focus({ preventScroll: true });
        const activeEl = listRef.current?.querySelector(`.${styles.isActive}`);
        if (activeEl instanceof HTMLElement) activeEl.scrollIntoView({ block: "nearest" });
      });
    },
    [hasCatalog, items, selectedCatalogItem],
  );

  useEffect(() => {
    if (!hasCatalog && open) {
      setOpen(false);
      setQuery("");
    }
  }, [hasCatalog, open]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const onResize = () => updatePosition();
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && panelRef.current?.contains(e.target)) return;
      updatePosition();
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, updatePosition, query]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target) || toggleRef.current?.contains(target)) return;
      setOpen(false);
      setQuery("");
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closePanel(openerRef.current);
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, closePanel]);

  const trimmedQuery = query.trim();
  const queryMatchesExactCatalogId = Boolean(
    trimmedQuery && catalog.some((item) => item.id === trimmedQuery),
  );
  const hasCustomValue = Boolean(trimmedValue && !selectedCatalogItem);
  const customSubLabel =
    trimmedQuery && !queryMatchesExactCatalogId
      ? trimmedQuery
      : hasCustomValue
        ? trimmedValue
        : null;
  const customSelected = hasCustomValue && (!trimmedQuery || trimmedQuery === trimmedValue);
  const customIdx = items.length - 1;

  const chooseItem = (idx: number) => {
    const chosen = items[idx];
    if (!chosen) return;
    if (chosen.type === "custom") {
      if (trimmedQuery && !queryMatchesExactCatalogId) {
        onChangeId(trimmedQuery);
      }
      closePanel("input");
      return;
    }
    onSelectCatalogModel(chosen.model);
    closePanel(openerRef.current);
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
      closePanel(openerRef.current);
    }
  };

  return (
    <div className={styles.combo}>
      <div
        ref={controlRef}
        className={`${styles.comboField} ${hasCatalog ? styles.hasCatalog : ""} ${open ? styles.isOpen : ""}`}
      >
        <input
          ref={inputRef}
          id={id}
          type="text"
          className={styles.comboInput}
          value={value}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => onChangeId(e.target.value)}
          onKeyDown={(e) => {
            if (hasCatalog && e.key === "ArrowDown") {
              e.preventDefault();
              if (!open) openPanel("input");
            }
          }}
        />
        {hasCatalog && (
          <button
            ref={toggleRef}
            type="button"
            className={styles.comboCaretBtn}
            aria-label={t("models.selectCatalogModel")}
            title={t("models.selectCatalogModel")}
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-controls={open ? listboxId : undefined}
            onClick={() => {
              if (open) closePanel();
              else openPanel("trigger");
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                if (!open) openPanel("trigger");
              } else if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                if (open) closePanel("trigger");
                else openPanel("trigger");
              }
            }}
          >
            <ChevronsUpDown size={14} strokeWidth={2} aria-hidden="true" />
          </button>
        )}
      </div>

      {open && typeof document !== "undefined" && createPortal(
        <div
          ref={panelRef}
          id={listboxId}
          className={styles.comboPanel}
          style={panelStyle}
          role="listbox"
          aria-label={t("models.selectCatalogModel")}
        >
          <div className={styles.comboSearchWrap}>
            <Search size={13} strokeWidth={2} className={styles.comboSearchIcon} aria-hidden="true" />
            <input
              ref={searchRef}
              type="search"
              className={styles.comboSearch}
              value={query}
              placeholder={t("models.filterCatalogModels")}
              aria-label={t("models.filterCatalogModels")}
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
              Array.from(grouped.entries()).map(([groupLabel, group]) => (
                <div key={groupLabel}>
                  {groupLabel && <div className={styles.comboGroupLabel}>{groupLabel}</div>}
                  {group.map(({ item, flatIdx }) => {
                    const selected = selectedCatalogItem === item.model;
                    const active = flatIdx === clampedActiveIdx;
                    return (
                      <button
                        key={item.key}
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
                          {item.hasDistinctName ? (
                            <>
                              <span className={styles.comboOptTitle}>{item.model.name}</span>
                              <span className={styles.comboOptId}>{item.model.id}</span>
                            </>
                          ) : (
                            <span className={`${styles.comboOptTitle} ${styles.comboOptTitleMono}`}>
                              {item.model.id}
                            </span>
                          )}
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
              <div className={styles.comboEmpty}>{t("models.noMatchingCatalogModels")}</div>
            )}

            <div className={styles.comboCustomOpt}>
              <button
                type="button"
                role="option"
                aria-selected={customSelected}
                className={`${styles.comboOpt} ${clampedActiveIdx === customIdx ? styles.isActive : ""}`}
                onMouseMove={() => {
                  if (activeIdx !== customIdx) setActiveIdx(customIdx);
                }}
                onClick={() => chooseItem(customIdx)}
              >
                <span className={styles.comboOptMain}>
                  <span className={styles.comboOptTitle}>{t("models.customModelId")}</span>
                  {customSubLabel && <span className={styles.comboOptId}>{customSubLabel}</span>}
                </span>
                {customSelected && (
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
