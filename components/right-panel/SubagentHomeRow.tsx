"use client";

import type { KeyboardEvent } from "react";
import { Bot, LoaderCircle, Trash2 } from "lucide-react";
import type { SubagentChildItem } from "@/hooks/useSubagentChildren";

export interface SubagentHomeRowProps {
  child: SubagentChildItem;
  title: string;
  statusLabel: string;
  deleteLabel: string;
  confirmLabel: string;
  cancelLabel: string;
  confirming: boolean;
  deleting: boolean;
  deleteDisabled: boolean;
  onSelect: () => void;
  onRequestDelete: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
}

export function SubagentHomeRow({
  child,
  title,
  statusLabel,
  deleteLabel,
  confirmLabel,
  cancelLabel,
  confirming,
  deleting,
  deleteDisabled,
  onSelect,
  onRequestDelete,
  onConfirmDelete,
  onCancelDelete,
}: SubagentHomeRowProps) {
  const statusClassName = `right-panel-home-child-status${
    child.waitingForApproval
      ? " is-approval"
      : child.state === "failed"
        ? " is-error"
        : child.state === "running" || child.state === "starting"
          ? " is-running"
          : ""
  }`;

  if (confirming) {
    const handleConfirmKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        event.nativeEvent.stopImmediatePropagation();
        onCancelDelete();
      }
    };

    return (
      <div
        className="right-panel-home-child-row is-confirming"
        onKeyDown={handleConfirmKeyDown}
      >
        <div className="right-panel-home-child-confirm-label">
          <Bot size={15} strokeWidth={1.9} aria-hidden="true" className="right-panel-home-child-icon" />
          <span className="right-panel-home-child-title" title={title}>
            {title}
          </span>
        </div>
        <div className="right-panel-home-child-confirm-actions">
          <button
            type="button"
            className="right-panel-home-child-confirm-btn is-danger"
            onClick={onConfirmDelete}
            disabled={deleteDisabled}
          >
            <Trash2 size={13} strokeWidth={2} aria-hidden="true" />
            <span>{confirmLabel}</span>
          </button>
          <button
            type="button"
            className="right-panel-home-child-confirm-btn"
            onClick={onCancelDelete}
            autoFocus
          >
            {cancelLabel}
          </button>
        </div>
      </div>
    );
  }

  const mainTitle = [title, child.name, statusLabel].filter(Boolean).join(" · ");

  return (
    <div
      className={`right-panel-home-child-row${deleting ? " is-deleting" : ""}`}
      aria-busy={deleting || undefined}
    >
      <button
        type="button"
        className="right-panel-home-child-main"
        onClick={onSelect}
        disabled={deleting}
        title={mainTitle}
      >
        <Bot size={15} strokeWidth={1.9} aria-hidden="true" className="right-panel-home-child-icon" />
        <span className="right-panel-home-child-title">{title}</span>
        {(child.name || statusLabel) && (
          <span className="right-panel-home-child-meta">
            {child.name && <span className="right-panel-home-child-role">{child.name}</span>}
            {statusLabel && <span className={statusClassName}>{statusLabel}</span>}
          </span>
        )}
      </button>
      <button
        type="button"
        className="right-panel-home-child-delete"
        onClick={onRequestDelete}
        disabled={deleteDisabled || deleting}
        aria-label={deleteLabel}
        title={deleteLabel}
      >
        {deleting ? (
          <LoaderCircle size={14} strokeWidth={2.2} aria-hidden="true" className="right-panel-home-child-spinner" />
        ) : (
          <Trash2 size={14} strokeWidth={1.9} aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
