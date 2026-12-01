import { NextResponse } from "next/server";
import { clearRpcSessionError } from "@/lib/rpc-manager";
import { setUnreadSession } from "@/lib/session-unread";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const unreadSessions = setUnreadSession(id, null, "readable");
    clearRpcSessionError(id);
    return NextResponse.json({ unreadSessions });
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
