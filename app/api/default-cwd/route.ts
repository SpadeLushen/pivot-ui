import { NextResponse } from "next/server";
import { allowFileRoot } from "@/lib/file-access";
import { readPreferences } from "@/lib/preferences";
import { createDefaultWorkspaceDirectory } from "@/lib/default-workspace-parent";

function isWorkspaceDate(date: string): boolean {
  if (!/^\d{8}$/.test(date)) return false;
  const iso = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}`;
  const parsed = new Date(iso);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso;
}

// POST /api/default-cwd?date=YYYYMMDD
export async function POST(req: Request) {
  try {
    // Only older clients omit the browser date and expect a UTC directory.
    const date = new URL(req.url).searchParams.get("date") ?? new Date().toISOString().slice(0, 10).replace(/-/g, "");
    if (!isWorkspaceDate(date)) {
      return NextResponse.json({ error: "Expected a valid date in YYYYMMDD format" }, { status: 400 });
    }
    const dir = createDefaultWorkspaceDirectory(readPreferences()["default-workspace-parent"], date);
    allowFileRoot(dir);
    return NextResponse.json({ cwd: dir });
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
