# Pivot UI

[English](./README.md)

Pivot UI 是 [pi 编程智能体](https://github.com/badlogic/pi-mono) 的响应式本地工作台。它把会话、Agent 对话、项目文件、Git 审查、终端和 Agent 配置放到同一个界面中，桌面和手机上都能高效使用。

<!-- 配图位置：在这里加入总览图，例如 `docs/images/overview-desktop.png`，建议 16:10。 -->
![Pi Web desktop](docs/image/desktop.png)

## 来源与许可证

Pivot UI 是 [agegr/pi-web](https://github.com/agegr/pi-web) 的独立维护 Fork，遵循 [MIT License](./LICENSE) 发布。

## 特别鸣谢

<p align="center">
  <a href="https://linux.do">
    <img src="docs/image/linuxdo.png" alt="LINUX DO" width="420" />
  </a>
</p>
<p align="center"><b>学AI，上L站！祝L站越来越好～</b></p>

## 为持续的 Agent 工作而设计

- **接续真实会话**：按项目浏览本机 pi 会话，跟随实时输出，查看上下文和费用，并从上次停下的位置继续。
- **归档会话**：在会话行选择「归档会话」即可移出常用列表，触屏上先点「更多操作」。点击侧栏的「会话」标题可切换到「已归档」并恢复会话。本工作区和全工作区搜索都会显示已归档会话，打开结果会切换到对应列表，不改变归档状态。普通 Fork 可以单独归档，子代理会话不可归档。
- **探索而不丢失路径**：把会话 Fork 成独立文件，或在同一会话内切换分支；需要分享时可以导出为独立 HTML。
- **项目始终在对话旁边**：浏览工作区、用 `@` 引用文件，并在不离开对话的情况下预览源码、Markdown、HTML、图片、音频、PDF 和 DOCX。
- **审查真实改动**：右侧面板提供工作区改动、分支对比和提交历史，可按文件查看统一或左右对照 Diff。

<!-- 配图位置：在这里加入项目文件和 Git Review 图，例如 `docs/images/review-panel.png`，建议 16:10。 -->
![Pi Web shows the Git Review ](docs/image/GitReview.png)

## 不只是聊天窗口

- **Worktree**：从工作区切换器创建、切换和删除 Git Worktree；关联 Worktree 的会话仍会归到同一个项目下。
- **项目终端**：为当前项目打开可持续使用的终端标签，带命令历史和收藏，在工作区内切换时仍可继续使用。
- **[原生 Subagents](docs/native-subagents.zh-CN.md)**：按角色派生持久子会话，在右栏查看进度、追加消息并应答该会话的扩展审批。
- **模型和认证**：选择已配置模型，在界面中管理 API key、OAuth/设备码登录，并测试模型连接。
- **Skills、Plugins 和 Tools**：搜索和安装 Skills，管理包插件，通过 Tools 管理原生 MCP、内建／扩展工具的开关和 exposure，以及工作区 Packs。
- **舒适阅读**：可在浅色、深色和护眼主题之间切换。

## 使用 Skill Packs 复用配置

Packs 是工作空间级的启停开关，同一目录的所有会话共享状态。组合 Skill 快照与已配置的原生 MCP 服务器引用；停用保留文件和定义，新工作空间不继承其他目录的 Packs。

Skill 引用记录内容哈希；原生 MCP 引用使用已配置的服务器名称。Pivot UI 会在修改工作区前阻止缺失、过期或冲突的 Skill 引用及缺失的原生服务器，并保护不属于它管理的 MCP 条目。Pack 变更后，空闲会话会重新加载可用 Skills；正在运行的会话会在当前任务结束后重新加载。

![Skill Packs](./docs/image/skill_packs.png)

## 桌面和手机都适合使用

Pivot UI 在窄屏上会调整工作方式，而不只是缩小界面。

- 项目侧边栏会变成抽屉；选中会话或工作区后自动收起，让对话保持可见。
- 会话控制、分支导航、模型选择和配置面板会使用紧凑且受视口约束的布局。
- 右侧面板在移动端默认关闭，需要查看文件、审查或终端时再打开。
- 终端提供触控友好的快捷控制、修饰键、命令历史和 Visual Viewport 处理，软键盘不会遮住正在输入的内容。

<!-- 配图位置：在这里加入手机聊天或终端图，例如 `docs/images/mobile-terminal.png`，建议 9:16。 -->
![Pi Web mobile1 ](docs/image/mobile1.jpg)
![Pi Web mobile2 ](docs/image/mobile2.jpg)
## Breaking change：仅支持原生 MCP

MCP 改用 pi 原生支持，不再支持 `pi-mcp-adapter` 配置。**不提供自动或手动迁移、导入或 Library 补全功能。** 现有配置、凭据、Library 数据、旧迁移标记和备份保持不变。

请自行按 pi 原生格式配置 `~/.pi/agent/mcp.json`（或 `<agentDir>/mcp.json`）及受信任项目的 `<cwd>/.pi/mcp.json`。不会导入旧 `.mcp.json` 或 adapter 专用文件。请自行在 Plugins 停用接管 `/mcp` 的扩展；仍保留 SDK 替代诊断。

**Tools** 包含 MCP 和工具标签页。MCP 保留工作区列表／详情布局，添加／编辑改为弹框；新增默认全局且禁用，可设置全局默认状态及工作区开关。第三方扩展替代原生 MCP 时，仅显示提示。内建／扩展工具的开关及 exposure 保存在 `.pi/pivot-tools.json`，同目录会话共享，禁用也阻止 codemode 间接调用。保存后在会话空闲边界应用，不改变进行中的任务。MCP 写入仍检查配置版本并保留脱敏凭据；旧 Library/adapter 写操作仍不可用（501），Pack 管理的开关继续受保护，不导入或部署定义。此改动不自动修改版本或发布。

## 快速开始

正常使用请启动生产服务。`npm run dev` 仅用于修改 Pivot UI；它会按需编译路由，重启后的首次访问较慢。

从源码启动生产服务：

```bash
git clone https://github.com/sincw/pivot-ui.git
cd pivot-ui
npm install
npm run build
npm run start
```



启动后访问 [http://localhost:30141](http://localhost:30141)。除非禁用，CLI 会在服务就绪后自动打开浏览器。

```bash
pivot-ui --port 8080              # 自定义端口
pivot-ui --hostname 127.0.0.1     # 仅本机访问
pivot-ui --no-open                # 不自动打开浏览器

PORT=8080 pivot-ui                # 指定端口
PIVOT_UI_NO_OPEN=1 pivot-ui       # 适用于后台服务
```

## 网关认证

所有页面和 API 都需要网关令牌。启动时，如果配置了 `PIVOT_GATEWAY_TOKEN`，它会优先于 `~/.pivot-ui/gateway-token`；否则 Pivot UI 会读取该文件，不存在时自动创建。启动日志会说明当前令牌的来源。打开 Pivot UI 后，在登录页输入该值。

签名登录状态在服务端没有到期时间，Cookie 的到期日为 9999 年，但浏览器可能施加更短的存储上限。除非清除浏览器数据或变更当前网关令牌，它会一直有效。请像对待密码一样保管令牌：任何持有该令牌的人都能访问此服务暴露的本机会话、工作区文件和终端。

## 环境变量配置

Next.js 会将 `.env*` 文件加载到服务端环境中；本仓库已在 Git 中忽略 `.env*`。请把机器专属的敏感值写在 `.env.local`，且不要给敏感变量使用 `NEXT_PUBLIC_` 前缀。生产服务修改环境变量后需要重启。

```bash
# .env.local
PIVOT_GATEWAY_TOKEN=replace-with-a-long-random-token
PIVOT_ALLOWED_DEV_ORIGINS=home.sinc.lol
```

| 变量 | 用途 |
| --- | --- |
| `PIVOT_GATEWAY_TOKEN` | 网关令牌，最长 128 个字符。它会覆盖 `~/.pivot-ui/gateway-token`；重启后修改该值会使现有登录 Cookie 失效。 |
| `PIVOT_ALLOWED_DEV_ORIGINS` | 通过自定义主机名或反向代理访问开发服务时，额外放行的主机名，以逗号分隔。`localhost` 和 `127.0.0.1` 始终有效。 |
| `PI_CODING_AGENT_DIR` | 替代的 pi agent 数据目录。 |
| `SKILLS_WEB_URL` | Skill 排行和链接使用的基础 URL，默认 `https://skills.sh`。 |
| `SKILLS_API_URL` | Skill 搜索和更新检查使用的基础 URL，默认 `https://skills.sh`。 |
| `GITHUB_TOKEN` 或 `GH_TOKEN` | 检查 Skill 更新时使用的可选 GitHub token。 |

`PORT`、`HOSTNAME` 和 `PIVOT_UI_NO_OPEN` 会在 Next.js 加载 `.env*` 前由 `pivot-ui` 启动器读取，请按上文示例在启动命令的环境中设置，不要依赖 env 文件。

## 本地数据与边界

- 会话历史仍保存在 pi 的本机 `~/.pi/agent/sessions` 目录。可通过 `PI_CODING_AGENT_DIR` 使用其他 pi agent 目录。
- Pi 1.11 起，聊天、分类和图像模型共用 `models.json`，同一 Provider 下不同类型可用相同 ID。首次加载模型时，Pivot 自动合并同目录的 `pivot-models.json`，校验成功后删除旧文件。如果同一 Provider、类型和 ID 的定义冲突，请按 Models 中的提示核对两份文件，保留所需定义后重新打开 Models。
- 文件浏览仅面向当前选择的项目和会话中出现过的工作目录，不是通用文件系统浏览器。
- 默认 Skill Library 位于 `~/.pivot-ui/lib/skills`。pi 的 Skill Pack 配置中已明确设置的库路径不会被自动修改。如果 `libraryRoot` 是相对路径，则会以 `skill-packs.json` 所在目录为基准解析；配置文件中的相对路径值会保持不变。

## 开发

```bash
npm install
npm run dev
```

仅在修改 Pivot UI 时使用开发服务，地址为 [http://localhost:30141](http://localhost:30141)。

```bash
node --test lib/*.test.mjs components/*.test.mjs
node_modules/.bin/tsc --noEmit
npm run lint
```

本地开发时不要运行 `next build`。它会写入 `.next/` 并可能影响正在运行的开发服务器；生产构建仅在发布时执行。
