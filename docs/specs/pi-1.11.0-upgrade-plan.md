# Pivot UI：Pi 1.10.0 → 1.11.0 适配计划

**升级到 Pi 1.11.0 时自动将 `pivot-models.json` 迁入 `models.json`。** 迁移与 SDK 一起交付，无需用户打开 Models、确认或保存。迁移成功后只有原生配置，不保留双写、旧 CLI 兼容模式或自定义模型注册层。同时修正文件补全和默认模型选择，接入运行时释放。

基线：Pivot 4.2.1（`master`，`9ae789e`，含工作区中的子代理改动），`package.json`、npm 锁文件和本地三个直接 Pi 包均为 1.10.0。`I:\pi_git` 已从 `v1.10.0`（`23b38e60d3`）切到 `v1.11.0`（`968e93846b`）。依据为[两个标签的差异](https://github.com/earendil-works/pi/compare/v1.10.0...v1.11.0)及 Pivot 实际调用点。以下是实施与验收计划。

## 一、兼容升级：同一批交付

### 1. 同步依赖

精确升级 `@earendil-works/pi-ai`、`pi-coding-agent`、`pi-tui` 至 `1.11.0`，用 npm 更新 `package-lock.json`，核对 `pi-agent-core`、`pi-codemode`、`pi-mcp`、`pi-schema`、`pi-telemetry` 同版。沿用 `next.config.ts` 的外部包配置和打包别名机制。Pivot 未使用 [TUI 唯一列出的破坏性变更](https://github.com/earendil-works/pi/blob/v1.11.0/packages/tui/CHANGELOG.md#1110---2026-12-21) `Spacer.render()`，不需要为只读数组加兼容层。

### 2. 自动合并配置，统一由 SDK 加载三类模型

[Pi 1.11 的模型规则](https://github.com/earendil-works/pi/blob/v1.11.0/packages/coding-agent/docs/models.md#declare-decision-and-image-models)允许同一 Provider 下 chat、classifier、image 共用 ID。例：`local/gemma4` 同时提供聊天和分类。现在 `assertSdkChatConfiguration()` 会拒绝整个文件；仅删除检查又会让 `configuredModelRefs()` 将同名 chat 排除，保存时 `splitModelConfiguration()` 还会把原生定义移走。读、写、目录和运行时必须一起改。

- **存储**：`lib/model-config-store.ts` 只在首次迁移时读取旧文件（见第三节）。`/api/models-config`、草稿测试和后续保存统一读写原生格式，保留未知字段、锁和原子替换。删除 `splitModelConfiguration()`，移除 `lib/model-catalog-refresh.ts` 对旧文件的常规监听。
- **加载**：移除 `assertSdkChatConfiguration()` 和 `lib/typed-model-runtime.ts` 的注册、清理、重载逻辑，包括 `lib/model-runtime.ts`、`lib/subagents/profile.ts` 和 `lib/rpc-manager.ts` 的调用点。由 SDK 按类型合并模型、选择 Provider 专属实现或内置 API。保留子代理自定义思考档位、原生扩展和空闲重载，`beforeSessionStart` 仍用于判断扩展是否已绑定。
- **目录与表单**：`lib/model-catalog.ts`、`app/api/models/route.ts` 去掉按非聊天 ID 排除 chat 的逻辑，保留 `customChat` 供角色思考档位使用。`lib/typed-model-config.ts`、`lib/provider-catalog.ts`、`components/ModelsConfig.tsx` 与草稿测试共用原生校验：classifier 必填正数 `contextWindow`，不能只显示占位值；image 的 `output` 缺省为 `["image"]`，显式填写必须含 `image`。新非聊天定义自带 API，地址可取 Provider；替换同类型同 ID 时允许沿用原 API 和地址。内置 API 不能错配类型，保留扩展实现。模型定义若填写 `cost`，须补齐 `input`、`output`、`cacheRead`、`cacheWrite` 四项；覆盖项允许只改一个价格，不给其他项填零。保留 `modelOverrides`、`classifierModelOverrides`、`imageModelOverrides` 和手写 `compat`。移除中英文 `models.typedConfigNotice` 中一律分储的过时说明。

**验收**：同 ID 的 chat 仍可在聊天和角色中选择，分类和图像只在相应目录出现。已有原生配置及从 v1/v2 自动迁入的配置均可打开、保存、重载并用于主会话与子代理；修改一种类型不会覆盖另一种。OpenRouter 刷新后不复活已移除的模型；草稿与已保存配置按相同类型路由，图像 Test 仍不触发付费生成。

### 3. 文件补全只把 `@` 当触发符

[上游路径变化](https://github.com/earendil-works/pi/issues/12758)使 `read`、`write` 等工具按字面处理 `@`。`lib/file-fuzzy.ts` 统一处理 `buildAtInsertText()` 和 `buildAtMentionText()`，覆盖 `components/ChatInput.tsx` 和 `components/AppShell.tsx` 的文件树入口。选中 `src/a.ts` 后插入 `src/a.ts `，真实的 `@types/global.d.ts` 保留一个 `@`；含空白的路径加引号，保留全角空格。避免开头的 `!date` 被解释成命令，写成 `./!date`。

**验收**：选中目录后仍能继续补全。用输入框内的替换区间跟踪目录，不再靠文本里的 `@` 重开菜单；确认时检查当前光标与内容，离开区间或切换工作区后丢弃旧结果。键盘、点击和文件树插入一致。不要在发送时全局去掉 `@`，也不改历史、手写文本或附件。

### 4. 让账号推荐只影响尚未决定的默认值

**Pi 新增的能力**：1.10 按 Provider 的内置默认表选模型。1.11 在轮到某个 Provider 时，先询问可选的 `getDefaultModelId()`，推荐项可用才采用，否则再试该 Provider 的内置默认。所有 Provider 都没有合适的默认项时才取首个可用模型。Provider 顺序仍有意义，后面的推荐不会抢走前面已选中的默认项。内置接入者是 [Radius](https://github.com/earendil-works/pi/blob/v1.11.0/packages/ai/src/providers/radius.ts#L64-L99)，从本次认证成功的网关目录取 `config.defaultModel`，不从磁盘还原上个账号的推荐。

[新版解析器](https://github.com/earendil-works/pi/blob/v1.11.0/packages/coding-agent/src/core/model-resolver.ts#L535-L649) 会先尝试恢复分支模型、已保存默认。若本地缺失，在线且 Provider 配有认证、推荐和刷新能力时，可先刷新目录再找原 ID。恢复、默认和自动发现共享 5 秒超时，每个符合条件的 Provider 最多尝试一次。`PI_OFFLINE` 跳过发现。模型选择不改变已保存偏好，也不根据每条消息自动切换。

**Pivot 的处理顺序**：

1. `app/api/models/route.ts` 和 `lib/model-scope.ts` 保持预览和普通列表读取不为推荐额外联网。可见的已保存默认优先，其次是有效 `enabledModels` 的 SDK 顺序。其余为自动候选，按本地快照展示，不能把排序后的第一项当作用户选择。列表需区分已确定的选择和暂定候选，包括空目录。
2. 现在 `hooks/useAgentSession.ts` 的 `ensureNewSession()` 混发手选与自动默认；`app/api/agent/new/route.ts` 先创建会话再 `set_model`，会把新推荐覆盖为旧候选。改为手选和已确定的范围内选择直接传给 `startRpcSession` 的 `requestedModel`；未确定时由创建会话的 SDK 解析一次，不追加旧候选。继续尊重有效范围，固定角色和手选不可用时明确报错。
3. 预热、斜杠命令发现和首发共用同一会话。把实际选中的 Provider、模型和支持的思考档位返回客户端，若目录已更新，同步刷新列表。只在仍处于自动选择时更新显示，保留用户手选和 `auto`；迟到的结果不能覆盖后续选择。对实际发生的发现失败、恢复失败和回退显示脱敏提示，不把推荐写成用户默认。

**验收**：只配置 Radius、多个 Provider 同时可用、已保存默认和角色固定、旧模型在刷新后重新出现、推荐不可用、离线和切换账号。输入框、预热和首发使用同一选择。Google AI Ultra 的内置默认单独从 `gemini-4-hydrogen` 改为 `gemini-helium`；Claude Opus/Sonnet 5.6 和 Gemini 的思考档位取自 SDK，不按新价格重算历史。

### 5. 由创建者释放 ModelRuntime

Pivot 自己管理会话，[`AgentSession.dispose()`](https://github.com/earendil-works/pi/blob/v1.11.0/packages/coding-agent/src/core/agent-session.ts#L1532-L1553) 不会释放模型运行时。`lib/rpc-manager.ts` 在终止生成、等待重载、发送 `session_shutdown`、释放 session 和 HTTP 资源后，等待 [`modelRuntime.dispose()`](https://github.com/earendil-works/pi/blob/v1.11.0/packages/coding-agent/src/core/model-runtime.ts#L670-L684)，替代仅等待凭据写入的 `settleCredentialWrites()`。同样覆盖服务创建后到 wrapper 接管前的失败，包括子代理初始化、模型不可用和旧 Azure 恢复失败。

短生命周期的 Models、认证、目录刷新和模型测试路由在工作结束后释放自建实例；MCP 管理连接在退役时释放其懒加载实例。登录借给目录刷新的实例由登录流程负责，等待共享任务真正结束，不能因某个等待者取消而提前释放。重载复用原实例，Fork 保留源会话。

**验收**：关闭后旧实例不再启动目录或 OAuth 刷新，已开始的令牌轮换写完后才允许同 ID 重开；重载和取消单个请求不影响其他使用者。

## 二、直接复用 SDK 的变化

- Radius 由订阅切到按量计费的警告已有 `notify → extension_ui_request → useAgentSession` 通路，核对同一模型切换只提示一次。常驻 `(sub)` / `(payg)` 标签可另做，只代表当前模型的计费来源，不代表整段会话的费用分类。网关绑定、粘贴回调 URL 和 OAuth 端口回退由 SDK 处理。
- Codemode 误直调提示、严格工具重试、Windows shell 缓存和 MCP OAuth 的可选 `fetch` 沿用 SDK，不改权限和代理策略。`SessionManager` 只优化标题查询，不迁移 JSONL。TUI 的渲染、Markdown 和编辑器性能改进不会自动作用于 Web UI。

## 三、自动迁移：一次合并，失败可重试

1. **时机**：升级后的服务在首次使用真实 agent 目录的模型配置前执行，多个入口共享一次迁移任务。覆盖 Models 读写、登录、主会话、子代理及直接创建运行时的入口。构建和临时草稿不触碰真实配置。复用 `withModelConfigLock()`，拿锁后复读；没有旧文件直接返回，旧文件为空配置时也不重写原生文件。
2. **转换**：读取旧 v1/v2 及 SDK 支持的带 BOM、注释的原生配置。保留原生 Provider 连接、认证引用、覆盖项和未知字段；仅 v1 图像 API `openrouter-images` 改为 `openrouter-chat-images`。按旧逻辑补全缺失的 classifier 窗口（同型基础模型值，否则 `128000`）、名称、输入模态、价格及 System One 兼容字段。仅用本地元数据，不执行密钥命令或发起模型请求。
3. **合并**：以 `(provider, type ?? "chat", id)` 为键，不同类型可同名，同键等价只保留一份。若旧定义与用户手写的原生定义同键且内容冲突，或旧版本未知、配置损坏、字段无法无损转换，停止迁移，保留两份原件，报告文件和冲突项，不输出凭据。修复后自动重试。
4. **提交**：在同目录写入受限权限临时文件，按 1.11 原生 schema 校验并核对模型和覆盖项，确认源文件没有并发变化后原子替换 `models.json`。确认写入成功才移除已迁完的 `pivot-models.json`。替换前失败不动原件；替换后清理中断则下次按等价去重续做，不能覆盖用户的新改动。成功后失效模型缓存，已有会话在空闲时重载，不改 `auth.json` 或历史。
5. **验收**：仅有旧文件、原生与旧文件并存、空配置、同 ID 跨类型、同键冲突、并发首访、写入中断及重复启动。成功时只剩原生配置，第二次启动不重复写入。

## 交付条件

实施时先完成依赖、配置读写及运行时接入，再完成选择、释放和输入路径。按仓库约定在当前工作区执行一次 `npm run build`，包含类型检查、Next 构建及 `npm pack`。以上行为场景另获授权后验收，重点是自动迁移的完整性、同 ID 跨类型、连续补全多级目录、动态推荐与并发关闭。
