"use client";

import { ArrowLeft, ArrowRightLeft, Bot } from "lucide-react";
import { useRef, useState } from "react";
import { ChatWindow } from "../ChatWindow";
import { MessageSearchButton } from "../ChatMessageSearch";
import { useI18n } from "@/lib/i18n";
import { sessionTitle } from "@/lib/session-display";
import { subagentStatusKey, type SubagentChildItem } from "@/hooks/useSubagentChildren";
import type { SessionInfo } from "@/lib/types";

interface Props {
  childId: string;
  parentId: string;
  child: SubagentChildItem | null;
  fallbackInfo?: SessionInfo | null;
  loading: boolean;
  loadError?: boolean;
  onRetryLoad?: () => void;
  isSameAsMain: boolean;
  onBackHome: () => void;
  onMoveChildHere?: (parentId: string) => void;
  onOpenFile: (filePath: string, fileName: string) => void;
  onSessionNameChange?: (sessionId: string, name: string | undefined) => void;
  onAgentEnd?: () => void;
}

export function SubagentDetailView({
  childId,
  parentId,
  child,
  fallbackInfo,
  loading,
  loadError = false,
  onRetryLoad,
  isSameAsMain,
  onBackHome,
  onMoveChildHere,
  onOpenFile,
  onSessionNameChange,
  onAgentEnd,
}: Props) {
  const { t } = useI18n();
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const [searchChildId, setSearchChildId] = useState<string | null>(null);
  const searchOpen = searchChildId === childId;
  const info = child?.info ?? fallbackInfo ?? null;
  const title = info ? sessionTitle(info) : childId;
  const role = child?.name ?? info?.subagent?.name ?? null;
  const statusLabel = child ? t(subagentStatusKey(child)) : null;

  return (
    <div className="right-panel-subagent-detail">
      <div className="right-panel-subagent-header">
        <button
          type="button"
          className="right-panel-action"
          onClick={onBackHome}
          title={t("panel.home")}
          aria-label={t("panel.home")}
        >
          <ArrowLeft size={15} aria-hidden="true" />
        </button>
        <span className="right-panel-subagent-title-group">
          <Bot size={14} strokeWidth={1.9} aria-hidden="true" className="right-panel-subagent-icon" />
          <span className="right-panel-subagent-title" title={title}>
            {title}
          </span>
          {role && <span className="right-panel-subagent-role">{role}</span>}
        </span>
        {info && !isSameAsMain && (
          <MessageSearchButton embedded triggerRef={searchTriggerRef} open={searchOpen}
            onClick={() => setSearchChildId(searchOpen ? null : childId)} />
        )}
        {statusLabel && (
          <span
            className={`right-panel-subagent-status${child?.waitingForApproval ? " is-approval" : child?.state === "failed" ? " is-error" : child?.state === "running" || child?.state === "starting" ? " is-running" : ""}`}
          >
            {statusLabel}
          </span>
        )}
      </div>

      {isSameAsMain ? (
        <div className="right-panel-subagent-placeholder">
          <span>{t("panel.child.openInMain")}</span>
          {onMoveChildHere && (
            <button
              type="button"
              className="right-panel-subagent-move-button"
              onClick={() => onMoveChildHere(parentId)}
            >
              <ArrowRightLeft size={14} aria-hidden="true" />
              <span>{t("panel.child.returnParentViewHere")}</span>
            </button>
          )}
        </div>
      ) : info ? (
        <div className="right-panel-subagent-chat">
          <ChatWindow
            key={childId}
            embedded
            session={info}
            messageSearch={searchOpen ? {
              triggerRef: searchTriggerRef, close: () => setSearchChildId(null),
            } : undefined}
            newSessionCwd={null}
            newSessionDraftRoot={null}
            onOpenFile={(path) => onOpenFile(path, path.split(/[\\/]/).pop() || path)}
            onSessionNameChange={onSessionNameChange}
            onAgentEnd={onAgentEnd}
          />
        </div>
      ) : (
        <div className="right-panel-subagent-placeholder">
          {loading ? (
            <span role="status">{t("general.loading")}</span>
          ) : loadError ? (
            <>
              <span role="alert">{t("panel.child.loadFailed")}</span>
              {onRetryLoad && (
                <button
                  type="button"
                  className="right-panel-subagent-move-button"
                  onClick={onRetryLoad}
                >
                  <span>{t("app.retryRestoreSession")}</span>
                </button>
              )}
            </>
          ) : (
            <span>{t("panel.child.notFound")}</span>
          )}
        </div>
      )}
    </div>
  );
}
