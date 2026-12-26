import { authorizeShare, currentAccess } from "@/lib/share-store";
import { sharedTranscript } from "@/lib/share-transcript";
import { deliverShareInput, parseShareInput } from "@/lib/share-input";
import { readSessionHeader } from "@/lib/session-reader";
import { AgentBusyError, getRpcSession } from "@/lib/rpc-manager";
import { startRequestRpcSession } from "@/lib/request-rpc-session";

const headers = { "Cache-Control": "private, no-store" };
const failure = (status: number, error: string) => Response.json({ error }, { status, headers });
const unavailable = () => failure(401, "Share unavailable");

export function GET(req: Request) {
  const grant = authorizeShare(req);
  if (!grant) return unavailable();
  try {
    const read = sharedTranscript(grant);
    const snapshot = read();
    const access = currentAccess(grant, "read");
    if (!access) return unavailable();
    return Response.json(access === snapshot.access ? snapshot : read(access), { headers });
  } catch {
    return unavailable();
  }
}

export function HEAD(req: Request) {
  const grant = authorizeShare(req);
  return new Response(null, { status: grant && currentAccess(grant, "read") ? 204 : 401, headers });
}

export async function POST(req: Request) {
  const grant = authorizeShare(req);
  if (!grant) return unavailable();
  if (grant.access !== "write") return failure(403, "Read-only share");
  const input = await parseShareInput(req);
  if (input === 415) return failure(415, "Expected application/json or multipart/form-data");
  if (input === 413) return failure(413, "Attachment count or size limit exceeded");
  if (input === 400) return failure(400, "Expected plain message or nonempty file fields; no commands");

  const { file, sessionId } = grant;
  const denied = new Error("Share unavailable");
  const readOnly = new Error("Read-only share");
  let header;
  try { header = readSessionHeader(file); } catch { return unavailable(); }
  if (header?.id !== sessionId || !header.cwd) return unavailable();
  try {
    const requireWrite = (touch = false) => {
      const access = currentAccess(grant, touch ? "write" : undefined);
      if (!access) throw denied;
      if (access !== "write") throw readOnly;
    };
    requireWrite(true);
    const existing = getRpcSession(sessionId);
    const session = existing?.isAlive() ? existing : (await startRequestRpcSession(sessionId, file, header.cwd)).session;
    const checkAccess = () => {
      requireWrite();
      if (!session.isAlive() || session.sessionId !== sessionId) throw denied;
      if (session.isRunning() || session.hasPendingInteraction()) throw new AgentBusyError();
    };
    checkAccess();
    await deliverShareInput(input, prompt =>
      session.send({ type: "prompt", ...prompt, literalInput: true }, checkAccess));
    return Response.json({ accepted: true }, { status: 202, headers });
  } catch (error) {
    if (error === denied) return unavailable();
    if (error === readOnly) return failure(403, "Read-only share");
    if (error instanceof AgentBusyError) return failure(409, "Session busy");
    return failure(503, "Could not send message");
  }
}
