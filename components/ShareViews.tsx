"use client";

import { memo, type RefObject } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  Check,
  Copy,
  ExternalLink,
  Eye,
  File as FileIcon,
  Link2,
  Loader2,
  MessageSquare,
  Paperclip,
  Pencil,
  Send,
  Share2,
  Timer,
  Trash2,
  WifiOff,
  X,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { formatBytes } from "@/lib/types";
import type {
  ShareAccess,
  ShareInfo,
  ShareMode,
  ShareSnapshot,
} from "@/lib/share-types";
import styles from "./ShareViews.module.css";

const REMARK_PLUGINS = [remarkGfm];

const SAFE_MD_COMPONENTS: Components = {
  img: () => null,
  a: ({ children }) => (
    <span className={styles.mdDisabledLink}>{children}</span>
  ),
  table: ({ children }) => (
    <div className={styles.mdTableWrap}>
      <table>{children}</table>
    </div>
  ),
};

function formatDateTime(ts: number, locale: string, withSeconds = false): string {
  if (!Number.isFinite(ts)) return "";
  return new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-US", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    ...(withSeconds ? { second: "2-digit" } : {}),
    hour12: false,
  }).format(new Date(ts));
}

const SafeMarkdown = memo(function SafeMarkdown({ text }: { text: string }) {
  return (
    <div className={styles.safeMd}>
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        components={SAFE_MD_COMPONENTS}
        urlTransform={() => ""}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});

function EmbeddedImages({ images }: { images?: string[] }) {
  if (!images || images.length === 0) return null;
  const safe = images.filter((src) => src.startsWith("data:image/"));
  if (safe.length === 0) return null;
  return (
    <div className={styles.imageGrid}>
      {safe.map((src, index) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={index} src={src} alt="" className={styles.msgImage} />
      ))}
    </div>
  );
}

function MessageFiles({ files }: { files?: string[] }) {
  if (!files || files.length === 0) return null;
  const visible = files.filter((name) => name.length > 0);
  if (visible.length === 0) return null;
  return (
    <ul className={styles.msgFileList}>
      {visible.map((name, index) => (
        <li key={`${name}-${index}`} className={styles.msgFileChip} title={name}>
          <FileIcon
            size={12}
            strokeWidth={1.8}
            className={styles.msgFileIcon}
            aria-hidden="true"
          />
          <span className={styles.msgFileName}>{name}</span>
        </li>
      ))}
    </ul>
  );
}

export function ShareButton({
  onClick,
  isMobile,
}: {
  onClick: () => void;
  isMobile: boolean;
}) {
  const { t } = useI18n();
  const label = t("share.button");
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={styles.toolbarButton}
    >
      <Share2 size={13} strokeWidth={1.8} aria-hidden="true" />
      {!isMobile && <span>{label}</span>}
    </button>
  );
}

function ShareResultBody({
  result,
  copied,
  onCopy,
  error,
  onBack,
  onClose,
}: {
  result: { url: string; prompt: string; info: ShareInfo; existing?: boolean };
  copied: "url" | "prompt" | null;
  onCopy: (field: "url" | "prompt") => void;
  error: string;
  onBack: () => void;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const isWrite = result.info.access === "write";
  return (
    <>
      <div className={styles.dialogBody}>
        <div className={styles.resultSummary}>
          <span className={styles.resultStatus}>
            {result.existing ? (
              <Link2 size={14} strokeWidth={2} aria-hidden="true" />
            ) : (
              <Check size={14} strokeWidth={2.2} aria-hidden="true" />
            )}
            {t(result.existing ? "share.result.existing" : "share.result.created")}
          </span>
          <div className={styles.linkBadges}>
            <span
              className={`${styles.accessBadge} ${isWrite ? styles.accessWrite : styles.accessRead}`}
            >
              {isWrite ? (
                <Pencil size={11} aria-hidden="true" />
              ) : (
                <Eye size={11} aria-hidden="true" />
              )}
              {t(isWrite ? "share.access.write" : "share.access.read")}
            </span>
            {result.info.idleMinutes != null && (
              <span className={styles.idleChip}>
                {t("share.idleChip", { minutes: result.info.idleMinutes })}
              </span>
            )}
            <span className={styles.expiryText}>
              {t("share.expiresAt", {
                time: formatDateTime(result.info.expiresAt, locale),
              })}
            </span>
          </div>
        </div>

        <div className={styles.copyBlock}>
          <div className={styles.copyHeader}>
            <span className={styles.fieldLabel}>{t("share.result.webUrl")}</span>
            <button
              type="button"
              onClick={() => onCopy("url")}
              className={`${styles.copyButton} ${copied === "url" ? styles.copyButtonDone : ""}`}
            >
              {copied === "url" ? (
                <Check size={12} aria-hidden="true" />
              ) : (
                <Copy size={12} aria-hidden="true" />
              )}
              {t(copied === "url" ? "general.copied" : "general.copy")}
            </button>
          </div>
          <a
            href={result.url}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.urlBox}
          >
            <span>{result.url}</span>
            <ExternalLink size={13} className={styles.urlBoxIcon} aria-hidden="true" />
          </a>
        </div>

        <div className={styles.copyBlock}>
          <div className={styles.copyHeader}>
            <span className={styles.fieldLabel}>
              {t("share.result.agentPrompt")}
            </span>
            <button
              type="button"
              onClick={() => onCopy("prompt")}
              className={`${styles.copyButton} ${copied === "prompt" ? styles.copyButtonDone : ""}`}
            >
              {copied === "prompt" ? (
                <Check size={12} aria-hidden="true" />
              ) : (
                <Copy size={12} aria-hidden="true" />
              )}
              {t(copied === "prompt" ? "general.copied" : "general.copy")}
            </button>
          </div>
          <pre className={styles.promptBox}>{result.prompt}</pre>
        </div>

        {error && (
          <div role="alert" className={styles.errorBanner}>
            <AlertTriangle size={14} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
      </div>

      <footer className={styles.dialogFooter}>
        <button
          type="button"
          onClick={onBack}
          className={styles.secondaryButton}
        >
          <ArrowLeft size={14} aria-hidden="true" />
          {t("share.back")}
        </button>
        <button
          type="button"
          onClick={onClose}
          className={styles.secondaryButton}
        >
          {t("general.close")}
        </button>
      </footer>
    </>
  );
}

export interface ShareListActions {
  copied: { id: string; field: "url" | "prompt" } | null;
  confirming: string | null;
  pending: string | null;
  error: { id: string; message: string } | null;
  onCopy: (id: string, field: "url" | "prompt") => void;
  onCancel: () => void;
  onConfirm: () => void;
}

function ShareLinksSection({
  links,
  busy,
  onEdit,
  onRevoke,
  listActions,
}: {
  links: ShareInfo[] | null;
  busy: boolean;
  onEdit: (link: ShareInfo) => void;
  onRevoke: (id: string) => void;
  listActions: ShareListActions;
}) {
  const { t, locale } = useI18n();
  const actionsDisabled = busy || listActions.pending !== null;
  const copyUrlLabel = t("share.copyUrl");
  const copyPromptLabel = t("share.copyPrompt");
  const copiedLabel = t("general.copied");
  const editLabel = t("general.edit");
  const revokeLabel = t("share.revoke");
  const confirmQuestion = t("share.confirmQuestion");
  const confirmRevokeLabel = t("share.confirmRevoke");
  const cancelLabel = t("general.cancel");

  return (
    <div className={styles.sectionDivider}>
      <div className={styles.sectionHeader}>
        <span className={styles.fieldLabel}>{t("share.activeLinks")}</span>
        {links && <span className={styles.countBadge}>{links.length}</span>}
      </div>
      {links === null ? (
        <div role="status" className={styles.emptyLinks}>{t("general.loading")}</div>
      ) : links.length === 0 ? (
        <div className={styles.emptyLinks}>{t("share.noLinks")}</div>
      ) : (
        <ul className={styles.linkList}>
          {links.map((link) => {
            const isWrite = link.access === "write";
            const isConfirming = listActions.confirming === link.id;
            const isPending = listActions.pending === link.id;
            const copiedUrl =
              listActions.copied?.id === link.id &&
              listActions.copied.field === "url";
            const copiedPrompt =
              listActions.copied?.id === link.id &&
              listActions.copied.field === "prompt";
            const rowError =
              listActions.error?.id === link.id
                ? listActions.error.message
                : "";
            const confirmQuestionId = `share-confirm-q-${link.id}`;

            return (
              <li
                key={link.id}
                aria-busy={isPending || undefined}
                className={`${styles.linkRow} ${isConfirming ? styles.linkRowConfirming : ""}`}
              >
                <div className={styles.linkMeta}>
                  <div className={styles.linkBadges}>
                    <span
                      className={`${styles.accessBadge} ${isWrite ? styles.accessWrite : styles.accessRead}`}
                    >
                      {isWrite ? (
                        <Pencil size={11} aria-hidden="true" />
                      ) : (
                        <Eye size={11} aria-hidden="true" />
                      )}
                      {t(isWrite ? "share.access.write" : "share.access.read")}
                    </span>
                    {link.idleMinutes != null && (
                      <span className={styles.idleChip}>
                        {t("share.idleChip", { minutes: link.idleMinutes })}
                      </span>
                    )}
                  </div>
                  <div className={styles.linkTimes}>
                    <span className={styles.expiryText}>
                      {t("share.createdAt", {
                        time: formatDateTime(link.createdAt, locale, true),
                      })}
                    </span>
                    <span className={styles.expiryText}>
                      {t("share.expiresAt", {
                        time: formatDateTime(link.expiresAt, locale),
                      })}
                    </span>
                  </div>
                </div>

                {isConfirming ? (
                  <div
                    role="group"
                    aria-labelledby={confirmQuestionId}
                    className={styles.linkConfirmBar}
                  >
                    <span
                      id={confirmQuestionId}
                      className={styles.confirmQuestion}
                    >
                      {confirmQuestion}
                    </span>
                    <div className={styles.confirmActions}>
                      <button
                        type="button"
                        disabled={actionsDisabled}
                        onClick={listActions.onConfirm}
                        title={confirmRevokeLabel}
                        aria-label={confirmRevokeLabel}
                        className={styles.confirmRevokeButton}
                      >
                        {isPending ? (
                          <Loader2
                            size={12}
                            className={styles.spin}
                            aria-hidden="true"
                          />
                        ) : (
                          <Trash2 size={12} aria-hidden="true" />
                        )}
                        <span>{confirmRevokeLabel}</span>
                      </button>
                      <button
                        type="button"
                        autoFocus
                        disabled={actionsDisabled}
                        onClick={listActions.onCancel}
                        title={cancelLabel}
                        aria-label={cancelLabel}
                        className={styles.cancelButton}
                      >
                        <span>{cancelLabel}</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className={styles.linkActionBar}>
                    <div className={styles.linkCopyActions}>
                      <button
                        type="button"
                        disabled={actionsDisabled}
                        onClick={() => listActions.onCopy(link.id, "url")}
                        title={copiedUrl ? copiedLabel : copyUrlLabel}
                        aria-label={
                          copiedUrl
                            ? `${copyUrlLabel} - ${copiedLabel}`
                            : copyUrlLabel
                        }
                        className={`${styles.linkActionButton} ${copiedUrl ? styles.linkActionCopied : ""}`}
                      >
                        {copiedUrl ? (
                          <Check size={12} aria-hidden="true" />
                        ) : (
                          <Link2 size={12} aria-hidden="true" />
                        )}
                        <span>{copiedUrl ? copiedLabel : copyUrlLabel}</span>
                      </button>
                      <button
                        type="button"
                        disabled={actionsDisabled}
                        onClick={() => listActions.onCopy(link.id, "prompt")}
                        title={copiedPrompt ? copiedLabel : copyPromptLabel}
                        aria-label={
                          copiedPrompt
                            ? `${copyPromptLabel} - ${copiedLabel}`
                            : copyPromptLabel
                        }
                        className={`${styles.linkActionButton} ${copiedPrompt ? styles.linkActionCopied : ""}`}
                      >
                        {copiedPrompt ? (
                          <Check size={12} aria-hidden="true" />
                        ) : (
                          <Copy size={12} aria-hidden="true" />
                        )}
                        <span>
                          {copiedPrompt ? copiedLabel : copyPromptLabel}
                        </span>
                      </button>
                    </div>
                    <div className={styles.linkManageActions}>
                      <button
                        type="button"
                        data-edit-id={link.id}
                        disabled={actionsDisabled}
                        onClick={() => onEdit(link)}
                        title={editLabel}
                        aria-label={editLabel}
                        className={styles.linkActionButton}
                      >
                        <Pencil size={12} aria-hidden="true" />
                        <span>{editLabel}</span>
                      </button>
                      <button
                        type="button"
                        data-revoke-id={link.id}
                        disabled={actionsDisabled}
                        onClick={() => onRevoke(link.id)}
                        title={revokeLabel}
                        aria-label={revokeLabel}
                        className={styles.revokeButton}
                      >
                        <Trash2 size={12} aria-hidden="true" />
                        <span>{revokeLabel}</span>
                      </button>
                    </div>
                  </div>
                )}

                {rowError && (
                  <div role="alert" className={styles.linkRowError}>
                    <AlertTriangle size={12} aria-hidden="true" />
                    <span>{rowError}</span>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

interface ShareFieldProps {
  access: ShareAccess;
  onAccess: (v: ShareAccess) => void;
  mode: ShareMode;
  onMode: (v: ShareMode) => void;
  fixed: string;
  onFixed: (v: string) => void;
  minutes: string;
  onMinutes: (v: string) => void;
  busy: boolean;
  error: string;
}

function ShareFormFields({
  access,
  onAccess,
  mode,
  onMode,
  fixed,
  onFixed,
  minutes,
  onMinutes,
  busy,
  error,
  autoFocusAccess = false,
}: ShareFieldProps & { autoFocusAccess?: boolean }) {
  const { t } = useI18n();
  return (
    <>
      <div className={styles.fieldGroup}>
        <span className={styles.fieldLabel}>{t("share.access")}</span>
        <div
          role="radiogroup"
          aria-label={t("share.access")}
          className={styles.optionGrid}
        >
          <button
            type="button"
            role="radio"
            aria-checked={access === "read"}
            autoFocus={autoFocusAccess && access === "read"}
            disabled={busy}
            onClick={() => onAccess("read")}
            className={`${styles.optionCard} ${access === "read" ? styles.optionCardSelected : ""}`}
          >
            <span className={styles.optionCardTop}>
              <Eye size={14} aria-hidden="true" />
              {t("share.access.read")}
            </span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={access === "write"}
            autoFocus={autoFocusAccess && access === "write"}
            disabled={busy}
            onClick={() => onAccess("write")}
            className={`${styles.optionCard} ${styles.optionCardWarn} ${access === "write" ? styles.optionCardSelected : ""}`}
          >
            <span className={styles.optionCardTop}>
              <Pencil size={14} aria-hidden="true" />
              {t("share.access.write")}
            </span>
            <span className={styles.riskTag}>
              <AlertTriangle size={11} aria-hidden="true" />
              {t("share.access.writeRisk")}
            </span>
          </button>
        </div>
      </div>

      <div className={styles.fieldGroup}>
        <span className={styles.fieldLabel}>{t("share.expiry")}</span>
        <div
          role="radiogroup"
          aria-label={t("share.expiry")}
          className={styles.optionGrid}
        >
          <button
            type="button"
            role="radio"
            aria-checked={mode === "fixed"}
            disabled={busy}
            onClick={() => onMode("fixed")}
            className={`${styles.optionCard} ${mode === "fixed" ? styles.optionCardSelected : ""}`}
          >
            <span className={styles.optionCardTop}>
              <CalendarClock size={14} aria-hidden="true" />
              {t("share.mode.fixed")}
            </span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={mode === "idle"}
            disabled={busy}
            onClick={() => onMode("idle")}
            className={`${styles.optionCard} ${mode === "idle" ? styles.optionCardSelected : ""}`}
          >
            <span className={styles.optionCardTop}>
              <Timer size={14} aria-hidden="true" />
              {t("share.mode.idle")}
            </span>
          </button>
        </div>
        {mode === "fixed" ? (
          <input
            type="datetime-local"
            value={fixed}
            disabled={busy}
            onChange={(e) => onFixed(e.target.value)}
            aria-label={t("share.fixedLabel")}
            className={styles.textInput}
          />
        ) : (
          <div className={styles.inputRow}>
            <input
              type="number"
              min={1}
              inputMode="numeric"
              value={minutes}
              disabled={busy}
              onChange={(e) => onMinutes(e.target.value)}
              aria-label={t("share.minutesLabel")}
              className={styles.textInput}
            />
            <span className={styles.unitLabel}>{t("share.minutesUnit")}</span>
          </div>
        )}
      </div>

      {error && (
        <div role="alert" className={styles.errorBanner}>
          <AlertTriangle size={14} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}
    </>
  );
}

function ShareCreateForm({ listPending, onSubmit, ...fields }: ShareFieldProps & {
  listPending: boolean;
  onSubmit: () => void;
}) {
  const { busy } = fields;
  const { t } = useI18n();
  return (
    <form
      className={styles.shareFormFields}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <ShareFormFields {...fields} />

      <button type="submit" disabled={busy || listPending} className={styles.primaryButton}>
        {busy ? (
          <Loader2 size={14} className={styles.spin} aria-hidden="true" />
        ) : (
          <Link2 size={14} aria-hidden="true" />
        )}
        {t(busy ? "share.creating" : "share.create")}
      </button>
    </form>
  );
}

function ShareEditTarget({ link }: { link: ShareInfo }) {
  const { t, locale } = useI18n();
  const isWrite = link.access === "write";
  return (
    <div className={styles.editTargetCard}>
      <div className={styles.linkBadges}>
        <span
          className={`${styles.accessBadge} ${isWrite ? styles.accessWrite : styles.accessRead}`}
        >
          {isWrite ? (
            <Pencil size={11} aria-hidden="true" />
          ) : (
            <Eye size={11} aria-hidden="true" />
          )}
          {t(isWrite ? "share.access.write" : "share.access.read")}
        </span>
        {link.idleMinutes != null && (
          <span className={styles.idleChip}>
            {t("share.idleChip", { minutes: link.idleMinutes })}
          </span>
        )}
      </div>
      <div className={styles.editTargetTimes}>
        <span className={styles.editTargetCreated}>
          {t("share.createdAt", {
            time: formatDateTime(link.createdAt, locale, true),
          })}
        </span>
        <span className={styles.expiryText}>
          {t("share.expiresAt", {
            time: formatDateTime(link.expiresAt, locale),
          })}
        </span>
      </div>
    </div>
  );
}

function ShareEditBody({ editing, onCancelEdit, onSubmit, ...fields }: ShareFieldProps & {
  editing: ShareInfo;
  onCancelEdit: () => void;
  onSubmit: () => void;
}) {
  const { busy } = fields;
  const { t } = useI18n();
  return (
    <form
      key={editing.id}
      className={styles.editFormShell}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <div className={styles.dialogBody}>
        <ShareEditTarget link={editing} />
        <div className={styles.shareFormFields}>
          <ShareFormFields {...fields} autoFocusAccess />
        </div>
      </div>

      <footer className={`${styles.dialogFooter} ${styles.editFooter}`}>
        <button
          type="button"
          disabled={busy}
          onClick={onCancelEdit}
          className={`${styles.secondaryButton} ${styles.editCancelButton}`}
        >
          {t("general.cancel")}
        </button>
        <button
          type="submit"
          disabled={busy}
          className={`${styles.primaryButton} ${styles.editSaveButton}`}
        >
          {busy ? (
            <Loader2 size={14} className={styles.spin} aria-hidden="true" />
          ) : (
            <Check size={14} aria-hidden="true" />
          )}
          {t(busy ? "general.saving" : "general.saveChanges")}
        </button>
      </footer>
    </form>
  );
}

export function ShareDialogView({
  title,
  links,
  editing,
  onCancelEdit,
  onEdit,
  onRevoke,
  listActions,
  onClose,
  onSubmit,
  result,
  copied,
  onCopy,
  onBack,
  ...fields
}: ShareFieldProps & {
  title: string;
  links: ShareInfo[] | null;
  editing: ShareInfo | null;
  onCancelEdit: () => void;
  onEdit: (link: ShareInfo) => void;
  onRevoke: (id: string) => void;
  listActions: ShareListActions;
  onClose: () => void;
  onSubmit: () => void;
  result: { url: string; prompt: string; info: ShareInfo; existing?: boolean } | null;
  copied: "url" | "prompt" | null;
  onCopy: (field: "url" | "prompt") => void;
  onBack: () => void;
}) {
  const { t } = useI18n();
  const isEditing = !result && editing !== null;
  const { busy, error } = fields;
  return (
    <div className={styles.dialog}>
      <header className={styles.dialogHeader}>
        <div className={styles.dialogHeadingGroup}>
          <span className={styles.dialogHeadingIcon} aria-hidden="true">
            {isEditing ? (
              <Pencil size={15} strokeWidth={2} />
            ) : (
              <Share2 size={15} strokeWidth={2} />
            )}
          </span>
          <div className={styles.dialogTitleWrap}>
            <h2 className={styles.dialogTitle}>
              {t(isEditing ? "share.editTitle" : "share.title")}
            </h2>
            {title && (
              <span className={styles.dialogSessionTitle} title={title}>
                {title}
              </span>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("general.close")}
          className={styles.iconButton}
        >
          <X size={17} aria-hidden="true" />
        </button>
      </header>

      {result ? (
        <ShareResultBody
          result={result}
          copied={copied}
          onCopy={onCopy}
          error={error}
          onBack={onBack}
          onClose={onClose}
        />
      ) : editing ? (
        <ShareEditBody
          {...fields}
          editing={editing}
          onCancelEdit={onCancelEdit}
          onSubmit={onSubmit}
        />
      ) : (
        <div className={styles.dialogBody}>
          <ShareCreateForm
            {...fields}
            listPending={links === null || listActions.pending !== null}
            onSubmit={onSubmit}
          />
          <ShareLinksSection
            links={links}
            busy={busy}
            onEdit={onEdit}
            onRevoke={onRevoke}
            listActions={listActions}
          />
        </div>
      )}
    </div>
  );
}

function SharedChatMessages({ snapshot }: { snapshot: ShareSnapshot }) {
  const { t } = useI18n();
  const isEmpty =
    snapshot.messages.length === 0 && !snapshot.partial && !snapshot.running;

  if (isEmpty) {
    return (
      <div className={styles.centerState}>
        <MessageSquare size={22} className={styles.centerStateIcon} aria-hidden="true" />
        <span>{t("share.guest.empty")}</span>
      </div>
    );
  }

  return (
    <div className={styles.guestInner}>
      {snapshot.messages.map((msg) =>
        msg.role === "user" ? (
          <article key={msg.id} className={`${styles.msgRow} ${styles.msgRowUser}`}>
            <span className={styles.msgRoleLabel}>{t("share.role.user")}</span>
            <div className={styles.userBubble}>
              {msg.text && <div className={styles.userText}>{msg.text}</div>}
              <MessageFiles files={msg.files} />
              <EmbeddedImages images={msg.images} />
            </div>
          </article>
        ) : (
          <article key={msg.id} className={`${styles.msgRow} ${styles.msgRowAssistant}`}>
            <span className={styles.msgRoleLabel}>{t("share.role.assistant")}</span>
            <div className={styles.assistantBody}>
              {msg.text && <SafeMarkdown text={msg.text} />}
              <EmbeddedImages images={msg.images} />
            </div>
          </article>
        ),
      )}

      {(snapshot.partial || snapshot.running) && (
        <article className={`${styles.msgRow} ${styles.msgRowAssistant}`} aria-live="polite">
          <span className={styles.msgRoleLabel}>{t("share.role.assistant")}</span>
          <div className={styles.assistantBody}>
            {snapshot.partial ? (
              <>
                <SafeMarkdown text={snapshot.partial} />
                {snapshot.running && (
                  <div className={styles.runningRow} style={{ marginTop: 6 }}>
                    <span className={styles.streamingDot} aria-hidden="true" />
                    <span>{t("share.guest.running")}</span>
                  </div>
                )}
              </>
            ) : (
              <div className={styles.runningRow}>
                <span className={styles.streamingDot} aria-hidden="true" />
                <span>{t("share.guest.running")}</span>
              </div>
            )}
          </div>
        </article>
      )}
    </div>
  );
}

const STATUS_CLASS: Record<
  "connecting" | "connected" | "reconnecting" | "unavailable",
  string
> = {
  connecting: styles.statusConnecting,
  connected: styles.statusConnected,
  reconnecting: styles.statusReconnecting,
  unavailable: styles.statusUnavailable,
};

export function SharedChatView({
  snapshot,
  status,
  error,
  draft,
  onDraft,
  onSend,
  sending,
  files,
  onPick,
  onRemove,
  canSend,
  scrollRef,
  onScroll,
}: {
  snapshot: ShareSnapshot | null;
  status: "connecting" | "connected" | "reconnecting" | "unavailable";
  error: string;
  draft: string;
  onDraft: (v: string) => void;
  onSend: () => void;
  sending: boolean;
  files: File[];
  onPick: () => void;
  onRemove: (index: number) => void;
  canSend: boolean;
  scrollRef: RefObject<HTMLDivElement | null>;
  onScroll: () => void;
}) {
  const { t } = useI18n();
  const isWrite = snapshot?.access === "write";
  const heading = snapshot?.title || t("share.guest.title");

  return (
    <div className={styles.guestPage}>
      <header className={styles.guestHeader}>
        <div className={styles.guestTitleWrap}>
          <Share2 size={15} strokeWidth={2} className={styles.guestTitleIcon} aria-hidden="true" />
          <h1 className={styles.guestTitle} title={heading}>
            {heading}
          </h1>
        </div>

        <div className={styles.guestBadges}>
          {snapshot && (
            <span
              className={`${styles.accessBadge} ${isWrite ? styles.accessWrite : styles.accessRead}`}
            >
              {isWrite ? (
                <Pencil size={11} aria-hidden="true" />
              ) : (
                <Eye size={11} aria-hidden="true" />
              )}
              {t(isWrite ? "share.access.write" : "share.access.read")}
            </span>
          )}
          <span
            className={`${styles.statusPill} ${STATUS_CLASS[status]}`}
            role="status"
          >
            <span className={styles.statusDot} aria-hidden="true" />
            {t(`share.status.${status}`)}
          </span>
        </div>
      </header>

      {error && snapshot && (
        <div role="alert" className={styles.guestErrorBar}>
          <AlertTriangle size={13} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <div ref={scrollRef} onScroll={onScroll} className={styles.guestScroll}>
        {snapshot ? (
          <SharedChatMessages snapshot={snapshot} />
        ) : status === "unavailable" ? (
          <div className={styles.centerState} role="alert">
            <WifiOff size={24} className={styles.centerStateIcon} aria-hidden="true" />
            <span className={styles.centerStateTitle}>
              {t("share.status.unavailable")}
            </span>
            {error && <span className={styles.centerStateError}>{error}</span>}
          </div>
        ) : (
          <div className={styles.centerState} role="status">
            <Loader2 size={22} className={`${styles.centerStateIcon} ${styles.spin}`} aria-hidden="true" />
            <span>{t(`share.status.${status}`)}</span>
            {error && <span className={styles.centerStateError}>{error}</span>}
          </div>
        )}
      </div>

      {isWrite && (
        <div className={styles.composerDock}>
          <div className={styles.composerStack}>
            {files.length > 0 && (
              <ul className={styles.pendingFileList}>
                {files.map((file, index) => {
                  const removeLabel = t("share.removeFile", { name: file.name });
                  return (
                    <li
                      key={`${file.name}-${file.size}-${file.lastModified}-${index}`}
                      className={styles.pendingFileChip}
                    >
                      <FileIcon
                        size={13}
                        strokeWidth={1.8}
                        className={styles.pendingFileIcon}
                        aria-hidden="true"
                      />
                      <span className={styles.pendingFileName} title={file.name}>
                        {file.name}
                      </span>
                      <span className={styles.pendingFileSize}>
                        {formatBytes(file.size)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onRemove(index)}
                        disabled={sending}
                        title={removeLabel}
                        aria-label={removeLabel}
                        className={styles.pendingFileRemove}
                      >
                        <X size={12} strokeWidth={2} aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className={styles.composerInner}>
              <button
                type="button"
                onClick={onPick}
                disabled={sending}
                title={t("chat.attachFile")}
                aria-label={t("chat.attachFile")}
                className={styles.attachButton}
              >
                <Paperclip size={15} strokeWidth={1.8} aria-hidden="true" />
              </button>
              <textarea
                rows={1}
                value={draft}
                onChange={(e) => onDraft(e.target.value)}
                placeholder={t("share.guest.placeholder")}
                aria-label={t("share.guest.placeholder")}
                className={styles.composerInput}
              />
              <button
                type="button"
                onClick={onSend}
                disabled={!canSend}
                className={styles.sendButton}
                aria-label={t(sending ? "share.guest.sending" : "share.guest.send")}
              >
                {sending ? (
                  <Loader2 size={14} className={styles.spin} aria-hidden="true" />
                ) : (
                  <Send size={14} aria-hidden="true" />
                )}
                <span>{t(sending ? "share.guest.sending" : "share.guest.send")}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
