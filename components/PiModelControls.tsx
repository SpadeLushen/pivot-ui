"use client";

import type { FormEvent } from "react";
import { Search } from "lucide-react";
import styles from "./PiModelControls.module.css";

export interface ModelSearchProps {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  autoFocus?: boolean;
}

export function ModelSearch({
  value,
  onChange,
  placeholder,
  autoFocus,
}: ModelSearchProps) {
  return (
    <div className={styles.searchRoot}>
      <div className={styles.searchBox}>
        <Search size={13} strokeWidth={2} className={styles.searchIcon} aria-hidden="true" />
        <input
          type="search"
          className={styles.searchInput}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && value) {
              e.preventDefault();
              e.stopPropagation();
              onChange("");
            }
          }}
          placeholder={placeholder}
          aria-label={placeholder}
          autoFocus={autoFocus}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="search"
        />
      </div>
    </div>
  );
}

export interface ModelLabelProps {
  label: string;
}

export function ModelLabel({ label }: ModelLabelProps) {
  return (
    <span className={styles.modelLabel} title={label}>
      <span className={styles.modelLabelText}>{label}</span>
    </span>
  );
}

export interface LlamaServerFormProps {
  url: string;
  apiKey: string;
  onUrl: (v: string) => void;
  onKey: (v: string) => void;
  onSave: () => void;
  onRemove?: () => void;
  busy: boolean;
  error: string;
  canSave: boolean;
  urlLabel: string;
  keyLabel: string;
  saveLabel: string;
  removeLabel: string;
}

export function LlamaServerForm({
  url,
  apiKey,
  onUrl,
  onKey,
  onSave,
  onRemove,
  busy,
  error,
  canSave,
  urlLabel,
  keyLabel,
  saveLabel,
  removeLabel,
}: LlamaServerFormProps) {
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!busy && canSave) {
      onSave();
    }
  };

  return (
    <form className={styles.form} onSubmit={handleSubmit} noValidate>
      <label className={styles.field}>
        <span className={styles.fieldLabel}>{urlLabel}</span>
        <input
          type="url"
          inputMode="url"
          className={styles.input}
          value={url}
          onChange={(e) => onUrl(e.target.value)}
          placeholder="http://127.0.0.1:9931"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="next"
          disabled={busy}
        />
      </label>

      <label className={styles.field}>
        <span className={styles.fieldLabel}>{keyLabel}</span>
        <input
          type="password"
          className={styles.input}
          value={apiKey}
          onChange={(e) => onKey(e.target.value)}
          autoComplete="new-password"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="done"
          disabled={busy}
        />
      </label>

      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}

      <div className={styles.actions}>
        <button
          type="submit"
          className={styles.saveButton}
          disabled={busy || !canSave}
          aria-busy={busy || undefined}
        >
          {saveLabel}
        </button>

        {onRemove && (
          <button
            type="button"
            className={styles.removeButton}
            onClick={onRemove}
            disabled={busy}
          >
            {removeLabel}
          </button>
        )}
      </div>
    </form>
  );
}
