"use client";

import { useMemo, useRef } from "react";
import { Search, X } from "lucide-react";
import styles from "./SubagentsSettings.module.css";
import type { SubagentsCopy } from "@/lib/i18n/subagents";
import type { SubagentExtensionRow } from "./subagents-settings-model";

interface SubagentsExtensionsPaneProps {
  idPrefix: string;
  rows: SubagentExtensionRow[];
  inventoryCount: number;
  query: string;
  saving: boolean;
  copy: SubagentsCopy;
  onQueryChange: (next: string) => void;
  onToggleExtension: (id: string, checked: boolean) => void;
  onRemoveExtension: (id: string) => void;
}

export function SubagentsExtensionsPane({
  idPrefix,
  rows,
  inventoryCount,
  query,
  saving,
  copy,
  onQueryChange,
  onToggleExtension,
  onRemoveExtension,
}: SubagentsExtensionsPaneProps) {
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const selectedAvailable = useMemo(
    () => rows.filter((r) => r.selected && r.available).length,
    [rows],
  );
  const selectedUnavailable = useMemo(
    () => rows.filter((r) => r.selected && !r.available).length,
    [rows],
  );

  const summaryText =
    selectedUnavailable > 0
      ? copy.extensionsSummaryWithUnavailable(selectedAvailable, selectedUnavailable)
      : copy.extensionsSummary(selectedAvailable, inventoryCount);

  const { allowed, available } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = (row: SubagentExtensionRow) => {
      if (!q) return true;
      return (
        row.name.toLowerCase().includes(q) ||
        row.source.toLowerCase().includes(q) ||
        row.scope.toLowerCase().includes(q)
      );
    };

    const allowedRows = rows
      .filter((r) => r.selected && matches(r))
      .sort((a, b) => Number(a.available) - Number(b.available) || a.name.localeCompare(b.name));
    const availableRows = rows
      .filter((r) => !r.selected && r.available && matches(r))
      .sort((a, b) => a.name.localeCompare(b.name));

    return { allowed: allowedRows, available: availableRows };
  }, [rows, query]);

  const renderRow = (row: SubagentExtensionRow) => {
    if (!row.available) {
      return (
        <div key={row.id} className={`${styles.extRow} ${styles.isUnavailable}`} title={row.path || undefined}>
          <div className={styles.extMain}>
            <div className={styles.extNameRow}>
              <span className={styles.extName} title={row.name}>
                {row.name}
              </span>
              {row.scope && <span className={styles.pill}>{row.scope}</span>}
              <span className={`${styles.pill} ${styles.pillWarn}`}>{copy.extensionsUninstalled}</span>
            </div>
            {row.source && <span className={styles.extSource}>{row.source}</span>}
          </div>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnSm} ${styles.btnDangerGhost}`}
            disabled={saving}
            aria-label={`${copy.extensionsRemoveAria}: ${row.name}`}
            onClick={() => onRemoveExtension(row.id)}
          >
            {copy.extensionsRemove}
          </button>
        </div>
      );
    }

    return (
      <label key={row.id} className={`${styles.extRow} ${styles.isClickable}`} title={row.path || undefined}>
        <input
          type="checkbox"
          checked={row.selected}
          disabled={saving}
          onChange={(e) => onToggleExtension(row.id, e.target.checked)}
        />
        <span className={styles.extMain}>
          <span className={styles.extNameRow}>
            <span className={styles.extName} title={row.name}>
              {row.name}
            </span>
            {row.scope && <span className={styles.pill}>{row.scope}</span>}
          </span>
          {row.source && (
            <span className={styles.extSource} title={row.source}>
              {row.source}
            </span>
          )}
        </span>
      </label>
    );
  };

  return (
    <section aria-labelledby={`${idPrefix}-heading-extensions`}>
      <div className={styles.extSummary}>
        <h2 id={`${idPrefix}-heading-extensions`} className={styles.paneTitle}>
          {copy.extensionsTitle}
        </h2>
        <span className={`${styles.pill} ${styles.pillAccent}`}>{summaryText}</span>
      </div>

      <div className={styles.extSearchRow}>
        <div className={styles.searchBox}>
          <Search size={14} strokeWidth={2} className={styles.searchBoxIcon} aria-hidden="true" />
          <input
            ref={searchInputRef}
            type="search"
            value={query}
            placeholder={copy.extensionsSearchPlaceholder}
            aria-label={copy.extensionsSearchPlaceholder}
            autoComplete="off"
            onChange={(e) => onQueryChange(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className={styles.searchClear}
              aria-label={copy.extensionsClearSearchAria}
              onClick={() => {
                onQueryChange("");
                searchInputRef.current?.focus();
              }}
            >
              <X size={13} strokeWidth={2} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {rows.length === 0 ? (
        <div className={styles.emptyState}>
          <span>{copy.extensionsNoneInstalled}</span>
        </div>
      ) : allowed.length === 0 && available.length === 0 ? (
        <div className={styles.emptyState}>
          <span>{copy.extensionsNoMatch}</span>
        </div>
      ) : (
        <>
          {allowed.length > 0 && (
            <>
              <div className={`${styles.extGroupHead} ${styles.extGroupHeadFirst}`}>
                <span>{copy.extensionsAllowedGroup}</span>
                <span>{allowed.length}</span>
              </div>
              <div className={styles.extList}>{allowed.map(renderRow)}</div>
            </>
          )}

          {available.length > 0 && (
            <>
              <div className={`${styles.extGroupHead} ${allowed.length === 0 ? styles.extGroupHeadFirst : ""}`}>
                <span>{copy.extensionsAvailableGroup}</span>
                <span>{available.length}</span>
              </div>
              <div className={styles.extList}>{available.map(renderRow)}</div>
            </>
          )}
        </>
      )}
    </section>
  );
}
