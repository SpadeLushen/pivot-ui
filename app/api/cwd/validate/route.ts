import { NextResponse } from "next/server";
import { stat } from "node:fs/promises";
import { homedir } from "os";
import { isAbsolute, resolve } from "path";
import { resolveSessionProject } from "@/lib/worktree";
import { allowFileRoot } from "@/lib/allowed-roots";

function normalizeCwd(cwd: string): string {
  if (cwd === "~") return homedir();
  if (cwd.startsWith("~/")) return resolve(homedir(), cwd.slice(2));
  return isAbsolute(cwd) ? cwd : resolve(cwd);
}

// POST /api/cwd/validate  body: { cwd: string }
// Validates a candidate workspace before the UI selects it.
export async function POST(req: Request) {
  try {
    const body = await req.json() as { cwd?: unknown };
    const cwd = typeof body.cwd === "string" ? body.cwd.trim() : "";

    if (!cwd) {
      return NextResponse.json({ error: "Path is required" }, { status: 400 });
    }

    const normalizedCwd = normalizeCwd(cwd);
    let directory;
    try {
      directory = await stat(normalizedCwd);
    } catch {
      return NextResponse.json({ error: `Directory does not exist: ${cwd}` }, { status: 400 });
    }

    if (!directory.isDirectory()) {
      return NextResponse.json({ error: `Path is not a directory: ${cwd}` }, { status: 400 });
    }

    const { projectRoot } = await resolveSessionProject(normalizedCwd);
    if (req.signal.aborted) return new Response(null, { status: 204 });
    allowFileRoot(normalizedCwd);
    return NextResponse.json({ success: true, cwd: normalizedCwd, projectRoot });
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
