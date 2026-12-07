"use client";

import { ChevronLeft, ChevronRight, Plus, Trash2 } from "lucide-react";
import styles from "./SubagentsSettings.module.css";
import type { SubagentsCopy } from "@/lib/i18n/subagents";
import {
  SubagentsModelCombobox,
  findCatalogModel,
  type SubagentModelCatalogEntry,
} from "./SubagentsModelCombobox";
import type { SubagentRoleDraft, SubagentRoleErrors } from "./subagents-settings-model";

interface SubagentsRolesPaneProps {
  idPrefix: string;
  roles: SubagentRoleDraft[];
  editingUid: string | null;
  confirmDeleteUid: string | null;
  customModelMode: boolean;
  saving: boolean;
  showValidation: boolean;
  roleErrors: Record<string, SubagentRoleErrors>;
  models: SubagentModelCatalogEntry[];
  copy: SubagentsCopy;
  getThinkingOptions: (modelRef: string, currentLevel: string) => string[];
  getDisplayedThinkingLevel: (uid: string, modelRef: string, currentLevel: string) => string;
  getThinkingLabel: (level: string) => string;
  onAddRole: () => void;
  onOpenRole: (uid: string, focusTarget: "name" | "back") => void;
  onCloseRole: (focusUid: string | null) => void;
  onAskDelete: (uid: string | null) => void;
  onConfirmDelete: (uid: string) => void;
  onUpdateRole: (uid: string, updater: (role: SubagentRoleDraft) => SubagentRoleDraft) => void;
  onSelectCatalogModel: (uid: string, modelRef: string) => void;
  onSelectCustomModel: () => void;
  onBlurCustomModel: (uid: string) => void;
  listRef: React.RefObject<HTMLDivElement | null>;
  addBtnRef: React.RefObject<HTMLButtonElement | null>;
  backBtnRef: React.RefObject<HTMLButtonElement | null>;
  nameInputRef: React.RefObject<HTMLInputElement | null>;
  descInputRef: React.RefObject<HTMLInputElement | null>;
  modelTriggerRef: React.RefObject<HTMLButtonElement | null>;
  customModelInputRef: React.RefObject<HTMLInputElement | null>;
}

export function SubagentsRolesPane({
  idPrefix,
  roles,
  editingUid,
  confirmDeleteUid,
  customModelMode,
  saving,
  showValidation,
  roleErrors,
  models,
  copy,
  getThinkingOptions,
  getDisplayedThinkingLevel,
  getThinkingLabel,
  onAddRole,
  onOpenRole,
  onCloseRole,
  onAskDelete,
  onConfirmDelete,
  onUpdateRole,
  onSelectCatalogModel,
  onSelectCustomModel,
  onBlurCustomModel,
  listRef,
  addBtnRef,
  backBtnRef,
  nameInputRef,
  descInputRef,
  modelTriggerRef,
  customModelInputRef,
}: SubagentsRolesPaneProps) {
  const editingRole = editingUid ? roles.find((r) => r.uid === editingUid) ?? null : null;

  if (!editingRole) {
    const enabledCount = roles.filter((r) => r.enabled).length;
    const hasDisabled = enabledCount < roles.length;

    return (
      <section aria-labelledby={`${idPrefix}-heading-roles`}>
        <div className={styles.paneHead}>
          <div className={styles.paneHeadTitle}>
            <h2 id={`${idPrefix}-heading-roles`} className={styles.paneTitle}>
              {copy.rolesTitle}
            </h2>
            {hasDisabled && (
              <span className={`${styles.pill} ${styles.pillAccent}`}>
                {copy.rolesEnabledSummary(enabledCount, roles.length)}
              </span>
            )}
          </div>
          <button
            ref={addBtnRef}
            type="button"
            className={styles.btn}
            disabled={saving}
            onClick={onAddRole}
          >
            <Plus size={14} strokeWidth={2} aria-hidden="true" />
            {copy.addRole}
          </button>
        </div>

        <div ref={listRef}>
          {roles.length === 0 ? (
            <div className={styles.emptyState}>
              <span>{copy.rolesEmpty}</span>
              <button type="button" className={styles.btn} disabled={saving} onClick={onAddRole}>
                {copy.addRole}
              </button>
            </div>
          ) : (
            <div className={styles.roleList}>
              {roles.map((role) => {
                const trimmedName = role.name.trim();
                const displayName = trimmedName || copy.untitledRole;
                const hasErr = showValidation && Boolean(roleErrors[role.uid]);
                const catalogHit = findCatalogModel(models, role.model);
                const modelText = catalogHit
                  ? `${catalogHit.provider} / ${catalogHit.name}`
                  : role.model.trim() || copy.roleModelUnset;
                const shownThinking = getDisplayedThinkingLevel(role.uid, role.model, role.thinkingLevel);
                const isConfirming = confirmDeleteUid === role.uid;

                return (
                  <div
                    key={role.uid}
                    className={`${styles.roleItem} ${role.enabled ? "" : styles.roleItemDisabled}`}
                  >
                    <button
                      type="button"
                      className={styles.roleItemMain}
                      data-open-role={role.uid}
                      onClick={() => onOpenRole(role.uid, "back")}
                    >
                      <div className={styles.roleItemTop}>
                        <span className={`${styles.roleItemName} ${trimmedName ? "" : styles.isEmpty}`}>
                          {displayName}
                        </span>
                        {!role.enabled && <span className={styles.pill}>{copy.roleDisabledBadge}</span>}
                        {hasErr && <span className={styles.badgeErr}>{copy.roleIncompleteBadge}</span>}
                      </div>
                      {role.description.trim() && (
                        <div className={styles.roleItemDesc}>{role.description.trim()}</div>
                      )}
                      <div className={styles.roleItemMeta}>
                        <span className={styles.roleItemModel} title={role.model || undefined}>
                          {modelText}
                        </span>
                        <span className={styles.roleItemSep} aria-hidden="true">
                          ·
                        </span>
                        <span>{copy.roleThinkingSummary(getThinkingLabel(shownThinking))}</span>
                      </div>
                    </button>

                    <div className={styles.roleItemActions}>
                      {isConfirming ? (
                        <>
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnSm}`}
                            disabled={saving}
                            onClick={() => onAskDelete(null)}
                          >
                            {copy.cancel}
                          </button>
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnSm} ${styles.btnDanger}`}
                            disabled={saving}
                            onClick={() => onConfirmDelete(role.uid)}
                          >
                            {copy.deleteRoleConfirm}
                          </button>
                        </>
                      ) : (
                        <>
                          <input
                            type="checkbox"
                            role="switch"
                            className={`${styles.switch} ${styles.roleItemSwitch}`}
                            checked={role.enabled}
                            disabled={saving}
                            aria-label={copy.toggleRoleEnabledAria(displayName)}
                            onChange={(e) =>
                              onUpdateRole(role.uid, (r) => ({ ...r, enabled: e.target.checked }))
                            }
                          />
                          <button
                            type="button"
                            className={styles.iconBtn}
                            disabled={saving}
                            aria-label={copy.deleteRoleAria(displayName)}
                            onClick={() => onAskDelete(role.uid)}
                          >
                            <Trash2 size={14} strokeWidth={1.9} aria-hidden="true" />
                          </button>
                          <span className={styles.roleItemChev} aria-hidden="true">
                            <ChevronRight size={14} strokeWidth={2} />
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    );
  }

  const err = showValidation ? roleErrors[editingRole.uid] ?? {} : {};
  const crumbName = editingRole.name.trim() || copy.untitledRole;
  const isConfirming = confirmDeleteUid === editingRole.uid;
  const thinkingOptions = getThinkingOptions(editingRole.model, editingRole.thinkingLevel);
  const displayedThinking = getDisplayedThinkingLevel(editingRole.uid, editingRole.model, editingRole.thinkingLevel);

  return (
    <section aria-labelledby={`${idPrefix}-editor-crumb`}>
      <div className={styles.roleEditorHead}>
        <button
          ref={backBtnRef}
          type="button"
          className={styles.roleBack}
          onClick={() => onCloseRole(editingRole.uid)}
        >
          <ChevronLeft size={15} strokeWidth={2} aria-hidden="true" />
          <span className={styles.roleBackCrumb}>{copy.rolesTitle}</span>
          <span className={styles.roleBackSlash} aria-hidden="true">
            /
          </span>
          <span id={`${idPrefix}-editor-crumb`} className={styles.roleBackName}>
            {crumbName}
          </span>
        </button>

        <div className={styles.roleEditorActions}>
          {isConfirming ? (
            <>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnSm}`}
                disabled={saving}
                onClick={() => onAskDelete(null)}
              >
                {copy.cancel}
              </button>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnSm} ${styles.btnDanger}`}
                disabled={saving}
                onClick={() => onConfirmDelete(editingRole.uid)}
              >
                {copy.deleteRoleConfirm}
              </button>
            </>
          ) : (
            <>
              <input
                type="checkbox"
                role="switch"
                className={styles.switch}
                checked={editingRole.enabled}
                disabled={saving}
                aria-label={copy.toggleRoleEnabledAria(crumbName)}
                onChange={(e) =>
                  onUpdateRole(editingRole.uid, (r) => ({ ...r, enabled: e.target.checked }))
                }
              />
              <button
                type="button"
                className={`${styles.btn} ${styles.btnSm} ${styles.btnDangerGhost}`}
                disabled={saving}
                onClick={() => onAskDelete(editingRole.uid)}
              >
                <Trash2 size={13} strokeWidth={1.9} aria-hidden="true" />
                {copy.deleteRole}
              </button>
            </>
          )}
        </div>
      </div>

      <fieldset disabled={saving} className={styles.formGrid}>
        <div className={styles.field}>
          <div className={styles.fieldHead}>
            <label className={styles.fieldLabel} htmlFor={`${idPrefix}-role-name`}>
              {copy.roleNameLabel}
            </label>
            {err.name && (
              <span className={styles.fieldErr} role="alert">
                {err.name}
              </span>
            )}
          </div>
          <input
            ref={nameInputRef}
            id={`${idPrefix}-role-name`}
            type="text"
            className={`${styles.input} ${styles.mono}`}
            value={editingRole.name}
            placeholder="frontend"
            autoComplete="off"
            aria-invalid={err.name ? "true" : "false"}
            onChange={(e) => onUpdateRole(editingRole.uid, (r) => ({ ...r, name: e.target.value }))}
          />
        </div>

        <div className={styles.field}>
          <div className={styles.fieldHead}>
            <label className={styles.fieldLabel} htmlFor={`${idPrefix}-role-desc`}>
              {copy.roleDescriptionLabel}
            </label>
            {err.description && (
              <span className={styles.fieldErr} role="alert">
                {err.description}
              </span>
            )}
          </div>
          <input
            ref={descInputRef}
            id={`${idPrefix}-role-desc`}
            type="text"
            className={styles.input}
            value={editingRole.description}
            autoComplete="off"
            aria-invalid={err.description ? "true" : "false"}
            onChange={(e) => onUpdateRole(editingRole.uid, (r) => ({ ...r, description: e.target.value }))}
          />
        </div>

        <div className={styles.modelRow}>
          <div className={styles.field}>
            <div className={styles.fieldHead}>
              <label className={styles.fieldLabel} htmlFor={`${idPrefix}-role-model`}>
                {copy.roleModelPresetLabel}
              </label>
              {err.model && (
                <span className={styles.fieldErr} role="alert">
                  {err.model}
                </span>
              )}
            </div>
            <SubagentsModelCombobox
              id={`${idPrefix}-role-model`}
              triggerRef={modelTriggerRef}
              value={editingRole.model}
              customMode={customModelMode}
              disabled={saving}
              invalid={Boolean(err.model && !customModelMode)}
              models={models}
              copy={copy}
              onSelectModel={(ref) => onSelectCatalogModel(editingRole.uid, ref)}
              onSelectCustom={onSelectCustomModel}
            />
          </div>

          <div className={styles.field}>
            <div className={styles.fieldHead}>
              <label className={styles.fieldLabel} htmlFor={`${idPrefix}-role-thinking`}>
                {copy.roleThinkingLevelLabel}
              </label>
            </div>
            <select
              id={`${idPrefix}-role-thinking`}
              className={styles.select}
              value={displayedThinking}
              onChange={(e) =>
                onUpdateRole(editingRole.uid, (r) => ({ ...r, thinkingLevel: e.target.value }))
              }
            >
              {thinkingOptions.map((level) => (
                <option key={level} value={level}>
                  {getThinkingLabel(level)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {customModelMode && (
          <div className={styles.field}>
            <div className={styles.fieldHead}>
              <label className={styles.fieldLabel} htmlFor={`${idPrefix}-role-model-custom`}>
                {copy.roleModelCustomLabel}
              </label>
            </div>
            <input
              ref={customModelInputRef}
              id={`${idPrefix}-role-model-custom`}
              type="text"
              className={`${styles.input} ${styles.mono}`}
              value={editingRole.model}
              placeholder="provider/model-id"
              autoComplete="off"
              aria-invalid={err.model ? "true" : "false"}
              onChange={(e) => onUpdateRole(editingRole.uid, (r) => ({ ...r, model: e.target.value }))}
              onBlur={() => onBlurCustomModel(editingRole.uid)}
            />
          </div>
        )}

        <div className={styles.field}>
          <div className={styles.fieldHead}>
            <label className={styles.fieldLabel} htmlFor={`${idPrefix}-role-prompt`}>
              {copy.roleSystemPromptLabel}
            </label>
          </div>
          <textarea
            id={`${idPrefix}-role-prompt`}
            className={styles.textarea}
            rows={3}
            value={editingRole.appendSystemPrompt}
            onChange={(e) =>
              onUpdateRole(editingRole.uid, (r) => ({ ...r, appendSystemPrompt: e.target.value }))
            }
          />
        </div>
      </fieldset>
    </section>
  );
}
