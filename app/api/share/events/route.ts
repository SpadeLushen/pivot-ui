import { authorizeShare, currentAccess } from "@/lib/share-store";
import { sharedTranscript } from "@/lib/share-transcript";
import type { ShareEvent, ShareSnapshot } from "@/lib/share-types";

function sameList(left?: string[], right?: string[]) {
  return left?.length === right?.length && !left?.some((value, index) => value !== right?.[index]);
}

function change(previous: ShareSnapshot | undefined, next: ShareSnapshot): ShareEvent | undefined {
  if (!previous || previous.access !== next.access) return { type: "snapshot", ...next };
  if (previous.messages !== next.messages && !previous.messages.every((m, i) =>
    m.id === next.messages[i]?.id && m.role === next.messages[i].role && m.text === next.messages[i].text
      && sameList(m.files, next.messages[i].files) && sameList(m.images, next.messages[i].images)
  )) return { type: "snapshot", ...next }; // e.g. owner changed branches
  if (previous.messages.length === next.messages.length && previous.title === next.title
    && previous.running === next.running && previous.partial === next.partial) return;
  const { title, running, partial, messages } = next;
  return { type: "update", title, running, partial, messages: messages.slice(previous.messages.length) };
}

export function GET(req: Request) {
  const grant = authorizeShare(req);
  if (!grant || !currentAccess(grant, req.headers.get("X-Share-Resume") === "1" ? undefined : "read")) {
    return Response.json({ error: "Share unavailable" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const read = sharedTranscript(grant);
  let detach: () => void;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let previous: ShareSnapshot | undefined;
      let timer: ReturnType<typeof setTimeout>;
      let lastSent = Date.now();
      const encoder = new TextEncoder();

      const send = (event?: ShareEvent) => {
        controller.enqueue(encoder.encode(event ? `data: ${JSON.stringify(event)}\n\n` : ":\n\n"));
        lastSent = Date.now();
      };
      const close = () => {
        detach();
        controller.close();
      };
      detach = () => {
        clearTimeout(timer);
        req.signal.removeEventListener("abort", close);
      };
      // Sample the latest state so many token updates coalesce, and slow
      // consumers never queue an unbounded series of assistant messages.
      const tick = () => {
        try {
          const access = currentAccess(grant);
          if (!access) {
            send({ type: "unavailable" });
            return close();
          }
          if ((controller.desiredSize ?? 0) > 0) {
            const next = read(access);
            const event = change(previous, next);
            if (event && !currentAccess(grant)) {
              send({ type: "unavailable" });
              return close();
            }
            if (event || Date.now() - lastSent >= 15_000) send(event);
            previous = next;
          }
          timer = setTimeout(tick, previous?.running ? 150 : 1000);
        } catch {
          send({ type: "unavailable" });
          close();
        }
      };
      if (req.signal.aborted) return close();
      req.signal.addEventListener("abort", close, { once: true });
      tick();
    },
    cancel() { detach(); },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "private, no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
