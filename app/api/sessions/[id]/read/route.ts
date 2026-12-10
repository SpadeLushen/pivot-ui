import { NextResponse } from "next/server";
import { clearRpcSessionError } from "@/lib/rpc-manager";
import { setUnreadSession } from "@/lib/session-unread";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const snapshot = setUnreadSession(id, null, "readable");
    if (snapshot.unreadStateCorrupt) return NextResponse.json(snapshot, { status: 409 });
    clearRpcSessionError(id);
    return NextResponse.json(snapshot);
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
