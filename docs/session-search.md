# Session text search

## Search the open chat

Use the magnifying glass in the chat toolbar. Results show user and assistant
text from the current branch's chat view, newest first. This includes earlier
pages, collapsed process messages and live assistant text. Thinking, tool
records, images and attachment bodies are excluded. Other branches and turns
replaced by compaction are outside the current view.

Click a result or use ↑/↓ and Enter to jump to it. The chat loads the target
page, opens any containing process group and briefly highlights the message.
Escape closes search. The main and right-panel chats search independently,
in memory, even when the workspace text cache is off.

## Search across sessions

Session JSONL files remain the source of truth. SQLite is an optional,
rebuildable text cache, disabled by default. It uses Node's built-in
`node:sqlite` (Node 22.13+ recommended; Node 24 supported), without FTS
or trigram dependencies.

Settings → Storage controls enablement, database location, size and rebuilding.
The default path is `~/.pivot-ui/session-search.sqlite`. Search preferences are
shared; lifecycle changes go through `/api/session-search`, not the general
preferences patch API.

Only user/assistant message text is cached, across saved branches. Thinking,
tool records, images and user `<file>…</file>` attachment blocks are excluded.
The cache stores lowercase text for literal, Unicode-aware case-insensitive
substring matching, plus the original text when it differs and the message's
position in the JSONL file. Version 1 caches rebuild automatically on first
use. No model requests or attachment parsing are performed.

A background scan checks file size, mtime and ctime. Changed files are read
asynchronously and replaced transactionally, only if their fingerprint remains
stable. JSONL files without a valid session header, such as extension logs,
are skipped. Deleted files are pruned. Completion events request a scan; a
30-second timer covers external changes. After a valid session header, the
indexer skips malformed JSON lines and indexes valid records on either side
without modifying the session file. Completing a partial last line changes
the file fingerprint, so the next scan picks it up.

Lifecycle operations are serialized. Cancellation is awaited before rebuilding,
moving or deleting. SQLite uses DELETE journaling so a closed cache is one file.
Migration rejects existing destinations (including sidecars), uses exclusive
copying for cross-volume moves, and retains the source until the new copy is
validated and its path saved. Disabling clears text before attempting deletion;
filesystem errors are reported without changing original session files.

The sidebar and All workspaces debounce for 500 ms, keep title matching available when
content search is disabled, and ignore obsolete requests. Sidebar results stay
within the selected workspace. Both surfaces list matching session titles
before message-only hits, newest modified first within each tier.

Both searches include regular and archived sessions, regardless of the
current list. An archive icon marks archived results. Opening a result from
the other list closes the search and switches lists without changing the
session's archive status. Opening a result from All workspaces also clears
any previous sidebar query and expands the selected session's ancestors.
Subagent visibility settings still apply.

In the sidebar, use ↑/↓ between session titles and Enter or Space to open
a session. Escape closes the search field and returns focus to Search.
On touchscreens, open **More actions** on a row to archive, restore,
rename, or delete it.

Within each status/tag group, All workspaces ranks workspaces by their best
hit: name, path, session title, message, then tag-only. Ties use workspace
name and path. Only this view requests `previews=1`: for each session with
a message hit, it shows one line around the match in the last matching
message in file order, even when the title also matches. Indexing progress
warns that content results may be incomplete.
