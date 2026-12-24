import { childIdentity } from "@/lib/subagents/identity";
import { startRequestRpcSession } from "@/lib/request-rpc-session";
import { NextResponse } from "next/server";
import { readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "fs";
import { join } from "path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import {
  resolveSessionPath,
  resolveSessionIdByPath,
  invalidateSessionPathCache,
  invalidateSessionListCache,
  buildSessionContext,
  getLastUserMessageAt,
  readSessionHeader,
} from "@/lib/session-reader";
import { childStarting, clearRpcSessionError, getRpcSession } from "@/lib/rpc-manager";
import { setSessionArchived } from "@/lib/session-archive";
import { setUnreadSession } from "@/lib/session-unread";
import { sessionDirectoryMissing } from "@/lib/session-working-directory";
import { resolveSessionProject } from "@/lib/worktree";
import { fileStamp, readSessionChildIdentity } from "@/lib/session-file-index";

function checkDirectory(cwd: string | undefined, params: URLSearchParams) {
  if (cwd && params.has("checkCwd")) {
    try { return sessionDirectoryMissing(cwd); } catch { /* Still serve history if the check fails. */ }
  }
}

// BranchNavigator still traverses recursively, so keep the response tree shallow.
const MAX_PROJECTED_TREE_DEPTH = 200;

/**
 * Project the session tree into the shallow navigation tree sent to the client.
 * Keeps roots, branch points, and leaves while contracting single-child chains
 * without recursive traversal. Contracted entry IDs are attached to the next
 * visible node so the UI can still recognize an active leaf inside the chain.
 */
function projectTreeForResponse<T extends { entry: { id: string }; children: T[]; compressedEntryIds?: string[] }>(
  nodes: T[]
): T[] {
  const keep = new Set<T>();
  const roots = new Set(nodes);
  const seen = new Set<T>();
  const stack = [...nodes];

  while (stack.length > 0) {
    const node = stack.pop()!;
    if (seen.has(node)) continue;
    seen.add(node);

    if (
      roots.has(node) ||
      node.children.length !== 1
    ) {
      keep.add(node);
    }

    for (const child of node.children) {
      stack.push(child);
    }
  }

  const cloneNode = (node: T, compressedEntryIds?: string[]): T => ({
    ...node,
    children: [],
    ...(compressedEntryIds?.length ? { compressedEntryIds } : {}),
  });
  const projectedRoots = nodes.map((node) => cloneNode(node));
  const tasks = nodes.map((source, index) => ({
    source,
    projected: projectedRoots[index],
    depth: 1,
  }));

  const appendFlattenedKeptDescendants = (source: T, projectedParent: T) => {
    const pending = [{ node: source, compressedEntryIds: [] as string[] }];
    const flattenedSeen = new Set<T>();

    while (pending.length > 0) {
      const { node, compressedEntryIds } = pending.pop()!;
      if (flattenedSeen.has(node)) continue;
      flattenedSeen.add(node);

      if (keep.has(node)) {
        projectedParent.children.push(cloneNode(node, compressedEntryIds));
      }

      for (let i = node.children.length - 1; i >= 0; i--) {
        pending.push({
          node: node.children[i],
          compressedEntryIds: keep.has(node)
            ? []
            : [...compressedEntryIds, node.entry.id],
        });
      }
    }
  };

  while (tasks.length > 0) {
    const { source, projected, depth } = tasks.pop()!;

    for (const sourceChild of source.children) {
      let child = sourceChild;

      if (depth >= MAX_PROJECTED_TREE_DEPTH) {
        appendFlattenedKeptDescendants(child, projected);
        continue;
      }

      const compressedEntryIds: string[] = [];
      while (!keep.has(child) && child.children.length === 1) {
        compressedEntryIds.push(child.entry.id);
        child = child.children[0];
      }

      if (!keep.has(child)) {
        continue;
      }

      const projectedChild = cloneNode(child, compressedEntryIds);
      projected.children.push(projectedChild);
      tasks.push({ source: child, projected: projectedChild, depth: depth + 1 });
    }
  }

  return projectedRoots;
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    const filePath = await resolveSessionPath(id);
    if (!filePath) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }

    const searchParams = new URL(req.url).searchParams;
    const deferThinking = searchParams.has("deferThinking");
    const deferToolResultImages = searchParams.has("deferMedia");
    // Only the deferred transcript is reusable. Directory availability is
    // independent of the file stamp and must be checked even on a hit.
    const before = deferThinking && deferToolResultImages ? await fileStamp(filePath) : null;
    if (before && req.headers.get("x-pivot-history") === before.key) {
      const header = readSessionHeader(filePath);
      if (header?.id === id) return NextResponse.json({
        unchanged: true, missingCwd: checkDirectory(header.cwd, searchParams),
      }, { headers: { "Cache-Control": "no-store" } });
    }
    if (req.signal.aborted) return new Response(null, { status: 204 });
    const sm = SessionManager.open(filePath);
    const entries = sm.getEntries() as never;
    const leafId = sm.getLeafId();
    const tree = projectTreeForResponse(sm.getTree());
    const context = buildSessionContext(entries, leafId, { deferThinking, deferToolResultImages });

    const header = sm.getHeader();
    let modified = header?.timestamp ?? new Date().toISOString();
    try { modified = statSync(filePath).mtime.toISOString(); } catch { /* use header timestamp */ }
    const lastUserMessageAt = getLastUserMessageAt(entries);
    const [parentSessionId, project] = await Promise.all([
      header?.parentSession ? resolveSessionIdByPath(header.parentSession) : undefined,
      header?.cwd ? resolveSessionProject(header.cwd) : undefined,
    ]);
    const info = header ? {
      path: filePath,
      id: header.id,
      subagent: childIdentity(sm.getEntries()[0],header.id),
      cwd: header.cwd ?? "",
      projectRoot: project?.projectRoot ?? header.cwd,
      ...(project?.isWorktree && project.branch ? { worktreeBranch: project.branch } : {}),
      name: sm.getSessionName(),
      created: header.timestamp,
      modified,
      ...(lastUserMessageAt ? { lastUserMessageAt } : {}),
      messageCount: context.messages.length,
      firstMessage: context.messages.find((m) => m.role === "user")
        ? (() => {
            const msg = context.messages.find((m) => m.role === "user")!;
            const c = (msg as { content: unknown }).content;
            return typeof c === "string" ? c : (Array.isArray(c) ? (c.find((b: { type: string }) => b.type === "text") as { text: string } | undefined)?.text ?? "" : "") || "(no messages)";
          })()
        : "(no messages)",
      parentSessionId,
    } : null;

    // Do not mark a projection as reusable if the file changed while reading.
    const historyRevision = before && (await fileStamp(filePath).catch(() => null))?.key === before.key
      ? before.key : undefined;
    return NextResponse.json({
      sessionId: id,
      historyRevision,
      missingCwd: checkDirectory(header?.cwd, searchParams),
      filePath,
      info,
      leafId,
      tree,
      context,
    });
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}

// PATCH /api/sessions/[id]  body: { name: string } or { archived: boolean }
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    const { name, archived } = (await req.json().catch(() => null)) ?? {};
    const rename = typeof name === "string" && archived === undefined;
    const changeArchive = typeof archived === "boolean" && name === undefined;
    if (!rename && !changeArchive) {
      return NextResponse.json({ error: "Expected a name or an archived flag" }, { status: 400 });
    }
    const filePath = await resolveSessionPath(id);
    if (!filePath) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }
    if (changeArchive) {
      if (archived && await readSessionChildIdentity(filePath, id)) {
        return NextResponse.json({ error: "Subagent sessions cannot be archived" }, { status: 409 });
      }
      setSessionArchived(id, archived);
      return NextResponse.json({ ok: true });
    }
    const sm = SessionManager.open(filePath);
    if(childIdentity(sm.getEntries()[0],id)){
      const {session}=await startRequestRpcSession(id,filePath,sm.getCwd());
      await session.send({type:"set_session_name",name:name.trim()});
    }else sm.appendSessionInfo(name.trim());
    invalidateSessionListCache();
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}

// DELETE /api/sessions/[id]
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    const filePath = await resolveSessionPath(id);
    if (!filePath) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }

    if(childStarting(id))return NextResponse.json({error:"Stop the session before deleting it"},{status:409});
    // Read only the bounded header before deleting.
    const parentSessionPath = readSessionHeader(filePath)?.parentSession;

    // Re-attach all direct children to this session's parent (cascade re-parent)
    // Scan sibling files in the same directory
    const dir = filePath.replace(/\\/g, "/").split("/").slice(0, -1).join("/");
    try {
      const files = readdirSync(dir).filter((f) => f.endsWith(".jsonl") && join(dir, f) !== filePath);
      for (const file of files) {
        const childPath = join(dir, file);
        try {
          const content = readFileSync(childPath, "utf8");
          const lines = content.split("\n");
          const header = JSON.parse(lines[0]) as { type?: string; parentSession?: string };
          if (header.type === "session" && header.parentSession === filePath) {
            if(lines[1] && childIdentity(JSON.parse(lines[1]),(header as {id:string}).id))continue; // Preserve the immutable native parent link, including for orphans.
            // Rewrite header with new parentSession
            header.parentSession = parentSessionPath;
            lines[0] = JSON.stringify(header);
            writeFileSync(childPath, lines.join("\n"));
          }
        } catch { /* skip malformed */ }
      }
    } catch { /* skip if dir unreadable */ }

    await getRpcSession(id)?.destroyAndWait();
    clearRpcSessionError(id);
    unlinkSync(filePath);
    try { setSessionArchived(id, false); } catch (error) { console.error("[pivot-ui] failed to remove session archive entry:", error); }
    try { setUnreadSession(id, null); } catch (error) { console.error("[pivot-ui] failed to remove unread state:", error); }
    invalidateSessionPathCache(id);
    invalidateSessionListCache();
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
