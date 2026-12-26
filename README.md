# Pivot UI

[中文文档](./README.zh-CN.md)

Pivot UI is a responsive local workspace for the [pi coding agent](https://github.com/badlogic/pi-mono). It brings sessions, agent chat, project files, Git review, terminals, and agent configuration into one interface that works well on desktop and phone.

![Pivot UI desktop](./docs/image/desktop.png)

## Origin and license

Pivot UI is an independently maintained fork of [agegr/pi-web](https://github.com/agegr/pi-web). It is distributed under the [MIT License](./LICENSE).

## Special Thanks

<p align="center">
  <a href="https://linux.do">
    <img src="docs/image/linuxdo.png" alt="LINUX DO" width="420" />
  </a>
</p>
<p align="center"><b>For all things AI, head to LINUX DO! Wishing the community ever greater success~</b></p>

## Built for active agent work

- **Resume real sessions**: browse local pi sessions by project, follow live streaming output, inspect context and cost, then continue from where you left off.
- **Archive sessions**: choose **Archive session** on a row to hide it from the main list. On touchscreens, tap **More actions** first. Click the **Sessions** heading to switch to **Archived** and restore sessions. Both workspace and global search include archived sessions. Opening a result switches to its list without changing its archive status. Forks can be archived independently; subagent sessions cannot be archived.
- **Explore without losing a path**: fork a session into a new file or switch between in-session branches. Export a conversation as standalone HTML when you need to share it.
- **Keep the project beside the chat**: browse the workspace, mention files with `@`, and preview source, Markdown, HTML, images, audio, PDF, and DOCX without leaving the conversation.
- **Review the actual change**: open Changes, branch comparisons, and commit history in the right panel, with unified or side-by-side diffs for an individual file.

![Git review](./docs/image/GitReview.png)

## One workspace, not just a chat window

- **Worktrees**: create, switch, and remove Git worktrees from the workspace switcher. Sessions from linked worktrees stay grouped with their parent project.
- **Project terminals**: open persistent terminal tabs for the selected project, with command history and favorites. They remain available while you move through the workspace.
- **Native subagents**: enable Subagents in Settings, define a role and select trusted child extensions. Open its live child chat in the right panel to follow tools, send messages and answer approval requests. [Configuration guide (中文)](docs/native-subagents.zh-CN.md).
- **Models and authentication**: choose configured models, manage API keys and OAuth/device-code login, and test model connections from the UI.
- **Skills, plugins, and MCP**: search and install skills, manage package plugins, edit global/trusted-workspace native MCP servers, and switch workspace Packs containing Skills and native MCP references.
- **Comfortable viewing**: switch among light, dark, and eye-comfort themes.

## Reuse skills with Skill Packs

Packs are workspace-level on/off switches shared by all sessions in the same directory. They combine skill snapshots with references to already-configured native MCP servers. Disabling preserves files and definitions; new workspaces do not inherit Packs.

Skill references carry content hashes; native MCP references use already-configured server names. Pivot UI blocks missing, stale, or conflicting skill references and missing native servers before changing the workspace, and protects MCP entries it does not own. After a Pack change, idle sessions reload their available skills; active sessions reload when the current run finishes.

![Skill Packs](./docs/image/skill_packs.png)

## Made for desktop and mobile

Pivot UI changes its layout rather than only shrinking it on a narrow screen.

- The project sidebar becomes a drawer and closes after a session or workspace is selected, leaving the chat visible.
- Session controls, branch navigation, model selection, and configuration panels use compact, viewport-bounded layouts.
- The right panel is closed by default on mobile and can be opened only when a file, review, or terminal needs attention.
- The terminal includes touch-friendly controls, modifier keys, command history, and visual-viewport handling so the software keyboard does not cover the active prompt.

![Pivot UI on mobile](./docs/image/mobile1.jpg)
![Pivot UI mobile terminal](./docs/image/mobile2.jpg)

## Breaking change: native MCP only

MCP now uses Pi's native support; `pi-mcp-adapter` configuration is no longer supported. **No automatic or manual migration, import, or Library repair is provided.** Existing configurations, credentials, Library data, old migration markers and backups are left untouched.

Configure servers yourself in `~/.pi/agent/mcp.json` (or `<agentDir>/mcp.json`) and trusted projects' `<cwd>/.pi/mcp.json`, using Pi's native format. Legacy `.mcp.json` and adapter-specific files are not imported. Disable extensions replacing `/mcp` through Plugins yourself; Pi's replacement diagnostics still apply.

**Tools** has MCP and built-in/extension tool tabs. MCP keeps the workspace list/details layout with add/edit dialogs, global scope and disabled state by default, global default controls, and workspace enabled overrides. A third-party replacement hides native MCP management behind a notice. Built-in/extension tool enablement and exposure are shared by same-workspace sessions in `.pi/pivot-tools.json`; disabled tools are also unreachable from codemode. Saved changes apply at idle boundaries without changing active runs. MCP writes remain revision-checked and preserve masked credentials; legacy Library/adapter writes remain unavailable (501). Pack-owned switches stay protected, and Packs never import or deploy definitions. No version change or release is implied.

## Quick start

For normal use, run the production server. `npm run dev` is only for changing Pivot UI; it compiles routes on demand and is slower after restarts.

Run from source:

```bash
git clone https://github.com/sincw/pivot-ui.git
cd pivot-ui
npm install
npm run build
npm run start
```



Open [http://localhost:30141](http://localhost:30141). The CLI opens a browser after the server is ready unless disabled.

```bash
pivot-ui --port 8080              # custom port
pivot-ui --hostname 127.0.0.1     # local access only
pivot-ui --no-open                # do not open a browser

PORT=8080 pivot-ui                # choose a port
PIVOT_UI_NO_OPEN=1 pivot-ui       # useful for a background service
```

## Gateway authentication

Workspace pages and APIs require gateway authentication. The guest page and its two API routes use separate, session-scoped links. On startup, `PIVOT_GATEWAY_TOKEN` takes precedence when configured; otherwise Pivot UI reads `~/.pivot-ui/gateway-token`, creating it when absent. The startup log identifies the active source. Open Pivot UI and enter that value on the login page.

The signed session does not expire server-side and its cookie expires in year 9999, though browsers can impose a shorter storage limit. It remains valid until browser data is cleared or the active gateway token changes. Treat the token like a password: anyone with it can access the local sessions, workspace files, and terminals exposed by this server.

## Share a session

Open a saved session and select **Share** in the toolbar. Choose **Read-only** or **Can send messages**, then set a deadline (local time) or an idle timeout in minutes. Each link is independent. Reopen **Share** → **Active shares** to copy the Web URL or Agent prompt without extending the deadline. Select **Revoke** and confirm to end access. Use an HTTPS address the recipient can reach.

Select **Edit** on an active share to change access or expiration without replacing its URL or token. Open guest pages and live API streams receive permission changes. Changing access alone preserves the deadline. Switching to idle expiry or changing the idle duration starts a new countdown when you save. Expired and revoked shares cannot be edited.

For links created before copying was supported, the first copy gives you an alternate URL for the same share. The original URL still works. Both follow the same permissions, expiry and revocation.

Guests see user and assistant messages on the current branch, including future messages. They cannot open child sessions, browse files, change settings or run commands through the API. **Only give write access to people you trust**: a prompt can still cause the session's Agent to use its normal tools, change files or spawn children. Expiry or revocation ends access without cancelling accepted work.

For an external agent, copy the **External Agent prompt**. It directs the agent to the [API guide](public/share-api.md) at `/share-api.md` on this server. The guide is public; the prompt contains the secret. For manual access, use the part after `/share#` as `Authorization: Bearer <token>`:

- `GET /api/share` reads the conversation. `GET /api/share/events` streams SSE. Replace history on `snapshot`; on `update`, append `messages` and replace `partial` and `running`. Stop on `unavailable` or HTTP 401.
- `POST /api/share` accepts JSON `{"message":"Hello"}` or `multipart/form-data` with repeated `file` fields and an optional `message`. Responses: 202 accepted, 403 read-only, 409 busy, 413 over limit.
- Guests with write access can pick, drop or paste up to 8 nonempty files per message. Total size is limited to the smaller of `maxAttachmentBytes` (default 10 MiB) and 20 MiB. The snapshot reports this as `maxUploadBytes`. PNG, JPEG, GIF and WebP are sent as images. Other files are saved under `~/.pivot-ui/attachments/` for the Agent; guests see filenames without download links.
- Opening the link, interacting with the guest page, reading, opening a stream or sending renews an idle timeout. Passive streaming and automatic Web reconnects do not. API clients can use `HEAD /api/share` to register activity.

## Environment configuration

Next.js loads `.env*` files into the server environment; `.env*` is ignored by Git in this repository. Use `.env.local` for machine-specific secrets and never use a `NEXT_PUBLIC_` prefix for secrets. Restart a production server after changing its environment.

```bash
# .env.local
PIVOT_GATEWAY_TOKEN=replace-with-a-long-random-token
PIVOT_ALLOWED_DEV_ORIGINS=home.sinc.lol
```

| Variable | Purpose |
| --- | --- |
| `PIVOT_GATEWAY_TOKEN` | Gateway token, up to 128 characters. Overrides `~/.pivot-ui/gateway-token`; changing it invalidates existing login cookies after restart. |
| `PIVOT_ALLOWED_DEV_ORIGINS` | Comma-separated additional development hostnames for a custom domain or reverse proxy. `localhost` and `127.0.0.1` are always allowed. |
| `PI_CODING_AGENT_DIR` | Alternative pi agent data directory. |
| `SKILLS_WEB_URL` | Base URL used for Skill rankings and links. Defaults to `https://skills.sh`. |
| `SKILLS_API_URL` | Base URL for Skill search and update checks. Defaults to `https://skills.sh`. |
| `GITHUB_TOKEN` or `GH_TOKEN` | Optional GitHub token used while checking Skill updates. |

`PORT`, `HOSTNAME`, and `PIVOT_UI_NO_OPEN` configure the `pivot-ui` launcher before Next.js loads `.env*`; pass them in the command environment as shown above instead of relying on an env file.

## Local data and safety

- Session history remains in pi's local `~/.pi/agent/sessions` directory. Set `PI_CODING_AGENT_DIR` to use another pi agent directory.
- With Pi 1.11, chat, classifier, and image models share `models.json`. Different types can use the same ID under one provider. On first load, Pivot merges `pivot-models.json` from the same directory and removes it after validation. If definitions conflict, check the provider, type, and ID shown in Models, keep the intended definition, and reopen Models to retry.
- File browsing is scoped to selected projects and session-known working directories; it is not a general filesystem browser.
- The default Skill Library is `~/.pivot-ui/lib/skills`. An existing explicit library path in pi's Skill Pack configuration is left unchanged. If `libraryRoot` is relative, it is resolved relative to the directory containing `skill-packs.json`; the relative value itself is preserved in the configuration.
- Chat attachments are size-limited (default 10 MiB). Set `maxAttachmentBytes` in `~/.pivot-ui/config.json` to change the limit, e.g. `{ "maxAttachmentBytes": 5242880 }` for 5 MiB. Images are sent to the model as base64 image content blocks (no upload). Other files are uploaded as-is to `~/.pivot-ui/attachments/` right after selection — the send button stays disabled until every upload finishes — and the prompt references each file's saved path. In the chat history, attachments render as a file card whose path is a clickable link that opens the file in the right panel.

## Development

```bash
npm install
npm run dev
```

Use the development server only while changing Pivot UI. It runs at [http://localhost:30141](http://localhost:30141).

```bash
node --test lib/*.test.mjs components/*.test.mjs
node_modules/.bin/tsc --noEmit
npm run lint
```

Do not run `next build` during local development. It writes to `.next/` and can interfere with the development server; reserve production builds for releases.
