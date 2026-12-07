# Pivot UI：Pi 1.7.0 → 1.8.0 适配计划

升级基线：Pivot UI 4.0.3（`ce2f198`），三个直接 Pi 依赖原为 1.7.0。上游 `I:\pi_git` 已从 `v1.7.0`（`fb0fe8235`）切到 `v1.8.0`（`867444aa6`）。[上游差异](https://github.com/earendil-works/pi/compare/v1.7.0...v1.8.0)。以下记录本次适配的处理方式和行为验收条件。

## 1. 升级依赖时一起处理 OpenRouter 图像协议

1.7 的 `openrouter-images` 走 `/chat/completions`；1.8 把它改名为 `openrouter-chat-images`，原名现在走 `POST /images`。旧配置的字符串仍然合法，类型检查无法发现请求发错端点。

- 将 `package.json` 中的 `pi-ai`、`pi-coding-agent`、`pi-tui` 同时精确升至 `1.8.0`，更新 `package-lock.json`，核对 Pi 传递依赖同版。沿用 npm 打包方式，不更新历史 `bun.lock` 或 Pivot 自身版本。
- `lib/typed-model-config.ts` 列出两个 OpenRouter image API 并保留 `pi-image`；`lib/typed-model-runtime.ts` 分别注册 `openrouterChatImagesApi()` 和 `openrouterImagesApi()` 的 lazy adapter。Models 下拉框复用 `MODEL_APIS`；`lib/provider-catalog.ts` 用首项作默认，保持新建 image 模型默认走原有 chat-completions 行为。
- SDK 只迁移自己的模型目录缓存，不会迁移 Pivot 的 `pivot-models.json`。Pivot 私有格式升到 v2：`lib/model-config-store.ts` 在合并配置之前，只把 **v1 文档中** `type: "image"` 且 `api: "openrouter-images"` 的项在内存解释成 `openrouter-chat-images`。读取不写盘；显式保存才用现有双文件锁与回滚写 v2。v2 的同名 API 一律表示 `/images`。不要按 Provider 名称猜，也不要批量改 SDK 的 `models.json`、缓存或密钥。
- 验收：升级前的自定义图像模型首次加载仍走旧端点；显式选择 `/images`、保存再重载后仍走新端点。两者在打包产物中都能解析到各自 adapter；不以付费生图代替协议核对。

## 2. 保持恢复会话后的派生目录

1.8 的 `SessionManager.open(file)` 仍读取指定文件，但派生会话的默认目的地从文件所在目录变成 header cwd 对应的默认目录。原先 `lib/rpc-manager.ts` 恢复时传 `undefined`，随后 Fork 和 `lib/subagents/runs.ts` 都从该 manager 取 `getSessionDir()`，因此只改 Fork 调用点会漏掉子代理。

保留 Pivot 旧契约：恢复**可写** wrapper 时显式传 `dirname(sessionFile)`；新会话仍按 cwd 创建，只读的历史、上下文、统计入口不补目录。Fork 继续在单独打开的 manager 上复制到所选回复，不能切换或终止源 wrapper。1.8 将建目录延至首次写入；`lib/session-persistence.ts` 已在保存具名空会话、空 Fork 和子代理时创建父目录，无须再给只读入口加副作用。

验收：默认目录行为不变；从非默认目录恢复后，普通 Fork、空 Fork 和子代理均落在原目录，源会话仍能继续生成；仅浏览历史不创建目录。

## 3. 让扩展记账及时出现在当前分支

1.8 的 `pi.appendUsage()` 写入独立 `usage` 条目并发出 `entry_appended`。`lib/session-usage.ts` 已会累计它。升级前的缺口在显示：`hooks/useAgentSession.ts` 仅对 `cache_warm` 刷新，而统计路由的 `followWarm` 只跨过预热条目。即使重新请求，当前分支金额也可能仍停在上一条可见消息。

- 对所有新增 `usage` 请求统计快照，不从 SSE 增量加钱。`hooks/useSessionStatistics.ts` 和 `app/api/sessions/[id]/stats/route.ts` 一起增加“跟随纯 usage 后缀”的语义；保留既有 `followWarm` 请求语义。仅当 tip 回溯到所选 leaf 之间全是 `usage` 才前移，不能跳到另一分支。
- 验收：空闲时扩展追加一笔已知金额，全会话和当前分支各反映一次；断线重连不重复，历史兄弟分支不变。`cache_warm` 不续空闲计时的策略独立保留。此次不把原生子代理的独立账单再抄进父会话，避免改变统计口径。

## 4. 让 SDK 接管协议协商，其余按需开放

- **MCP**：默认继续 `initialize`；服务器拒绝时由 SDK 尝试无状态协议 `2026-07-28`。兼容服务器也可手写 `protocol` 强制选择。现有 `lib/mcp-editor-form.ts` 在原定义上打补丁，`lib/native-mcp-editor.ts` 和 Pack 合并保留顶层字段。验收编辑描述、开关 Pack 后，服务器的 `protocol` 与顶层 `$schema` 仍在；不用给现有文件注入 schema 或实现第二套握手。协议选择控件可独立排期。
- **Windows**：Pivot 生产代码未直接调用 `getShellConfig()`，无需改终端启动器。自定义扩展若调用该 API，需遵守新的 `commandTransport`。MCP 的 `command` 和 `args` 已分栏；原先将参数拼入 `command` 的配置应显式拆开，不按空格自动切分带空格的合法路径。
- **直接继承**：模型目录新增的 classifier、llama.cpp 模型发现、Provider 重试、HTML 导出修复由 SDK 提供。保留 Pivot 的模型选择、提示词排队和 run ID 管理，不另做一套。此次不移植 TUI 输入改动。

## 实施结果

依赖、图像配置 v1/v2 兼容、恢复会话目录及前后端统计刷新均已实施。当前工作区 `npm run build` 已通过类型检查、Next 生产构建和 npm pack，产物为 `sincw-pivot-ui-4.0.3.tgz`。Turbopack 报告 15 条动态文件访问追踪警告，未阻止打包。

上述端点路由、Fork 目录、分支金额与 MCP 配置往返是运行时验收场景；本轮未运行行为测试，也未部署。
