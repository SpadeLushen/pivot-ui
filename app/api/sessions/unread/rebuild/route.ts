import { NextResponse } from "next/server";
import { rebuildCorruptUnreadState } from "@/lib/session-unread";

export async function POST() {
  try {
    return NextResponse.json(rebuildCorruptUnreadState());
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
