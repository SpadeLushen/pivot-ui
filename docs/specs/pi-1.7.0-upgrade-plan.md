# Pivot UI：Pi 1.6.0 → 1.7.0 适配计划

基线：Pivot 3.12.1（`1fb1a14`），三个直接 Pi 依赖及 npm 锁均为 1.6.0。目标：`I:\pi_git` 的 `v1.7.0`（`fb0fe8235`）。[标签差异](https://github.com/earendil-works/pi/compare/v1.6.0...v1.7.0)包含 1.6.1。

**实施状态**：当前工作区已锁定 Pi 1.7.0，完成存储凭据状态与命令缓存处理、两个新协议注册、图像费率编辑及启动配置诊断。`npm run build` 已通过类型检查、Next 生产构建和打包，产物为 `sincw-pivot-ui-3.12.1.tgz`。未部署；文末运行时验收尚未执行。

## 1. 同步依赖，不改变部署方式

将 `package.json` 中的 `@earendil-works/pi-ai`、`pi-coding-agent`、`pi-tui` 同时精确锁为 `1.7.0`，用 npm 更新 `package-lock.json`。核对 agent-core、codemode、mcp、schema、telemetry 同版和 `@google/genai` 3.6.1。移除的是 Pi 安装遥测设置，不是 `pi-telemetry` 包。沿用 npm 打包及 runtime aliases；历史 `bun.lock`、Pivot 自身版本、运行目录与服务均不在本次升级范围。

## 2. 修复已存密钥的管理与恢复（发布前）

1.6.1 起，无法解析的 `!command` 返回 `{ configured: false, source: "stored" }`。`app/api/auth/all-providers/route.ts` 和单 Provider API 已分别返回 `configured` 与 `storedType`；问题在 `components/ModelsConfig.tsx`：列表分组、状态和删除入口都依赖 `configured`。用 `storedType === "api_key"` 判断是否有可管理的本地密钥，用 `configured` 判断是否可用；解析失败的项保留在已添加列表，可替换、可删除。环境凭据不能因此变成可删除的本地记录，OAuth 替换仍需确认。

上游 `core/auth-storage.ts` 成功写入后会清除该键的命令解析缓存；Pivot 的 API key POST 走 `lib/auth-store.ts` 的自有 `modify()`。刷新模型列表不等于清除命令缓存。实现保留现有锁内条件更新和原子写入，通过 `piSdkModule()` 从同一 SDK 加载 `clearConfigValueCacheEntry()`，仅在命令密钥写入成功后清除该值的缓存。验收条件：命令首次失败，用户修复其环境并重新保存**同一值**，不重启服务即可恢复；失败时也能删除。不回传凭据或命令输出。

## 3. 让新模型协议贯通编辑和运行

内置 Radius 模型由 SDK 发现，无需写入配置。自定义模型则受 `lib/typed-model-config.ts` 的 `MODEL_APIS` 校验及 `lib/typed-model-runtime.ts` 的 adapter 注册双重约束。两处一起补 classifier `pi-decision` 与 image `pi-image`，分别使用上游 `piDecisionApi()`、`piImageApi()` 的 lazy 入口；保留现有协议、chat 类型隔离以及 `models.json` / `pivot-models.json` 分储。检查 Models 编辑、保存、重载后仍按类型可见，image 不进入聊天或付费连通性检查。`aspectRatio`、`size` 由 codemode 直接支持，无需新建生图界面。

图像模型的 `cost.imageOutput` 是可选费率，需补到 `SavedModel`、非负有限数校验和编辑器价格字段；缺省与显式零价必须区分。`usage.imageOutput` 和 `usage.reasoning` 则是 `output` 的子集。保留 `lib/session-usage.ts` 的总量算法，账单取记录的 `usage.cost.total`，不在 UI 按新费率重算历史。若扩展 `lib/model-test-input.ts` 的用量摘要，只透传已报告的数值，不补零、不叠加子集。

## 4. 沿用 SDK 行为，不移植终端功能

- 1.6.1 将 `showCacheMissNotices` 拆成四项 `notices`，1.7.0 移除安装遥测设置。Pivot 生产代码未引用两组已删除接口；让 SDK 处理已有设置，不改用户文件。
- 无效 `models.json` 的 SDK 诊断现在进入 `services.diagnostics`。`app/api/models/route.ts` 已将 `runtime.getError()` 映射为配置错误；保留现有错误反馈和 Pivot 的双文件校验。启动会话时若配置错误被模型回退消息遮蔽，在 `lib/rpc-manager.ts` 复用现有通知渠道给出一次脱敏提示，不转发原始配置。
- 模型默认值、思考档位、Copilot 个性化目录与缓存预热由 SDK 决定。旧的 Qwen、Ant Ling 等模型 ID 不批量重写；新会话和恢复会话沿用各自的选择与提示逻辑。缓存预热继续计费但不续空闲超时。MCP 请求 ID / 流解析修复由 SDK 提供，不改 Packs 与信任边界。OSC 7577 是终端恢复协议，不替换浏览器 SSE 重连。

## 实施完成条件

先完成依赖、凭据、模型适配，再在当前工作区运行一次 `npm run build`（含 typecheck、Next 构建和 npm pack）。构建证明类型与打包通过；发布验收另看同值密钥恢复、旧协议配置往返、新协议注册、图像费率缺省/零值与账单不重复累计。运行期 lazy adapter 路径需在打包产物可解析，不能只依据编辑器出现新选项判断可用。无需为规划调用收费模型。

上游依据：[凭据状态](https://github.com/earendil-works/pi/blob/v1.7.0/packages/coding-agent/src/core/model-runtime.ts)、[写入后的缓存失效](https://github.com/earendil-works/pi/blob/v1.7.0/packages/coding-agent/src/core/auth-storage.ts)、[Radius 的两种 adapter](https://github.com/earendil-works/pi/blob/v1.7.0/packages/ai/src/providers/radius.ts)、[SDK 发布记录](https://github.com/earendil-works/pi/blob/v1.7.0/packages/coding-agent/CHANGELOG.md)。
