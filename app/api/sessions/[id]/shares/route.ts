import { readSessionHeader, resolveSessionPath } from "@/lib/session-reader";
import { copyShare, issueShare, listShares, revokeShare, updateShare, type Expiry } from "@/lib/share-store";

type Context = { params: Promise<{ id: string }> };
const headers = { "Cache-Control": "private, no-store" };
const invalid = () => Response.json({ error: "Invalid share options" }, { status: 400, headers });

const unavailable = () => Response.json({ error: "Share unavailable" }, { status: 404, headers });

function parseExpiry({ mode, expiresAt, idleMinutes }: Record<string, unknown>): Expiry | undefined {
  if (mode === "fixed" && typeof expiresAt === "number" && Number.isSafeInteger(expiresAt)) {
    return { mode, expiresAt };
  }
  if (mode === "idle" && typeof idleMinutes === "number" && Number.isSafeInteger(idleMinutes) && idleMinutes > 0) {
    return { mode, idleMinutes };
  }
}

// Owner endpoints stay behind the ordinary gateway. Listing only returns metadata.
export async function GET(_req: Request, { params }: Context) {
  const { id } = await params;
  return Response.json({ links: listShares(id) }, { headers });
}

export async function POST(req: Request, { params }: Context) {
  const { id } = await params;
  if (req.headers.get("content-type")?.split(";")[0] !== "application/json") return invalid();
  const body = await req.json().catch(() => null);
  if (body?.action === "copy") {
    if (typeof body.link !== "string" || !body.link) return invalid();
    const result = copyShare(id, body.link);
    return result ? Response.json(result, { headers }) : unavailable();
  }
  if (body?.access !== "read" && body?.access !== "write") return invalid();
  const expiry = parseExpiry(body);
  if (!expiry) return invalid();

  const file = await resolveSessionPath(id);
  if (!file || readSessionHeader(file)?.id !== id) {
    return Response.json({ error: "Session not found" }, { status: 404, headers });
  }
  const result = issueShare(id, file, body.access, expiry);
  return result ? Response.json(result, { status: 201, headers }) : invalid();
}

export async function PATCH(req: Request, { params }: Context) {
  const { id } = await params;
  const link = new URL(req.url).searchParams.get("link");
  if (!link || req.headers.get("content-type")?.split(";")[0] !== "application/json") return invalid();
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Object.keys(body).some(key =>
    !["access", "mode", "expiresAt", "idleMinutes"].includes(key))) return invalid();
  const { access, mode, expiresAt, idleMinutes } = body;
  if (access !== undefined && access !== "read" && access !== "write") return invalid();
  const expiry = parseExpiry(body);
  if (!expiry && (access === undefined || mode !== undefined || expiresAt !== undefined || idleMinutes !== undefined)) {
    return invalid();
  }
  const info = updateShare(id, link, access, expiry);
  if (info === null) return invalid();
  return info ? Response.json({ info }, { headers }) : unavailable();
}

export async function DELETE(req: Request, { params }: Context) {
  const { id } = await params;
  const link = new URL(req.url).searchParams.get("link");
  if (!link) return invalid();
  revokeShare(id, link);
  return new Response(null, { status: 204, headers });
}
