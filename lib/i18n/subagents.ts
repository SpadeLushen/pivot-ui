import type { Locale } from "@/lib/i18n";

export interface SubagentsCopy {
  tabLabel: string;
  navAriaLabel: string;
  loading: string;
  loadError: string;
  saveError: string;
  conflictError: string;
  retry: string;
  reload: string;
  save: string;
  saving: string;
  cancel: string;
  savedNotice: string;
  unsavedPrefix: string;
  listSeparator: string;
  generalTitle: string;
  extensionNav: string;
  sessionListTitle: string;
  globalScope: string;
  workspaceScope: string;
  descriptionRequired: string;
  nameFormat: string;
  enabledLabel: string;
  maxConcurrentLabel: string;
  decreaseMaxConcurrentAria: string;
  increaseMaxConcurrentAria: string;
  showInListLabel: string;
  showRunningOnlyLabel: string;
  listLayoutLabel: string;
  listLayoutBranch: string;
  listLayoutFlat: string;
  openTargetLabel: string;
  openTargetMain: string;
  openTargetRight: string;
  extensionsTitle: string;
  extensionsSelectPlaceholder: string;
  extensionsAdd: string;
  extensionsEmpty: string;
  extensionsNoneInstalled: string;
  extensionsAllAdded: string;
  extensionsRemoveAria: string;
  extensionsUninstalled: string;
  extensionsSearchPlaceholder: string;
  extensionsClearSearchAria: string;
  extensionsAllowedGroup: string;
  extensionsAvailableGroup: string;
  extensionsNoMatch: string;
  extensionsRemove: string;
  extensionsSummary: (selectedAvailable: number, availableTotal: number) => string;
  extensionsSummaryWithUnavailable: (selectedAvailable: number, selectedUnavailable: number) => string;
  extensionsUnavailableSource: string;
  rolesTitle: string;
  addRole: string;
  deleteRole: string;
  deleteRoleConfirm: string;
  deleteRoleAria: (name: string) => string;
  rolesEmpty: string;
  untitledRole: string;
  roleIncompleteBadge: string;
  roleDisabledBadge: string;
  toggleRoleEnabledAria: (name: string) => string;
  rolesEnabledSummary: (enabled: number, total: number) => string;
  roleModelUnset: string;
  roleThinkingSummary: (label: string) => string;
  roleNameLabel: string;
  roleDescriptionLabel: string;
  roleModelPresetLabel: string;
  roleModelInherit: string;
  roleModelCustom: string;
  roleModelCustomLabel: string;
  roleModelCustomHint: string;
  roleModelSearchPlaceholder: string;
  roleModelNoMatch: string;
  roleModelListboxAria: string;
  roleProviderLabel: string;
  roleModelIdLabel: string;
  roleThinkingLevelLabel: string;
  thinkingDefault: string;
  thinkingAuto: string;
  thinkingOff: string;
  thinkingMinimal: string;
  thinkingLow: string;
  thinkingMedium: string;
  thinkingHigh: string;
  thinkingXhigh: string;
  thinkingMax: string;
  roleSystemPromptLabel: string;
  validationMaxConcurrent: string;
  validationRoleNameRequired: string;
  validationRoleNameDuplicate: string;
  validationModelPairRequired: string;
  validationRoleSummary: (roleLabel: string, message: string) => string;
}

export const SUBAGENTS_I18N: Record<"en" | "zh", SubagentsCopy> = {
  en: {
    tabLabel: "Subagents",
    navAriaLabel: "Subagents settings sections",
    loading: "Loading...",
    loadError: "Failed to load subagents configuration",
    saveError: "Failed to save subagents configuration",
    conflictError: "Configuration changed elsewhere. Reload before saving.",
    retry: "Retry",
    reload: "Reload",
    save: "Save",
    saving: "Saving...",
    cancel: "Cancel",
    savedNotice: "Saved",
    unsavedPrefix: "Unsaved changes: ",
    listSeparator: ", ",
    generalTitle: "General",
    extensionNav: "Extensions",
    sessionListTitle: "Session list",
    globalScope: "Global",
    workspaceScope: "Workspace",
    descriptionRequired: "Enter a description",
    nameFormat: "Use 1–64 letters, digits, underscores, or hyphens",
    enabledLabel: "Enable subagents",
    maxConcurrentLabel: "Concurrent children per parent",
    decreaseMaxConcurrentAria: "Decrease concurrent children",
    increaseMaxConcurrentAria: "Increase concurrent children",
    showInListLabel: "Show in session list",
    showRunningOnlyLabel: "Show only running subagents",
    listLayoutLabel: "List layout",
    listLayoutBranch: "Children",
    listLayoutFlat: "Flat",
    openTargetLabel: "Open sessions in",
    openTargetMain: "Main",
    openTargetRight: "Right panel",
    extensionsTitle: "Extension allowlist",
    extensionsSelectPlaceholder: "Select extension",
    extensionsAdd: "Add",
    extensionsEmpty: "No extensions allowed",
    extensionsNoneInstalled: "No installed extensions",
    extensionsAllAdded: "All installed extensions added",
    extensionsRemoveAria: "Remove extension",
    extensionsUninstalled: "Unavailable",
    extensionsSearchPlaceholder: "Filter extensions",
    extensionsClearSearchAria: "Clear filter",
    extensionsAllowedGroup: "Allowed",
    extensionsAvailableGroup: "Available",
    extensionsNoMatch: "No matching extensions",
    extensionsRemove: "Remove",
    extensionsSummary: (selectedAvailable, availableTotal) => `${selectedAvailable} / ${availableTotal} allowed`,
    extensionsSummaryWithUnavailable: (selectedAvailable, selectedUnavailable) =>
      `${selectedAvailable} allowed · ${selectedUnavailable} unavailable`,
    extensionsUnavailableSource: "Uninstalled or unavailable here",
    rolesTitle: "Roles",
    addRole: "Add role",
    deleteRole: "Delete role",
    deleteRoleConfirm: "Confirm delete",
    deleteRoleAria: (name) => `Delete role ${name}`,
    rolesEmpty: "No roles configured",
    untitledRole: "Untitled role",
    roleIncompleteBadge: "Incomplete",
    roleDisabledBadge: "Disabled",
    toggleRoleEnabledAria: (name) => `Enable role ${name}`,
    rolesEnabledSummary: (enabled, total) => `${enabled} / ${total} enabled`,
    roleModelUnset: "No model",
    roleThinkingSummary: (label) => `Thinking ${label}`,
    roleNameLabel: "Name",
    roleDescriptionLabel: "Description",
    roleModelPresetLabel: "Model",
    roleModelInherit: "Select a model",
    roleModelCustom: "Custom",
    roleModelCustomLabel: "Custom model",
    roleModelCustomHint: "Enter provider/model-id",
    roleModelSearchPlaceholder: "Filter model or Provider",
    roleModelNoMatch: "No matching models",
    roleModelListboxAria: "Select model",
    roleProviderLabel: "Provider",
    roleModelIdLabel: "Model ID",
    roleThinkingLevelLabel: "Thinking level",
    thinkingDefault: "Default",
    thinkingAuto: "Auto",
    thinkingOff: "Off",
    thinkingMinimal: "Minimal",
    thinkingLow: "Low",
    thinkingMedium: "Medium",
    thinkingHigh: "High",
    thinkingXhigh: "Extra high",
    thinkingMax: "Max",
    roleSystemPromptLabel: "Append system prompt",
    validationMaxConcurrent: "Must be an integer from 1 to 16",
    validationRoleNameRequired: "Enter a name",
    validationRoleNameDuplicate: "Duplicate role name",
    validationModelPairRequired: "Use provider/model-id format",
    validationRoleSummary: (roleLabel, message) => `${roleLabel}: ${message}`,
  },
  zh: {
    tabLabel: "Subagents",
    navAriaLabel: "Subagents 设置分区",
    loading: "加载中...",
    loadError: "加载子代理配置失败",
    saveError: "保存子代理配置失败",
    conflictError: "配置已在别处更改，请重新加载后再保存。",
    retry: "重试",
    reload: "重新加载",
    save: "保存",
    saving: "保存中...",
    cancel: "取消",
    savedNotice: "已保存",
    unsavedPrefix: "未保存更改：",
    listSeparator: "、",
    generalTitle: "常规",
    extensionNav: "扩展",
    sessionListTitle: "会话列表",
    globalScope: "全局",
    workspaceScope: "工作区",
    descriptionRequired: "请填写职责",
    nameFormat: "仅支持 1–64 位字母、数字、下划线或连字符",
    enabledLabel: "启用子代理",
    maxConcurrentLabel: "每个父会话的并发上限",
    decreaseMaxConcurrentAria: "减少并发上限",
    increaseMaxConcurrentAria: "增加并发上限",
    showInListLabel: "在会话列表中显示",
    showRunningOnlyLabel: "仅显示运行中的子代理",
    listLayoutLabel: "列表布局",
    listLayoutBranch: "子会话",
    listLayoutFlat: "平级",
    openTargetLabel: "打开位置",
    openTargetMain: "主区",
    openTargetRight: "右栏",
    extensionsTitle: "扩展白名单",
    extensionsSelectPlaceholder: "选择扩展",
    extensionsAdd: "添加",
    extensionsEmpty: "未添加扩展",
    extensionsNoneInstalled: "未检测到已安装扩展",
    extensionsAllAdded: "已添加全部已安装扩展",
    extensionsRemoveAria: "移除扩展",
    extensionsUninstalled: "当前不可用",
    extensionsSearchPlaceholder: "筛选扩展",
    extensionsClearSearchAria: "清空筛选",
    extensionsAllowedGroup: "已允许",
    extensionsAvailableGroup: "可添加",
    extensionsNoMatch: "未找到匹配的扩展",
    extensionsRemove: "移除",
    extensionsSummary: (selectedAvailable, availableTotal) => `已选 ${selectedAvailable} / ${availableTotal}`,
    extensionsSummaryWithUnavailable: (selectedAvailable, selectedUnavailable) =>
      `已选 ${selectedAvailable} · 不可用 ${selectedUnavailable}`,
    extensionsUnavailableSource: "已卸载或当前不可用",
    rolesTitle: "角色",
    addRole: "新增角色",
    deleteRole: "删除角色",
    deleteRoleConfirm: "确认删除",
    deleteRoleAria: (name) => `删除角色 ${name}`,
    rolesEmpty: "暂未配置角色",
    untitledRole: "未命名角色",
    roleIncompleteBadge: "待完善",
    roleDisabledBadge: "已禁用",
    toggleRoleEnabledAria: (name) => `启用角色 ${name}`,
    rolesEnabledSummary: (enabled, total) => `已启用 ${enabled} / ${total}`,
    roleModelUnset: "未选模型",
    roleThinkingSummary: (label) => `思考 ${label}`,
    roleNameLabel: "名称",
    roleDescriptionLabel: "职责",
    roleModelPresetLabel: "模型",
    roleModelInherit: "选择模型",
    roleModelCustom: "自定义",
    roleModelCustomLabel: "自定义模型",
    roleModelCustomHint: "手动输入 provider/model-id",
    roleModelSearchPlaceholder: "筛选模型或 Provider",
    roleModelNoMatch: "无匹配模型",
    roleModelListboxAria: "选择模型",
    roleProviderLabel: "Provider",
    roleModelIdLabel: "Model ID",
    roleThinkingLevelLabel: "思考强度",
    thinkingDefault: "默认",
    thinkingAuto: "自动",
    thinkingOff: "关闭",
    thinkingMinimal: "极低",
    thinkingLow: "低",
    thinkingMedium: "中",
    thinkingHigh: "高",
    thinkingXhigh: "极高",
    thinkingMax: "最高",
    roleSystemPromptLabel: "追加系统提示",
    validationMaxConcurrent: "并发上限需为 1–16 的整数",
    validationRoleNameRequired: "请填写名称",
    validationRoleNameDuplicate: "名称与已有角色重复",
    validationModelPairRequired: "请使用 provider/model-id 格式",
    validationRoleSummary: (roleLabel, message) => `${roleLabel}：${message}`,
  },
};

export function getSubagentsCopy(locale: Locale): SubagentsCopy {
  return locale === "zh" ? SUBAGENTS_I18N.zh : SUBAGENTS_I18N.en;
}
