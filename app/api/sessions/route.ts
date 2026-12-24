import { NextResponse } from "next/server";
import { listSessionsForSidebar } from "@/lib/session-reader";
import { requestSessionSearchSync } from "@/lib/session-search";
import { getErrorRpcSessionIds, getRunningRpcSessionIds } from "@/lib/rpc-manager";
import { readArchivedSessionIds } from "@/lib/session-archive";
import { readUnreadSnapshot } from "@/lib/session-unread";

export async function GET() {
  try {
    const sessions = await listSessionsForSidebar();
    requestSessionSearchSync();
    // A damaged archive must not block browsing the underlying Pi sessions.
    let archivedSessionIds: string[] | null = null;
    try {
      const archived = readArchivedSessionIds();
      // Ignore legacy archive entries for children without rewriting user data on GET.
      archivedSessionIds = sessions.filter((s) => !s.subagent && archived.has(s.id)).map((s) => s.id);
    } catch (error) {
      console.error("[pivot-ui] failed to read session archive:", error);
    }
    return NextResponse.json({
      sessions,
      archivedSessionIds,
      runningSessionIds: getRunningRpcSessionIds(),
      ...readUnreadSnapshot(),
      errorSessionIds: getErrorRpcSessionIds(),
    });
  } catch (error) {
    return NextResponse.json(
      { error: String(error) },
      { status: 500 }
    );
  }
}
