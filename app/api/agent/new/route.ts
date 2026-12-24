import { MissingWorkingDirectoryError } from "@/lib/missing-working-directory";
import { NextResponse } from "next/server";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { readPreferences } from "@/lib/preferences";
import { isThinkingLevelOption, supportedThinkingLevel } from "@/lib/thinking-levels";
import { randomUUID } from "crypto";
import { allowFileRoot } from "@/lib/file-access";
import { invalidateSessionListCache } from "@/lib/session-reader";
import { resolveSessionProject } from "@/lib/worktree";
import { startRequestRpcSession } from "@/lib/request-rpc-session";
import { recordSentThinkingPreference } from "@/lib/sent-thinking-preference";
// POST /api/agent/new  body: { cwd: string; type: string; message?: string; ... }
// Spawns a brand-new pi session. Most calls immediately send the first command;
// type:"ensure_session" only creates a runtime for prewarming and command discovery.
// Pi defers its session file until a user or assistant message is recorded.
// Returns { sessionId, data } where sessionId is pi's real session id.
export async function POST(req: Request) {
  try {
    const body = await req.json() as { cwd?: string; [key: string]: unknown };
    const { cwd, ...command } = body;

    if (!cwd || typeof cwd !== "string") {
      return NextResponse.json({ error: "cwd is required" }, { status: 400 });
    }

    // Use a one-time key so startRpcSession's lock doesn't conflict with real session ids
    const { provider, modelId, toolNames, toolPreset, thinkingLevel, ...promptCommand } = command as { provider?: string; modelId?: string; toolNames?: string[]; toolPreset?: unknown; thinkingLevel?: string; [key: string]: unknown };
    // Strip legacy preset fields above, but do not let them restrict new sessions.
    const tempKey = `__new__${randomUUID()}`;
    if ((provider !== undefined || modelId !== undefined)
      && (typeof provider !== "string" || !provider || typeof modelId !== "string" || !modelId)) {
      return NextResponse.json({ error: "Invalid model selection" }, { status: 400 });
    }
    if (thinkingLevel !== undefined && !isThinkingLevelOption(thinkingLevel)) {
      return NextResponse.json({ error: "Invalid thinking level" }, { status: 400 });
    }
    const requested = provider && modelId ? { provider, modelId } : undefined;
    const { session, realSessionId, catalogChanged } = await startRequestRpcSession(tempKey, "", cwd, undefined, undefined, requested);

    // Keep the files-route allowed-roots cache (see app/api/files/[...path]/route.ts)
    // in sync so the new cwd is immediately readable via /api/files. Without this,
    // a file request under a brand-new cwd would 403 for up to the cache TTL.
    allowFileRoot(cwd);
    invalidateSessionListCache();

    // Only the session knows which model discovery selected. Never apply a preview's preference to it.
    const model = session.inner.model;
    const selectedModel = model ? { provider: model.provider, modelId: model.id } : null;
    const definition = model && session.inner.modelRuntime.getModel(model.provider, model.id);
    const levels = definition ? getSupportedThinkingLevels(definition) : undefined;
    const saved = readPreferences()["model-thinking-levels"];
    const remembered = model && Object.hasOwn(saved, model.id) ? saved[model.id] : undefined;
    const level = supportedThinkingLevel(thinkingLevel ?? remembered ?? session.inner.settingsManager.getDefaultThinkingLevel() ?? "auto", levels);
    const effective = await session.send({ type: "set_thinking_level", level, returnEffective: true }) as { level: string };
    const selectedLevel = level === "auto" ? "auto" : effective.level;

    if (promptCommand.type === "ensure_session") {
      const { projectRoot, isWorktree, branch } = await resolveSessionProject(cwd);
      return NextResponse.json({
        success: true, sessionId: realSessionId, data: null, catalogChanged,
        selectedModel, thinkingLevel: selectedLevel, thinkingLevels: levels,
        workspace: { projectRoot, ...(isWorktree && branch ? { worktreeBranch: branch } : {}) },
      });
    }

    const result = await session.send(promptCommand);
    if (model && promptCommand.thinkingSelection) {
      promptCommand.thinkingSelection = { modelId: model.id, level: selectedLevel };
    }

    return NextResponse.json({ success: true, sessionId: realSessionId, data: await recordSentThinkingPreference(promptCommand, result) });
  } catch (error) {
    if (MissingWorkingDirectoryError.matches(error)) {
      return NextResponse.json({ code: MissingWorkingDirectoryError.code, error: String(error) }, { status: 409 });
    }
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
