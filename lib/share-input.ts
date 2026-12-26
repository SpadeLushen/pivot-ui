import { randomUUID } from "node:crypto";
import { open, unlink } from "node:fs/promises";
import { join } from "node:path";
import { ensureAttachmentsDir, getMaxAttachmentBytes, sanitizeAttachmentFilename } from "./attachment-config";
import { MAX_SHARE_FILES } from "./share-types";

// Leave room for multipart headers and message text under the 25 MB proxy limit.
export const shareUploadLimit = () => Math.min(getMaxAttachmentBytes(), 20 * 1024 * 1024);

interface ShareInput {
  message: string;
  files: File[];
}

export async function parseShareInput(req: Request): Promise<ShareInput | 400 | 413 | 415> {
  const type = req.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  let message = "";
  const files: File[] = [];
  if (type === "application/json") {
    const body = await req.json().catch(() => null);
    if (typeof body?.message !== "string" || Object.keys(body).length !== 1) return 400;
    message = body.message;
  } else if (type === "multipart/form-data") {
    const limit = shareUploadLimit();
    if (Number(req.headers.get("content-length")) > limit + 1024 * 1024) return 413;
    const form = await req.formData().catch(() => null);
    if (!form || form.getAll("message").length > 1) return 400;
    let bytes = 0;
    for (const [key, value] of form) {
      if (key === "message" && typeof value === "string") {
        message = value;
        continue;
      }
      if (key !== "file" || !(value instanceof File) || !value.name.trim() || !value.size) return 400;
      bytes += value.size;
      if (files.length >= MAX_SHARE_FILES || bytes > limit) return 413;
      files.push(value);
    }
  } else return 415;

  if ((!message.trim() && !files.length) || message.length > 65_536 || /^[\/!]/.test(message.trimStart())) return 400;
  return { message, files };
}

// API clients often send application/octet-stream. Only embed known raster
// formats; everything else, including SVG, is a regular file for the agent.
function imageMime(bytes: Buffer) {
  if (bytes.length < 12) return;
  const prefix = bytes.toString("hex", 0, 8);
  if (prefix === "89504e470d0a1a0a") return "image/png";
  if (prefix.startsWith("ffd8ff")) return "image/jpeg";
  if (prefix.startsWith("474946383761") || prefix.startsWith("474946383961")) return "image/gif";
  if (prefix.startsWith("52494646") && bytes.toString("latin1", 8, 12) === "WEBP") return "image/webp";
}

// Keep only files belonging to accepted prompts. No client-supplied path
// or separate upload handle can be reused across sessions.
export async function deliverShareInput(input: ShareInput, send: (prompt: {
  message: string;
  images: { type: "image"; data: string; mimeType: string }[];
}) => Promise<unknown>) {
  const saved: string[] = [];
  const parts = [input.message];
  const images: { type: "image"; data: string; mimeType: string }[] = [];
  try {
    for (const file of input.files) {
      const data = Buffer.from(await file.arrayBuffer());
      const mimeType = imageMime(data);
      if (mimeType) {
        images.push({ type: "image", mimeType, data: data.toString("base64") });
        continue;
      }

      const name = sanitizeAttachmentFilename(file.name);
      // Retain the extension and stay below common 255-byte filesystem limits.
      const suffix = Array.from(name).slice(-52).join("").replace(/[. ]+$/, "") || "attachment";
      const path = join(ensureAttachmentsDir(), `${randomUUID()}-${suffix}`);
      const handle = await open(path, "wx", 0o600);
      saved.push(path);
      try { await handle.writeFile(data); }
      finally { await handle.close(); }
      parts.push(`<file name="${name}">${path}</file>`);
    }
    await send({ message: parts.filter(Boolean).join("\n"), images });
  } catch (error) {
    await Promise.allSettled(saved.map(path => unlink(path)));
    throw error;
  }
}
