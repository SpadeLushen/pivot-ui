import { MissingWorkingDirectoryError } from "@/lib/missing-working-directory";
import { resolveSessionPath } from "@/lib/session-reader";
import { childIdentity } from "@/lib/subagents/identity";
import { clearRpcSessionError, getRpcSession, subscribeRunningSessions } from "@/lib/rpc-manager";
import { startRequestRpcSession } from "@/lib/request-rpc-session";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { dirname } from "node:path";

export const dynamic = "force-dynamic";

// GET /api/agent/[id]/events - SSE stream of agent events
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const clearError = new URL(req.url).searchParams.get("clearError") === "1";

  // Fast path: already-running session
  let session = getRpcSession(id);
  let child=!!session?.child;
  if (!session || !session.isAlive()) {
    const filePath = await resolveSessionPath(id);
    if (!filePath) {
      return new Response("Session not found", { status: 404 });
    }
    if (req.signal.aborted) return new Response(null, { status: 204 });
    const reader = SessionManager.open(filePath, dirname(filePath));
    child=!!childIdentity(reader.getEntries()[0],id);
    const cwd = reader.getHeader()?.cwd ?? process.cwd();
    try {
      if (!child) {
        // Reuse the parsed file only for a cold start. An expired wrapper may
        // still flush entries during teardown, so let the start lock reopen it.
        ({ session } = await startRequestRpcSession(id, filePath, cwd, undefined, undefined, undefined, session ? undefined : reader));
      }
    } catch (error) {
      // EventSource hides HTTP error bodies. Deliver the startup rejection to the pending send.
      if (MissingWorkingDirectoryError.matches(error)) {
        return new Response(`data: ${JSON.stringify({ type: "connection_rejected", code: MissingWorkingDirectoryError.code })}\n\n`, {
          headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" },
        });
      }
      return new Response(`Failed to start agent: ${error}`, { status: 500 });
    }
  }

  // Startup may outlive the tab. Do not install a heartbeat or listener after
  // the abort event already fired, or tear down a wrapper shared with a send.
  if (req.signal.aborted) return new Response(null, { status: 204 });

  // Opening a session acknowledges its previous execution error. The query is
  // used only for the explicit initial connection; automatic reconnects omit it.
  if (clearError) clearRpcSessionError(id);

  let detach: () => void;
  const stream = new ReadableStream({
    start(controller) {
      const encode = (data: unknown) => {
        const text = `data: ${JSON.stringify(data)}\n\n`;
        controller.enqueue(new TextEncoder().encode(text));
      };

      // Send initial connected event
      encode({ type: "connected", sessionId: id });

      let attached:typeof session;
      let unsubscribe:(()=>void)|undefined;
      const attach=()=>{
        const current=getRpcSession(id);
        if(current===attached)return;
        unsubscribe?.();attached=current;
        unsubscribe=current?.isAlive()?current.onEvent(encode):undefined;
      };
      // Reading a child history does not load its model/extensions. Follow the
      // existing registry even when its next round starts from the parent.
      const unwatch=child?subscribeRunningSessions(attach):undefined;
      attach();

      // Heartbeat every 30s to prevent server/proxy timeout (Next.js default ~120-150s)
      const heartbeat = setInterval(() => {
        try {
          controller.enqueue(new TextEncoder().encode(":\n\n"));
        } catch {
          // controller already closed
        }
      }, 30_000);

      const abort = () => {
        detach();
        controller.close();
      };
      detach = () => {
        req.signal.removeEventListener("abort", abort);
        clearInterval(heartbeat);
        unwatch?.();
        unsubscribe?.();
      };
      req.signal.addEventListener("abort", abort, { once: true });
    },
    cancel() { detach(); },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
