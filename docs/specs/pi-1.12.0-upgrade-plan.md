# Pivot UI：Pi 1.11.0 → 1.12.0 适配计划

**本次升级包含依赖更新、Radius 设备码预填和 Google AI Ultra 回调报错适配。** 只升级依赖即可获得 `semver` 安全修复和 Bash 超时计时修复。登录改进需要 Pivot 主动接入。Provider 推荐排序是独立的展示选择，建议本次保留现有顺序。

升级前基线：Pivot 4.3.0（`master`，`6829f79`），三个直接 Pi 包的声明、npm 锁文件和本地安装均为 1.11.0。`I:\pi_git` 已从 `v1.11.0`（`968e93846b`）切到 `v1.12.0`（`145f6b3a1f`）。对比[两个标签](https://github.com/earendil-works/pi/compare/v1.11.0...v1.12.0)，Pivot 使用的八个 Pi 包中只有 `pi-ai` 和 `pi-coding-agent` 有源码变更。未发现 Pivot 调用的接口发生破坏性变化，也不需要迁移会话或配置。

## 1. 同步依赖，优先交付安全修复

- 在 `package.json` 精确升级 `@earendil-works/pi-ai`、`pi-coding-agent`、`pi-tui` 到 `1.12.0`，用 npm 同步 `package-lock.json`。核对 `pi-agent-core`、`pi-codemode`、`pi-mcp`、`pi-schema`、`pi-telemetry` 同版。
- 升级前的锁文件中 `pi-coding-agent` 使用 `semver@7.8.5`。核对升级后该包实际解析到 `7.8.6`，修复版本范围解析的 [ReDoS 漏洞](https://github.com/advisories/GHSA-rfgr-cjwv-66j6)。以依赖关系为准，不要求新版仍安装在同一层目录，不加全局 override。
- [Bash 工具](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/bash.ts#L145-L178) 从 `spawn()` 返回时开始计算耗时和剩余超时。直接使用 SDK 的退出码和耗时提示，Pivot 不另计时。上游 Radius MCP 安装文案和重载后反馈属于 CLI/TUI；Web 登录不自动写入 `mcp.json`。

## 2. Radius：打开已填好设备码的验证页

[Radius 设备码登录](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/auth/oauth/radius.ts#L263-L295) 现在可在 `device_code` 事件中同时提供普通地址 `verificationUri` 和含设备码的 `verificationUriComplete`。原有 SSE 路由只发送普通地址，单独更新依赖后用户仍需手动粘贴设备码。

1. `app/api/auth/login/[provider]/route.ts` 保留必填普通地址，单独校验并转发可选完整地址。沿用 `authUrl()` 的 HTTP(S) 限制；可选地址缺失或无效时忽略它，不中断有效的普通流程。不根据 `userCode` 拼接链接，不记录完整地址。
2. `components/ModelsConfig.tsx` 同步更新 SSE 数据类型和 `OAuthLoginState`。允许打开浏览器且有完整地址时，主按钮使用 `auth.openVerificationPage`，只在点击后打开预填页，不自动覆盖剪贴板。保留可选中的设备码和普通链接作为手动入口；预填时不再提示必须输入设备码。没有完整地址时沿用原复制和打开逻辑，尊重 `openBrowserOnConfirm`、`copyCodeOnConfirm`。其他 Provider 可能已把预填地址放在 `verificationUri` 中，不解析或改写其参数。

**验收**：Radius 选择设备码后，有预填地址时一次点击即可进入预填页；缺失或无效时仍能完成手动流程。只复制、只打开、两者都关闭的配置保持有效。切换 Provider 或取消后不再显示旧链接。浏览器登录、登录成功后的目录刷新与凭据保存保持原行为。

## 3. Google AI Ultra：区分回调输入错误和登录失败

手动粘贴回调地址时，SDK 改用 [authorizationCodeFromRedirect()](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/auth/oauth/callback-server.ts#L217-L236)。`lib/provider-login.ts` 的 `providerLoginError()` 原先能识别 `OAuth state mismatch`，却匹配不到 `State mismatch`。用户粘贴上一次的回调地址只会看到通用失败提示。

- 登录路由把 Provider ID 传给 `providerLoginError()`。对 `google-ai-ultra` 的 `State mismatch`、`Expected the full address from the browser's address bar` 和 `Missing authorization code` 按完整错误文本匹配。失败后登录流已结束，在 `lib/i18n/en.ts` 和 `zh.ts` 提示重新发起登录，粘贴新一轮的完整回调 URL。保留其他 Provider 对裸码的支持。
- 由 SDK 校验 `state` 和兑换凭据。保留明确拒绝授权的映射；无法分类的错误仍返回 `auth.loginFailed`，不透传 `error_description`、回调地址或响应正文。凭据过期后的重新登录措辞直接沿用 SDK 最新版本。

**验收**：本次完整回调可用；只粘贴代码、缺少或错用 `state`、缺少 `code` 均明确提示重新登录并粘贴新的完整地址，失败不覆盖已有凭据。自动回调和其他 Provider 的手动输入不受影响。

## 4. Provider 排序与交付

上游把原内部排序器移到公开入口 [`@earendil-works/pi-ai/providers/preferred`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/providers/preferred.ts)，顺序为 Radius、OpenRouter、其余按名称。Pivot 没有导入旧模块。该顺序表达合作方优先级，建议不改变现有列表。如果后续对齐，只在 `AddProviderPicker` 的 OAuth 和 API Key 分组内对过滤结果调用 `compareProviders()`，API Key 的 `displayName` 映射为 `name`。不改变默认模型、角色选模或搜索排名。

实施完成后在当前工作区运行一次 `npm run build`，包含类型检查、Next 构建和 `npm pack`。沿用现有外部包与运行时别名机制。`scripts/pivot-build-runtime.js` 会比对构建时和运行时的 SDK 版本，升级和回退都应配套使用对应代码、锁文件、依赖和构建产物。以上行为验收在另获测试授权后执行。
