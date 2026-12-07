# Pivot UI  - Development Notes

## Quick Start

```bash
npm run dev   # port 30141
```

Typecheck: `node_modules/.bin/tsc --noEmit`  
Lint: `npm run lint`  
After completing code development, **run `npm run build` directly in the current workspace, without an isolated build directory**. Run its compilation and packaging steps as provided, without splitting or repeating them.

## Build and Runtime Workspace Conventions

- When asked to change the version number, run `npm run build` once after completing the version change.
- **By default, run only `npm run build` in the current workspace, including its packaging steps; do not perform additional packaging, create backups, or synchronize the runtime directory**. Additional operations require an explicit user request.
- Do not automatically create isolated installation, build, or verification directories, or run the old backup and synchronization scripts.
- **Do not automatically stop or restart running services (including WinSW)**; service control still requires explicit user instruction. A workspace build updates `.next` and may affect development or runtime processes using that directory; do not forcibly terminate services when files are locked.
- These conventions do not authorize publishing, committing, or changing the Pivot version number.

## Git Operations

- When asked to commit code and update the version number, put the version update in a separate commit, and make it the last commit in the set.

---

## Architecture

```
Browser                Next.js Server              AgentSession (in-process)
  │                        │                               │
  ├─ GET /api/sessions ────▶ reads ~/.pi/agent/sessions/   │
  ├─ GET /api/sessions/[id] reads .jsonl file directly     │
  ├─ GET /api/agent/running/events ───▶ running id SSE     │
  │                        │                               │
  ├─ send message ─────────▶ POST /api/agent/[id]          │
  │                        │   startRpcSession() ─────────▶│ createAgentSession()
  │                        │   session.send(cmd) ─────────▶│ session.prompt()
  │                        │                               │
  ├─ SSE connect ──────────▶ GET /api/agent/[id]/events    │
  │                        │   session.onEvent() ◀─────────│ session.subscribe()
  │◀── data: {...} ─────────│                               │
```

**Session browsing** (read-only): reads `.jsonl` files through SDK `SessionManager` helpers and `lib/session-reader.ts` — no AgentSession created.  
**Sending a message**: `startRpcSession()` in `lib/rpc-manager.ts` creates an AgentSession in-process.

---

## File Map

```
app/api/
  sessions/route.ts               GET  list all sessions
  sessions/[id]/route.ts          GET/PATCH/DELETE session
  sessions/[id]/context/route.ts  GET ?leafId= — context for a specific leaf
  sessions/[id]/export/route.ts   GET exported HTML for a session
  agent/new/route.ts              POST { cwd, message, toolNames?, provider?, modelId? }
  agent/[id]/route.ts             GET state | POST any command
  agent/[id]/events/route.ts      GET SSE stream
  agent/running/events/route.ts   GET SSE stream of currently-running session ids
  attachments/route.ts            GET attachment config | POST save a binary attachment under ~/.pivot-ui/attachments/
  auth/all-providers/route.ts     GET API-key provider list
  auth/api-key/[provider]/route.ts GET/POST/DELETE provider API key status/storage
  auth/login/[provider]/route.ts  GET OAuth/device-code SSE | POST manual code
  auth/logout/[provider]/route.ts POST OAuth logout
  auth/providers/route.ts         GET OAuth provider list
  cwd/validate/route.ts           POST validate/select a cwd
  default-cwd/route.ts            POST create ~/pi-cwd-YYYYMMDD
  files/[...path]/route.ts        GET file contents for viewer
  git/route.ts                    GET repository/branch/remote data; POST Git working-tree actions
  git-history/route.ts            GET commit list, commit files, and one-file before/after content
  home/route.ts                   GET user home directory
  preferences/route.ts            GET/PATCH shared user preferences
  models/route.ts                 GET { models, modelList, defaultModel }
  models-config/route.ts          GET/PUT — read/write ~/.pi/agent/models.json
  models-config/test/route.ts     POST test a configured model/provider
  plugins/route.ts                GET/POST package plugin management
  skills/route.ts                 GET/PATCH loaded skills and disable-model-invocation
  skills/install/route.ts         POST install skills through npx skills add
  skills/install-from-library/route.ts POST copy one library skill into a workspace
  skills/search/route.ts          GET/POST skills.sh search
  skill-library/route.ts          GET/PUT global skill library root and contents
  skill-library/import/route.ts   POST import market, local, or Git skills into library
  skill-library/skills/route.ts   GET library skills
  skill-library/skills/[skillKey]/route.ts GET/DELETE one library skill
  skill-library/mcp-servers/route.ts GET/POST library MCP servers
  skill-library/mcp-servers/[serverKey]/route.ts GET/PATCH/DELETE one library MCP server
  skill-packs/route.ts            GET/POST global skill pack list/create
  skill-packs/[id]/route.ts       GET/PATCH/DELETE one skill pack
  workspace-skill-packs/route.ts  GET/DELETE workspace pack state/unapply
  workspace-skill-packs/preview/route.ts POST compute apply plan
  workspace-skill-packs/apply/route.ts POST apply confirmed plan
  mcp/servers/route.ts            GET workspace MCP servers
  mcp/status/route.ts             GET native MCP load diagnostics
  worktrees/route.ts              GET/POST/DELETE git worktrees
  workspace-files/route.ts        POST workspace-scoped create/rename/delete operations

lib/
  agent-client.ts      typed fetch helper for /api/agent commands
  agent-run-state.ts   run identity, reconciliation, and Pack reload coordination
  draft-store.ts       local draft persistence helpers
  file-access.ts       allowed file roots for /api/files and worktrees
  file-paths.ts        client/server path encoding helpers
  git-branches.ts      parse local/remote refs for the chat worktree switcher
  git-diff-parse.ts    parse Git status/name-status/numstat into changed-file records
  git-graph.ts         calculate lane graph rows for commit history
  markdown.ts          shared markdown helpers
  npx.ts               npx runner used by skill install
  content-hash.ts       deterministic hash for a library skill directory
  mcp-library.ts        library MCP validation and CRUD
  mcp-pack-apply.ts     protected MCP reconciliation for workspace pack changes
  native-mcp-runtime.ts native MCP factories, project trust and load diagnostics
  pi-types.ts          local structural types for pi SDK objects
  rpc-manager.ts      AgentSessionWrapper + registry + startRpcSession
  session-reader.ts   SessionManager wrappers + path cache + buildSessionContext adapter
  attachment-config.ts reads ~/.pivot-ui/config.json maxAttachmentBytes + attachment dir helpers
  preferences.ts       atomic shared preferences.json storage under ~/.pivot-ui
  preferences-context.tsx client context for shared preferences and refresh
  preferences-types.ts  shared preference keys, types, defaults, and normalization
  auth-store.ts        file-backed CredentialStore for ~/.pi/agent/auth.json (pi 0.84 no longer exports AuthStorage)
  model-runtime.ts     helpers over pi 0.84 ModelRuntime (getOAuthProviders)
  skill-library.ts     library scan/import/delete primitives
  skill-packs-store.ts global skill-pack config and pack CRUD
  skill-pack-apply.ts  preview, atomic apply/rollback, and unapply
  active-tools.ts     temporary all-available-tools policy (presets await redesign)
  tool-presets.ts     legacy preset helpers; no longer used for runtime selection
  text-diff.ts        line diff and A/B row pairing for review diffs
  types.ts            shared TypeScript types
  normalize.ts        normalizeToolCalls() — field name mismatch between file format and our types
  workspace-packs.ts   workspace pack state and dependency calculation
  worktree.ts         project/worktree resolution and git worktree operations

components/
  AppShell.tsx        layout + URL state + right-panel delegate
  SessionSidebar.tsx  workspace picker + session tree
  ChatWindow.tsx      chat composition + completion sound wrapper
  ChatInput.tsx       input bar + model/thinking/tools/compact controls
  MessageView.tsx     renders one message (user/assistant/toolCall/toolResult)
  BranchNavigator.tsx in-session branch switcher
  ChatMinimap.tsx     scroll minimap alongside the message list
  MarkdownBody.tsx    markdown renderer
  ModelsConfig.tsx    modal for editing models.json (opened from sidebar bottom)
  PluginsConfig.tsx   modal for installed package plugins
  SkillsConfig.tsx    modal for loaded/search/installable skills
  WorkspacePacks.tsx  workspace Pack preview, apply, and unapply flow
  McpConfig.tsx       Tools modal: MCP workspace list + built-in/extension tools
  tools/             MCP editor dialog, tool controls and metadata panels
  SkillPacksModal.tsx global skill-pack definition management
  WorkspaceFileTree.tsx reusable project file tree
  InlineDiff.tsx      unified and side-by-side review diff renderers
  FileIcons.tsx       file icon helpers
  FileViewer.tsx      file content preview
  TabBar.tsx          generic closable tab row
  useChatViewport.ts  chat scrolling, paging, and completion positioning
  right-panel/
    RightPanel.tsx    owns right-panel tabs, workspace reset, and panel controls
    tool-registry.ts  registered right-panel tools; drives launcher/menu/tab icons
    FileTreeTool.tsx  file-tree tool definition + content
    ReviewTool.tsx    review tool definition + content
    FileTab.tsx       file-preview tab adapter
    types.ts          right-panel tab, tool, and imperative-handle contracts

hooks/
  useAgentSession.ts  messages + streaming + SSE + fork/navigate/reconciliation + pack reload
  useAudio.ts         completion sound + browser AudioContext unlock
  useDragDrop.ts      shared drag/drop state
  useIsMobile.ts      responsive breakpoint hook
  useTheme.ts         theme state
```

---

## Key Design Decisions & Traps

### Packaged runtime dependency aliases (`scripts/pivot-runtime-aliases.js`)
- Turbopack creates `.next/node_modules/<pkg>-<hash>` symlinks for every `serverExternalPackages` entry and bakes the hashed specifier into the server output; the packaged app therefore needs those links at runtime.
- `npm pack`/`pnpm pack` cannot ship symlinks, so `prepack` (`prepare-package-runtime.js`) records `{ alias, target }` pairs in `.next/pivot-runtime-deps.json`; `postinstall` and `bin/pivot-ui.js` recreate the links via the shared module.
- Dependency resolution must follow Node's own algorithm (walk every `node_modules` from the package root upwards) — never assume `<package-root>/node_modules/<target>`. npm hoists dependencies to a sibling of the package; pnpm links them as siblings inside `node_modules/.pnpm/<name>@<version>/node_modules`.
- pnpm runs a dependency's install scripts while building it inside its content-addressable store, where the dependencies are not linked yet, so `restore-package-runtime.js` only warns and skips. `bin/pivot-ui.js` restores the links again before starting `next`, which covers both pnpm's store context and any install where postinstall was ignored (`--ignore-scripts`, pnpm's `ignoredBuilds`).
- The restore path must never fail an installation: no throwing on missing dependencies.

### AgentSession lifecycle (`lib/rpc-manager.ts`)
- One `AgentSessionWrapper` per session id, keyed in `globalThis.__piSessions`
- `globalThis` survives Next.js hot-reload; plain module-level Map does not
- Idle timeout defaults to 10 minutes. Shared Behavior preferences can change the duration or disable it for live and future wrappers. Background `cache_warm` usage updates accounting but never renews this timeout. A bound SDK 1.6 session emits `session_start` and `resources_discover` on reload; do not bind it a second time. Wait for abort, extension shutdown, disposal and credential settlement before reopening the same ID. Concurrent `startRpcSession()` calls share a single start Promise (`globalThis.__piStartLocks`)

### Model HTTP transport (`lib/model-http-transport.ts`)
- `instrumentation.node.ts` installs one pass-through global fetch router before any session or extension loads. Each wrapper runs `modelRuntime.streamSimple` inside an AsyncLocalStorage context; only requests reaching the router inside that context use the session dispatcher (`httpIdleTimeoutMs`, global `httpProxy` when no proxy env exists, loopback direct). Everything else, and requests that already carry an upstream `dispatcher`, use the original fetch.
- Never inject `options.fetch` or call npm `undici.fetch` directly for model requests: fetch-wrapping extensions (billion-context, pi-proxy) must stay above the router. Never call `setGlobalDispatcher`/`undici.install()` in the Next.js process.

### Shared user preferences
- Shared preferences live in `~/.pivot-ui/preferences.json`, including `theme`, `locale`, `tool-preset`, `sound-enabled`, `tps-enabled`, `cost-enabled` (defaults to `true` and controls turn-footer/top-bar cost display), `enter-behavior`, `time-format`, and `default-workspace-parent` (defaults to `~/pivot-default-workspaces`). `tool-preset` is retained as dormant legacy data; it does not control sessions.
- The browser reads and updates them through `/api/preferences`; updates are serialized server-side, and open clients refresh on focus and periodically. Device-local UI state such as panel tabs remains in `localStorage`.
- `model-thinking-levels` records the selected thinking option for each model ID (independent of provider) only after a message is accepted or queued. Model selection refreshes this shared map and restores the saved option, clamped to the selected provider's supported levels. `auto` remains a distinct option; handled commands do not update the map.

### Shared workspace registry
- `~/.pivot-ui/workspaces.json` stores `{ version: 1, workspaces: [{ path, tag, removed }] }`. The UI calls this Archive/Archived; `removed` remains the persisted/API field for compatibility. Archiving hides a workspace and can be undone with Restore. `lib/workspace-store.ts` serializes field-level updates and writes atomically; `/api/workspaces` exposes GET/PATCH only; there is no legacy browser import endpoint. Metadata never grants filesystem access or deletes directories/sessions.
- `hooks/useWorkspaceRegistry.ts` loads server records and refreshes on focus and every 15 seconds. Legacy custom/hidden workspace localStorage entries are ignored and left untouched (no migration or cleanup). Workspace list membership comes from session project roots, workspaces with nonempty local drafts, and the currently open directory. After switching away, a sessionless workspace remains listed until its last draft is cleared. Tag, archived state and trust alone do not retain it. Choosing a directory alone does not write a registry entry; metadata and trust settings remain independent and are not deleted when a list entry disappears.
- `AllWorkspacesModal` owns search and status/tag grouping. Search is a case-insensitive whole-phrase substring, not separate space-delimited tokens. Tag mode has one non-collapsible section per tag (including Untagged); active workspaces precede archived ones within the same section, with each status sorted by name. Rows show the tag prefix only in status mode, because tag mode already labels the section. Status grouping forces Archived open during search.
- The sidebar keeps five rows: up to four workspaces + See all, or four workspaces + More with See all pinned in a non-scrolling footer below a separator. Only the workspace list above that footer scrolls. Tags precede workspace names; tag editing is shared via `WorkspaceTagDialog`.
- "Use default directory" creates `<default-workspace-parent>/pi-cwd-<YYYYMMDD>` and saves it with the automatic `DEFAULT_WORKSPACE_TAG` (`default`). The client sends that tag as `tagIfEmpty`, so a tag already stored — by this or another client — is never overwritten.

### Modal backdrop dismissal
- Modal backdrops use `useBackdropDismiss()` from `hooks/useBackdropDismiss.ts`. Dismiss only after the same primary pointer presses and releases outside; close on the ensuing click, not on pointerdown/up. Interior-to-exterior and exterior-to-interior drags must not dismiss.
- Hit-test both positions with `elementFromPoint()` to handle touch pointer capture; native `<dialog>` also excludes its own border/padding rectangle. Keep close buttons and Escape separate. Tests live in `lib/backdrop-dismiss.test.mjs` and `hooks/useBackdropDismiss.test.mjs`.

### Fork must preserve the source wrapper
`send("fork")` opens a separate `SessionManager` and copies the path through the selected assistant reply (inclusive) into a new file. Legacy user-entry commands retain before-user semantics. `createBranchedSession()` mutates only that separately opened manager; never call it on the live wrapper's manager. Keep the source wrapper alive, including during generation or compaction, so Fork does not abort or change the source run. Mutating runtime fork APIs must not be substituted for this source-preserving copy.

### Two kinds of branching — don't confuse them
- **Fork** (Fork button on a completed final assistant reply, not user messages, process details or streaming output): creates a new independent `.jsonl` file including that reply and its ancestor history. Shown as a child in the sidebar tree via `parentSession` header field.
- **In-session branch** (Revert button / BranchNavigator): calls `navigate_tree` within the same file and requires an idle session. Revert targets the user entry directly; SDK navigation returns its parent leaf and editor text. Multiple entries share the same `parentId`. Context requests pass that returned leaf: `?leafId=` explicitly means root, while omitting the parameter means latest history.

### Session files can be fully rewritten
`parentSession` in the header is **display metadata only** — has zero effect on chat content. Safe to `writeFileSync` the entire file (pi does this itself during migrations). Used when cascade-reparenting children on delete.

### Session usage and cost statistics
- `/api/sessions/[id]/stats` is read-only: reuse an existing wrapper or open SessionManager only; never create AgentSession/MCP/model work to read statistics. `lib/session-statistics.ts` prefers SDK full-session totals and uses `lib/session-usage.ts` for history, cost coverage/categories, and selected-leaf ancestor totals (including compacted-away spend).
- Count assistant, parent tool-result usage, standalone usage, compaction and branch-summary records. Parent usage already includes nested calls; reasoning is already in output. Use recorded costs without repricing; missing cost is not recorded zero. Ordinary tools without usage do not imply missing model billing.
- `useSessionStatistics` replaces scoped session/leaf/run snapshots on completed messages, settlement, compaction and reconnect/focus; it never increments from transient SSE bubbles. Full-session/current-branch accumulation and SDK current-context occupancy are separate. Failed refreshes retain only a matching last snapshot and flag it stale.

### ToolCall field normalization
Pi stores toolCall blocks as `{type:"toolCall", id, name, arguments}` but `ToolCallContent` uses `{toolCallId, toolName, input}`. `normalizeToolCalls()` in `lib/normalize.ts` handles this — called in both `session-reader.ts` (file load) and `ChatWindow.handleAgentEvent()` (streaming).

### Workspace tool controls
`Tools` lists built-in/extension tools separately from MCP servers. Enablement/exposure resolves per field from trusted `<cwd>/.pi/pivot-tools.json` overrides, then `<agentDir>/pivot-tools.json` global defaults, then tool-owner defaults. Same-cwd sessions share overrides; different worktrees remain independent. Codemode mode/inlineBudget uses SDK global/project `settings.json`. The Tools editor stages changes by cwd and scope. Its footer scope selector switches between global/default values and workspace-effective values; one Save button writes only that scope's edited fields. Global saves never remove workspace overrides; details omit provenance/help and Restore inheritance controls. The workspace scope is labeled With workspace override; field titles are bold there only when their current displayed/draft values differ from global/default values (compare false/0 by value). Workspace saves remove edited fields equal to global/default values, restoring inheritance; unedited fields remain untouched. Successful saves show no notice; save errors appear beside Save. `/api/tools` uses SDK metadata, global-only revisions for global saves and combined revisions for workspace saves, canonical-workspace locks and SDK-compatible file locks; batch saves merge only edited fields and roll back completed writes on failure. Global notifications reach all wrappers; workspace notifications reach only that cwd. `lib/active-tools.ts` keeps available tools as defaults but respects these rules at startup, binding, reload, idle boundaries and before prompts. Disabled tools get hidden exposure (including indirect calls); the inline workspace tool guard enforces captured per-run rules for dynamic re-registration. Never change an in-flight run's loadout, bypass permission hooks or re-enable owner-withdrawn hidden tools. Native MCP tools retain SDK activation/exposure and are managed only by MCP configuration. Historical presets/shared `tool-preset`, `toolNames`, `toolPreset` and `set_tools` remain dormant; use the normal SDK system prompt.

### Native MCP (breaking change, no migration)
- Native MCP is supplied to every SDK session, independent of legacy state. Do not offer migration, import, catalog repair, yes/no prompts, provenance tracking, migration send gates or backup recovery.
- Only SDK-native `<agentDir>/mcp.json` and trusted `<cwd>/.pi/mcp.json` are loaded. Do not convert adapter data, rewrite Library/Pack hashes, disable plugins, reuse adapter OAuth credentials or delete old markers/backups automatically. Existing user files remain untouched.
- `Tools` → MCP retains the workspace list/details layout; add/edit uses a nested dialog, global scope and disabled by default. Global default enabled state belongs in the dialog; workspace switches write native overrides without copying global credentials. Only currently enabled Packs manage MCP switches/entries: derive ownership from enabled Pack IDs and their latest native definitions. Receipts only record previously applied members for cleanup; deleted Packs and stale receipts never grant ownership. Ignore historical managed-name ledgers and disabled Packs. Last-owner removal/disable releases editor protection and removes only a still-true workspace enabled override, pruning an empty entry while preserving user changes, definitions and other override fields. Pack switches touch only before/after active MCP unions, never reclaim unrelated historical servers. MCP lists refresh on both global definition and workspace Pack revisions. Active Pack-managed switches/entries remain protected. `/api/mcp/servers` provides revision-checked CRUD, pure SDK validation, atomic writes and masked credential round-tripping; it does not resolve credential commands or touch `mcp-auth.json`. Saved changes notify wrappers to reload SDK resources at idle boundaries (global changes notify all; project changes only that cwd); active runs defer reload. SDK lifecycle, not editor validation, starts enabled servers. When SDK diagnostics say a third-party extension replaced native MCP, this tab shows only a centered notice. Legacy Library/adapter writes remain 501 and Packs never deploy definitions.
- `lib/native-mcp-runtime.ts` supplies named replaceable SDK built-ins and replacement diagnostics, not package-name guessing. Users disable extensions replacing `/mcp` themselves through Plugins.
- `createPivotAgentSessionServices` respects saved project trust / global policy. Teardown emits `session_shutdown` before `dispose()` to close native processes. Never restart WinSW automatically.

### Workspace trust controls
- `GET /api/workspace-trust?cwd=` reads SDK-effective trust (saved decision before global policy) without loading project resources or creating a session. The Trust button posts an explicit workspace decision; opening Tools/Packs never grants trust or changes Pack switches.
- `useWorkspaceTrust` and `WorkspaceTrustNotice` are shared by Tools and the chat Packs selector. Every Packs opening performs a fresh, uncached check regardless of existing/legacy Pack records. Unknown, failed and untrusted status disable Pack toggles; stale requests are ignored after close/cwd changes. Tools exposes the same Trust action and refreshes its MCP/tools data after success. Global tool editing remains available without workspace trust.

### Model defaults for new sessions
`GET /api/models` prefers the visible saved default, then a valid enabled-model scope in SDK order, otherwise the SDK's initial model. Do not select by the display-sorted menu order. New sessions use the returned identity and its supported thinking levels.

### SSE reconnect on page refresh mid-stream
On `ChatWindow` mount, `GET /api/agent/[id]` is called. If `state.isStreaming === true`, SSE is reconnected automatically. `thinkingLevel` and `isCompacting` are also synced from this response.

### Compaction SSE events
Newer pi emits `compaction_start` / `compaction_end`; older versions emitted `auto_compaction_start` / `auto_compaction_end`. `handleAgentEvent` accepts both sets to keep `isCompacting` in sync. Manual compact is a blocking POST — the button stays disabled until the response returns.

### Running state SSE + reconciliation
- The sidebar listens to `/api/agent/running/events`, backed by `subscribeRunningSessions()` in `lib/rpc-manager.ts`, so running badges update without polling.
- `useAgentSession` still treats per-session SSE as primary for chat events, but while a run is active it periodically calls `GET /api/agent/[id]` and also reconciles on `visibilitychange`/`online`. This fixes missed `agent_end` events from background tabs or half-open connections.
- Prompt runs use a monotonic run id; late SSE or slow reconciliation responses from an old run must be ignored so they cannot resurrect stale streaming bubbles.

### Chat and Pack ownership
- `ChatWindow` composes `useAgentSession` with `useChatViewport`. Keep DOM refs, scrolling, history paging, and completion positioning in the viewport hook; the session hook must not manipulate DOM.
- `AgentRunState` is the synchronous source of truth for run identity, reconciliation decisions, and deferred Pack reload. Keep SSE connection, event projection, and commands co-located in `useAgentSession` until they can move together behind a smaller interface.
- `WorkspacePacks` owns workspace Pack preview, apply, and unapply. `SkillsConfig` renders it and refreshes skills through `onApplied`; do not duplicate Pack mutation state there.

### Worktrees and project grouping
- `lib/worktree.ts` resolves linked worktree top-levels back to the main repo `projectRoot`; `listAllSessions()` attaches that to each `SessionInfo` so all worktrees for one repo are grouped together in the sidebar.
- Worktree operations are served by `/api/worktrees` and guarded by the same allowed-root rules as `/api/files`.
- New worktrees are created under `<repoRoot>-worktrees/<sanitized-branch>`. Existing branches are reused; otherwise `git worktree add -b` creates the branch. After a successful add, copy the main checkout's saved trust grant to the new path only if the SDK finds no trust decision there. Global policy remains a fallback; listing or switching worktrees never copies trust.
- Worktree and branch action menus inspect Git status on opening. Unpushed commits are informational. Dirty worktrees cannot be removed (409); clean worktrees support Delete and, when attached, Delete with branch. Selecting either action executes without another confirmation.
- Sessions whose cwd points at a removed worktree are inferred back into the main project instead of becoming a phantom project row.

### Native Subagents
- Settings → Subagents uses `~/.pivot-ui/subagents.json`; roles do not select tools. Children load the selected installed extensions and configured SDK built-ins, then use the ordinary workspace Tools policy (including Codemode and deferred exposure). Ignore legacy role `tools` fields in configuration and snapshots. Derive the role editor's thinking choices from the matching provider/model in the workspace catalog.
- `subagent_list_roles()` returns only enabled roles (missing role `enabled` defaults to true) as `{ role, description }` entries. `subagent_spawn({ role, title, prompt })` requires an enabled role and a task title before allocating a child. Disabling a role affects new spawns, not existing children. The same child SessionManager writes its identity, role snapshot and initial session name. Use the current session name in navigation and IDs for routing. `subagent_send` can rename the child with an explicit trimmed, nonempty `title`; otherwise preserve its current name across runs.
- Native identity (not `parentSession` or tree depth) controls the child icon and suppresses unread indicators. Children is the display label for the saved `branch` value. Opening a child on the right pairs it with its direct parent on the left; the right-panel launcher lists children separately from creatable tools. See [the guide](docs/native-subagents.zh-CN.md).

### Right-panel tools
- `RightPanel` owns file, tool and child-session tabs. It persists `{ fileTabs, toolTabs, subagentTabs, activeTabId, panelOpen }` in `localStorage` under `pi-right-panel:<projectRoot>`. Home lists the current family's children; selecting one pins its real session ID and cwd. Switching worktrees must not retarget a child tab. Files and tools keep their existing cwd rules.
- Add a same-level tool by creating one `right-panel/*Tool.tsx` feature definition (`id`, label, description, icon, component) and adding it to `right-panel/tool-registry.ts`. The registry drives the launcher, creation menu, and tool-tab icon; do not add tool-specific branches or unions to `AppShell` or `TabBar`.
- File previews are core tabs, not registered tools. `AppShell` opens chat-linked files through `RightPanelHandle`; tool components receive file and reveal callbacks through `RightPanelToolProps`.
- `right-panel-fullscreen` is application-local CSS (`fixed; inset: 0`), not browser fullscreen; the toolbar button toggles it and `Escape` exits. In fullscreen, review lists cap at 300px; Changes and History share the same non-fullscreen list width.

### Git review and workspace files
- `ReviewTool` owns Changes, branch comparison, and History. It fetches file status/diffs from `/api/git-diff`, commit summaries and one-file commit content from `/api/git-history`, and Git actions/branch data from `/api/git`.
- History's left side contains only the commit graph and subject. Selecting a commit loads its files, then selecting one file renders that file's parent-to-commit diff. Keep unified mode as the default; `InlineDiff` also supplies A/B mode.
- A/B diffs are two equal-width panes with a 160px minimum. Each pane owns horizontal overflow; do not reintroduce one shared, full-width horizontal scrollbar.
- `WorkspaceFileTree` is shared by the sidebar and File Tree tool. It supports optional mutations via `/api/workspace-files`; `revealRequest` must expand each path ancestor before selecting the file. `loadDirectory()` updates `nodesRef` when the request resolves so deep reveal traversal does not use stale tree data.
- `/api/files` remains read-only. Its `hideHidden=1` query parameter lets the workspace tree omit dotfiles; write operations belong only in `/api/workspace-files` and must remain workspace-root and symlink constrained.

### File access allow-list
- `/api/files` is intentionally not a general filesystem browser. Allowed roots come from session cwds, their resolved project roots, `~/pi-cwd-*`, and roots explicitly added with `allowFileRoot()`.
- `/api/cwd/validate`, `/api/default-cwd`, and `/api/worktrees` call `allowFileRoot()` when they make a new location browsable. Dated directories under the configured default workspace parent and legacy `~/pi-cwd-*` remain browsable after restart.

### Plugins and skills
- `/api/plugins` uses pi's `SettingsManager` + `DefaultPackageManager` for global/project package install, remove, update, enable, and disable. Disabling writes empty `extensions/skills/prompts/themes` arrays for that package entry.
- `/api/skills` uses `DefaultResourceLoader` so settings paths, package skills, and project `.agents/skills` are listed the same way the runtime sees them.
- Skill toggling edits only the `disable-model-invocation` frontmatter key on the target `SKILL.md`; keep that surgical so user formatting survives.
- `/api/skills/install` shells through `npx skills add ... --agent pi`; project installs run with the selected cwd.

### Skill packs
- The global configuration is `~/.pi/agent/skill-packs.json`; its default `libraryRoot` is `~/.pivot-ui/lib/skills`. Library skills live under `<libraryRoot>/.pi/skills/<skillKey>`, while MCP metadata lives under `<libraryRoot>/.pi/mcp-servers/<serverKey>.mcp.json`. Workspace state is `<cwd>/.pi/skill-packs.json`; Pack-managed MCP entries live in `<cwd>/.pi/mcp.json`.
- Current Packs hold Skills `{ skillKey, contentHash }` snapshots plus `nativeMcpServers: string[]` referencing already configured SDK-native names. Legacy `{ serverKey, configHash }` Library references remain untouched; a legacy MCP Pack requires an explicit native binding edit before switching. No automatic import, hash rewrite, or definition deployment.
- `lib/workspace-pack-switch.ts` owns the current APIs: canonical-cwd lock, revision compare, skill hash/native/trust validation, union-based switches and rollback. Disable preserves Skills and native definitions. Pack switches remove only recorded legacy project `settings.json` Skill exclusions and never add new exclusions; installed Skills remain normally discoverable. MCP enable writes project-local `enabled: true`; last-owner disable releases a still-true `enabled` value and prunes an empty entry, restoring global/default enablement while retaining other definition/override fields. Preserve user settings and definition/credential fields. Never call historical deletion-based unapply from these APIs.
- `lib/workspace-pack-mcp-sync.ts` reconciles enabled Packs' live native membership against applied receipts under the shared workspace lock, without copying Skills or definitions. It releases old enabled overrides, validates additions independently, records pending names and a membership revision, and commits with conflict detection/rollback. `workspace-pack-mcp-scheduler.ts` fans definition changes out to known, accessible, trusted workspaces; activation (`POST /api/workspace-skill-packs/sync`), startup/idle boundaries and project MCP edits catch up missed changes. GETs stay read-only, untrusted directories are not written, and invalid additions do not block unrelated releases. Config corruption must fail closed. Clients show sync errors/pending servers and deferred runtime application.
- Native definitions are editable through the MCP editor; retired adapter Library writes remain blocked with 501. Pack reference selection and workspace-local on/off do not deploy definitions. Project editor writes use the same canonical workspace lock as Pack changes; Pack-managed enabled fields and entries cannot be changed/deleted there.
- Packs are workspace-level switches shared by every session with the same actual cwd, not per-session presets. There is no new-session/workspace inheritance or prepare-on-send gate; ignore and retain old browser inheritance data. Different directories and worktrees stay independent.
- Server `workspace-pack-events` notifies all same-cwd wrappers; `rpc-manager` deduplicates revision reload and defers running/compacting/pending sessions until the operation finishes. Await resource reload before new prompts. Client `useWorkspacePackRevision` synchronizes pages; `useAgentSession` owns commands refresh via `reload_workspace_packs`. Do not add competing reload effects in `ChatWindow`.
- Tests: `lib/workspace-pack-switch.test.mjs`, `lib/native-mcp-breaking.test.mjs`, `lib/content-hash.test.mjs`, `lib/skill-library.test.mjs`, `lib/mcp-library.test.mjs`, `lib/skill-packs-store.test.mjs`, `lib/workspace-packs.test.mjs`, `lib/skill-pack-apply.test.mjs`, `lib/mcp-pack-apply.test.mjs`, and `components/ChatWindow.test.mjs`. See `docs/skill-packs.md` for the implementation-level behavior.

### Auth and model config
- `ModelsConfig` combines models from `~/.pi/agent/models.json` with provider auth status from pi's `ModelRuntime`.
- OAuth/device-code/manual-code flows are streamed by `GET /api/auth/login/[provider]`; manual code responses POST back with a short-lived token stored in `globalThis.__piLoginCallbacks`.
- API-key routes persist keys through `lib/auth-store.ts` (a file-backed `CredentialStore` writing `~/.pi/agent/auth.json` in pi's format; pi 0.84 no longer exports `AuthStorage`). Status endpoints must never return the raw key.
- The model test route is `app/api/models-config/test/route.ts`; `app/api/models/test/` is not a real route.

### Completion sound
- `hooks/useAudio.ts` reads the shared completion-sound preference and reuses one `AudioContext`.
- Browser autoplay policy means sound must be unlocked from a user gesture; `ChatInput` calls the unlock hook from interactive controls, and `ChatWindow` plays the tone from `onAgentEnd`.

### Exported session HTML
- `/api/sessions/[id]/export` returns the installed Pi SDK's exported HTML directly. The SDK's template handles deep session trees iteratively; do not patch the generated HTML. Preserve CLI export, the internal exporter fallback, offline mode, timeout, temporary-file cleanup, and download filenames.

## Pi Session File Format

Location: `~/.pi/agent/sessions/<encoded-cwd>/<timestamp>_<uuid>.jsonl`

```jsonl
{"type":"session","version":3,"id":"<uuid>","timestamp":"...","cwd":"/path","parentSession":"/abs/path/to/parent.jsonl"}
{"type":"model_change","id":"<8hex>","parentId":null,"provider":"zenmux","modelId":"claude-sonnet-4-6","timestamp":"..."}
{"type":"message","id":"<8hex>","parentId":"<8hex>","message":{"role":"user","content":"..."}}
{"type":"message","id":"<8hex>","parentId":"<8hex>","message":{"role":"assistant","content":[...],...}}
{"type":"message","id":"<8hex>","parentId":"<8hex>","message":{"role":"toolResult","toolCallId":"...","content":[...]}}
{"type":"compaction","id":"<8hex>","parentId":"<8hex>","summary":"...","firstKeptEntryId":"<8hex>","tokensBefore":N}
{"type":"session_info","id":"...","parentId":"...","name":"user-defined name"}
```

`entryIds[]` in `SessionContext` is a parallel array to `messages[]` — maps each displayed message back to its `.jsonl` entry id, used for fork and navigate_tree calls.

---

## CSS Variables (`app/globals.css`)

```
--bg --bg-panel --bg-hover --bg-selected --border
--text --text-muted --text-dim
--accent --user-bg --tool-bg
--font-mono
```

## Localization

- UI strings use `useI18n()` with paired keys in `lib/i18n/en.ts` and `lib/i18n/zh.ts`; keep Skills, MCP, Packs, Plugins, Models, and Provider in English unless directed otherwise.
- The provider receives the server preference snapshot during SSR, so the initial locale is shared across devices and hydration remains stable.

## Agent skills

### Issue tracker

Issues are tracked as GitHub issues in `sincw/pivot-ui`; use the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical roles using their default label strings (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context — `CONTEXT.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

---

## Agent File Writing Rules

When creating or rewriting large files:

- Prefer **chunked writes**: never emit more than **~2000 characters** in a single write call.
- Build the file in order — scaffold first, then append or edit remaining sections.
- For existing files, prefer surgical `edit` patches over full rewrites.
- Keep each chunk self-contained and valid at the point of writing (no half-open strings/blocks left dangling across chunks unless immediately closed by the next edit).
