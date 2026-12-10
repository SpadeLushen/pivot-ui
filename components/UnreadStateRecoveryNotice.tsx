"use client";

import { useId } from "react";
import { AlertCircle, LoaderCircle, RotateCcw, TriangleAlert } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import styles from "./UnreadStateRecoveryNotice.module.css";

const UNREAD_STATE_FILENAME = "session-unread.json";

export interface UnreadStateRecoveryNoticeProps {
  rebuilding: boolean;
  error: string | null;
  onRebuild: () => void;
}

function renderBodyWithFilename(text: string) {
  const index = text.indexOf(UNREAD_STATE_FILENAME);
  if (index === -1) return text;
  const before = text.slice(0, index);
  const after = text.slice(index + UNREAD_STATE_FILENAME.length);
  return (
    <>
      {before}
      <code className={styles.filename}>{UNREAD_STATE_FILENAME}</code>
      {after}
    </>
  );
}

export function UnreadStateRecoveryNotice({
  rebuilding,
  error,
  onRebuild,
}: UnreadStateRecoveryNoticeProps) {
  const { t } = useI18n();
  const titleId = useId();
  const bodyId = useId();
  const errorMessage = error?.trim() || null;

  return (
    <section
      className={styles.notice}
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      aria-busy={rebuilding || undefined}
    >
      <div className={styles.summary} role="status">
        <div className={styles.header}>
          <TriangleAlert size={14} strokeWidth={2} aria-hidden="true" className={styles.icon} />
          <p id={titleId} className={styles.title}>
            {t("sidebar.unreadCorruptedTitle")}
          </p>
        </div>

        <p id={bodyId} className={styles.body}>
          {renderBodyWithFilename(t("sidebar.unreadCorruptedBody"))}
        </p>
      </div>

      <div className={styles.actions}>
        <button
          type="button"
          className={styles.actionButton}
          onClick={onRebuild}
          disabled={rebuilding}
          aria-busy={rebuilding || undefined}
        >
          {rebuilding ? (
            <LoaderCircle size={13} strokeWidth={2.2} aria-hidden="true" className={styles.spinner} />
          ) : (
            <RotateCcw size={13} strokeWidth={2} aria-hidden="true" className={styles.actionIcon} />
          )}
          <span>{t(rebuilding ? "sidebar.unreadRebuilding" : "sidebar.unreadRebuildAction")}</span>
        </button>
      </div>

      {errorMessage && (
        <p className={styles.error} role="alert">
          <AlertCircle size={13} strokeWidth={2} aria-hidden="true" className={styles.errorIcon} />
          <span className={styles.errorText}>{errorMessage}</span>
        </p>
      )}
    </section>
  );
}
