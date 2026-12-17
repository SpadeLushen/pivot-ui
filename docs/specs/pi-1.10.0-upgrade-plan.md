# Pivot UI：Pi 1.8.0 → 1.10.0 适配计划

**一次交付 Pi 1.10.0 适配。** 包括 SDK 升级、Google AI Ultra、按配置激活的 llama.cpp、模型搜索与排序、Codemode 失败展示和工具输出结构。不需要迁移会话、重写 SSE 或接管 MCP 连接调度。

分析基线：Pivot `master`，4.0.7（`d064010`），三个直接 Pi 依赖及本地安装均为 1.8.0。上游 `I:\pi_git` 已从 `v1.8.0`（`867444aa6`）切到 `v1.10.0`（`23b38e60d`，detached HEAD）。以下记录实现与行为验收条件，验收项不代表已执行测试。

## 版本变化

[上游差异](https://github.com/earendil-works/pi/compare/v1.8.0...v1.10.0) 包含 1,879 个提交。大部分文件变动在独立应用。限定 Pivot 依赖的八个 Pi 包的 `src/` 后有 88 个文件变化，集中在 coding-agent、ai、codemode、mcp、tui；agent-core、schema、telemetry 没有源码变化。

| 版本 | 与 Pivot 有关的变化 |
|---|---|
| 1.9.0（12-09） | Codemode 新增 `api()`，工具列表移到系统提示词，默认内联预算降为 0。MCP 对无法声明的 direct 工具降级。模型增加 `rank` / `label`，引入 Google AI Ultra。 |
| 1.9.1（12-10） | 系统提示词新增 `model` 段；Radius 退役 `balanced`。修正 HTML 导出统计，改善 Windows MCP 进程树清理和 stdio 关闭超时。 |
| 1.10.0（12-11） | Codemode 按需等待命名空间，`reachesTools()` 改为返回空数组。新增 GPT-6.3 Astra，修正切模后扩展看到的模型、Qwen 与 llama.cpp 思考档位，以及 Windows 路径去重。 |

## 适配范围

### 1. 同步依赖和 Codemode 默认预算

精确升级 `package.json` 的 `@earendil-works/pi-ai`、`pi-coding-agent`、`pi-tui`，用 npm 更新 `package-lock.json`，核对 agent-core、codemode、mcp、schema、telemetry 同为 1.10.0。保持 Pivot 版本、历史 `bun.lock` 和现有打包方式不变。

`lib/tool-orchestration.ts:codemodeValues()` 的缺省值从 `3000` 改为 `0`，与新版 SDK 的 `core/settings-defaults.ts` 一致。沿用现有读取、两条保存路径和 `lib/rpc-manager.ts` 的生效判断。不批量写入 0 或清理 3000。预算 0 不会禁用 Codemode，`only` 下被隐藏的活动 direct 工具仍有声明和指南。

**验收**：均缺省时为 0；全局缺省、工作区填 3000 时保留；全局 3000、工作区填 0 时保留；改回继承值只清理对应字段。运行中的配置在空闲后生效。`lib/tool-settings-save.test.mjs:68` 仍断言旧默认值；后续获准调整测试时区分它和显式 3000 的用例。

### 2. Google AI Ultra：复用 SDK 原生登录

Pivot 作为 Pi 的 Web UI，沿用 [ModelRuntime.create](https://github.com/earendil-works/pi/blob/v1.10.0/packages/coding-agent/src/core/model-runtime.ts#L219-L234) 注册的 `google-ai-ultra`、Pi 的 OAuth 客户端和凭据存储。Models 按 SDK 能力列出登录方式和可刷新目录，不自行复制客户端参数。[上游授权说明](https://github.com/earendil-works/pi/blob/v1.10.0/packages/ai/README.md#oauth-providers) 要求独立应用单独获批，未明确说明第三方 UI 宿主是否属于 Pi。

**验收**：Models → Add Provider → Google AI Ultra plan 可见登录链接和 Google 提供的条款提示；同机回调或异机粘贴最终 URL 均由 SDK 校验。使用共享凭证时，退出登录也会影响 Pi CLI。

### 3. 保留 SDK 的按需等待，补齐执行前失败

[上游破坏性变更](https://github.com/earendil-works/pi/blob/v1.10.0/packages/coding-agent/CHANGELOG.md#1100---2026-12-11) 影响依靠解析 `codemode.reachesTools(input)` 在 `tool_call` 临时注册工具的扩展。此类扩展应在连接开始时调用 `pi.registerPendingNamespace(namespace, ready)`。Pivot 只在 `lib/pi-types.ts` 声明此字段，未用返回值推断权限。继续通过 `lib/native-mcp-runtime.ts` 为主会话和子代理提供原生扩展，不自行扫描脚本、等待全部服务器或增加第二套计时器。

命名调用和定向查询最多等 60 秒，仍受脚本截止时间和取消影响；跨命名空间搜索立即返回。含 direct 工具的服务器仍可能阻塞首个提示。名称容许大小写和标点变体，实际执行仍经 `ctx.executeTool()`；沿用工作区规则、隐藏策略和权限钩子。参数名不被模型接受的 direct 工具由 SDK 改为 codemode，保留用户配置，不强行重新声明。

**执行前失败场景**：例如脚本用 `Promise.allSettled` 调用两个未连上的 MCP 工具。若连接失败且脚本自行处理拒绝，父调用可成功，两个工具却都没进入 `ctx.executeTool()`。上游 [execute.ts](https://github.com/earendil-works/pi/blob/v1.10.0/packages/coding-agent/src/extensions/codemode/execute.ts#L565-L602) 在 `details.calls` 记录两条 `error`，ID 均可能是 `<root>/?`；`AgentSession` 的 `nestedCalls` 只记录实际进入执行管线的调用。`components/MessageView.tsx` 合并显示两类来源以避免漏报。

- `hooks/useAgentSession.ts` 已保留父工具的 `partialResult.details` 快照。在 `lib/nested-tool-state.ts` 增加仅用于 Codemode 展示的投影，供 `MessageView` 统一用于实时和历史。保留 `nestedCalls` 的真实 ID、树结构、预览和用量；仅补充有明确错误或取消状态的未执行占位项，取消不算失败。按父 ID 和快照内序号区分，不用 `/?` 去重，不把临时 ID 写入历史或计费。
- 等待中可用父快照提示进度，但 `/?` 在真实工具执行中也可能存在，不能由它推断仍在连接或重复算作子调用。快照覆盖而非累加，最终结果优先。保留数量、错误长度和预览限制。

**验收**：慢 MCP 不拖住无关脚本；定向调用成功只计一次；两个执行前失败均可见，刷新后不消失。取消不残留运行态；别名、延迟注册和子代理均不绕过禁用或授权。原生扩展关闭或被替代时不强制开启。

### 4. 模型与历史兼容

- `openai` 和 `openai-codex` 增加 `gpt-6.3-astra`，不支持 `off`。部分 Qwen Token Plan 模型重新允许关闭思考。`app/api/models/route.ts` 已调用 `getSupportedThinkingLevels()`；核对聊天、已保存偏好与子代理使用各自的有效档位，保留 `auto`，不按模型名写特例或硬编码价格。
- Radius 默认改为 `deepseek-v4.1-flash`，`balanced` 退役。保留 `lib/model-scope.ts` 的 SDK 解析和诊断。核对新会话、旧虚拟模型分支、固定角色三条路径：新建按有效默认和 scope 选择；历史保留原选择与实际响应，恢复时核对 SDK 的分支选择及可用的 `modelFallbackMessage`；固定角色缺失时明确失败。不要全局替换 `balanced` 或改写 JSONL。

### 5. 模型目录与工具详情

`label` 在聊天、Models 和角色选择器显示并参与搜索。`lib/model-search.ts` 优先匹配完整 Provider/ID，再匹配 ID、名称、前缀或子串。相同匹配级别按 `rank` 从低到高（缺省 0），稳定保留原有同级顺序。模型身份、隐藏键、scope 和默认选择不变。

Tools 的内置及扩展工具详情从运行时或静态定义读取 `outputSchema`，有值时只读展示，不改变调用参数或工具权限。

### 6. llama.cpp 按需激活

Models → Add Provider → llama.cpp，填写 Router 地址和可选 API 密钥。在线时先验证 `/models`，成功后按 Pi 原生 `api_key` 格式保存 `env.LLAMA_BASE_URL`，再刷新目录。`PI_OFFLINE` 下保存不发起自动请求。密钥不回显，切换服务器不沿用原服务器的存储密钥。

`lib/llama-runtime.ts` 通过 `piSdkModule` 调用固定版本 SDK 的内部工厂。读取 Pi 已保存地址，缺省时使用 `LLAMA_BASE_URL`。未配置时不执行原生扩展工厂；这不保证 SDK 入口不静态导入代码。主会话和子代理按同一条件装配，复用 SDK 缓存、分类器、模板思考档位以及 `/llama` 管理界面。

**验收**：未配置时无原生 Provider、命令或服务器请求；添加后可选择模型，使用 `/llama` 管理 Router，关闭后刷新目录。修改或删除在空闲边界生效；删除后若环境变量仍有效则回到环境配置。自定义同名 Provider 保持独立。

## 交付条件与回退

1. 上游 `core/model-resolver` 保留 `findInitialModel`，`core/mcp-servers` 的变更为注释；Pivot 直接加载的 `core/resolve-config-value` 和 `extensions/mcp/{config,runtime,oauth}` 未见源码变更。沿用 `lib/pi-sdk-module.ts` 和运行时别名机制，关注新增 `pi-codemode/discovery`、worker 与 QuickJS WASM 在发布包的解析。
2. 代码完成后在 Pivot 当前工作区按约定运行一次 `npm run build`，包含原有类型检查、Next 构建及 npm pack。构建不代表以上运行时场景已通过。行为验收另获授权后执行，包括 Windows 的 `cmd` / `npx` MCP 关闭与重载、切模后提示词、HTML 导出包含工具用量、预热、压缩和分支摘要。直接使用 SDK 修复，不另做进程清理、提示词拼接或导出补丁。TUI 渲染加速不等于浏览器聊天加速。
3. 回退以同一批代码和 npm 锁文件一起恢复至 1.8.0 兼容版本，不混装。缺省预算随版本恢复为 3000，显式设置保留；无需回滚用户凭证、会话或 MCP 文件。

