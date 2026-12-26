"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { MAX_SHARE_FILES, type ShareEvent, type ShareSnapshot } from "@/lib/share-types";
import { formatBytes } from "@/lib/types";
import { SharedChatView } from "./ShareViews";

type Status = "connecting" | "connected" | "reconnecting" | "unavailable";

function request(token: string, init: RequestInit = {}) {
  return {
    ...init, credentials: "omit", cache: "no-store", redirect: "error",
    headers: { Authorization: "Bearer " + token, ...init.headers },
  } satisfies RequestInit;
}

// EventSource can't carry a Bearer header. The share stream uses one JSON
// data line per frame; decoding incrementally also handles split UTF-8.
async function readStream(token: string, signal: AbortSignal, resume: boolean, accept: (event: ShareEvent) => void) {
  const response = await fetch("/api/share/events", request(token, {
    signal, headers: resume ? { "X-Share-Resume": "1" } : {},
  }));
  if (response.status === 401) return accept({ type: "unavailable" });
  if (!response.ok || !response.body) throw new Error();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let end;
      while ((end = buffer.indexOf("\n\n")) !== -1) {
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (frame.startsWith("data: ")) accept(JSON.parse(frame.slice(6)));
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export function SharedChat() {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    const change = () => setToken(location.hash.slice(1));
    change();
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  return <Conversation key={token} token={token} />;
}

function Conversation({ token }: { token: string | null }) {
  const { t } = useI18n();
  const [status, setStatus] = useState<Status>("connecting");
  const [snapshot, setSnapshot] = useState<ShareSnapshot | null>(null);
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const unavailable = status === "unavailable";

  useEffect(() => {
    if (token === null || unavailable) return;
    if (!/^[\w-]{43}$/.test(token)) {
      setStatus("unavailable");
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    const accept = (event: ShareEvent) => {
      if (signal.aborted) return;
      if (event.type === "unavailable") {
        controller.abort();
        setStatus("unavailable");
        setSnapshot(null);
        return;
      }
      setStatus("connected");
      if (event.type === "snapshot") setSnapshot(event);
      else setSnapshot(prev => prev && ({
        ...prev, title: event.title, running: event.running, partial: event.partial,
        messages: event.messages.length ? prev.messages.concat(event.messages) : prev.messages,
      }));
    };

    const connect = async (resume: boolean) => {
      try {
        await readStream(token, signal, resume, accept);
      } catch { /* Reconnect with a fresh snapshot after transport errors. */ }
      if (signal.aborted) return;
      setStatus("reconnecting");
      timer = setTimeout(() => void connect(true), 2500);
    };
    void connect(false);

    // Passive heartbeats and automatic retries don't count as visitor activity.
    let lastTouch = Date.now();
    const activity = () => {
      const now = Date.now();
      if (now - lastTouch < 5000 || signal.aborted) return;
      lastTouch = now;
      void fetch("/api/share", request(token, { method: "HEAD", signal }))
        .then(response => { if (response.status === 401) accept({ type: "unavailable" }); })
        .catch(() => undefined);
    };
    const events = ["pointerdown", "keydown", "wheel", "touchmove", "change", "drop", "paste"];
    for (const event of events) window.addEventListener(event, activity, { passive: true });
    return () => {
      controller.abort();
      clearTimeout(timer);
      for (const event of events) window.removeEventListener(event, activity);
    };
  }, [token, unavailable]);

  function scrollToEnd() {
    const node = scrollRef.current;
    if (node && follow.current) node.scrollTop = node.scrollHeight;
  }
  useLayoutEffect(scrollToEnd, [snapshot]);

  const writable = snapshot?.access === "write" && !unavailable;
  const canSend = writable && status === "connected" && !snapshot.running && !sending
    && Boolean(draft.trim() || files.length);
  const limit = snapshot?.maxUploadBytes ?? 0;
  const limitError = () => t("share.fileLimit", { count: MAX_SHARE_FILES, size: formatBytes(limit) });

  function addFiles(selection: FileList) {
    if (!writable || sending || !selection.length) return;
    const next = files.concat(Array.from(selection));
    if (next.some(file => !file.size)) return setError(t("share.emptyFile"));
    if (next.length > MAX_SHARE_FILES || next.reduce((total, file) => total + file.size, 0) > limit) {
      return setError(limitError());
    }
    setFiles(next);
    setError("");
  }

  async function send() {
    if (!token || !canSend) return;
    setSending(true);
    setError("");
    try {
      let payload: RequestInit;
      if (files.length) {
        const form = new FormData();
        if (draft.trim()) form.append("message", draft);
        for (const file of files) form.append("file", file, file.name || "attachment");
        payload = { body: form };
      } else {
        payload = { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: draft }) };
      }
      const response = await fetch("/api/share", request(token, { method: "POST", ...payload }));

      if (response.status === 401) {
        setStatus("unavailable");
        setSnapshot(null);
      } else if (response.status === 403) {
        setError(t("share.readOnlyError"));
      } else if (response.ok) {
        setFiles([]);
        setDraft(value => value === draft ? "" : value);
        follow.current = true;
        scrollToEnd();
      } else {
        setError(response.status === 413 ? limitError() : t(response.status === 409 ? "share.busyError"
          : response.status === 400 ? "share.invalidMessage" : "share.sendError"));
      }
    } catch {
      setError(t("share.sendError"));
    } finally {
      setSending(false);
    }
  }

  return (
    <div onLoadCapture={scrollToEnd}
      onDragOver={event => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = writable && !sending ? "copy" : "none";
      }}
      onDrop={event => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        addFiles(event.dataTransfer.files);
      }}
      onPaste={event => {
        if (!writable || !event.clipboardData.files.length) return;
        event.preventDefault();
        addFiles(event.clipboardData.files);
      }}
      onKeyDown={event => {
        if (event.target instanceof HTMLTextAreaElement && event.key === "Enter"
          && !event.shiftKey && !event.nativeEvent.isComposing && !window.matchMedia("(pointer: coarse)").matches) {
          event.preventDefault();
          if (!event.repeat) void send();
        }
      }}>
      {writable && <input type="file" hidden multiple ref={picker} disabled={sending}
        onChange={event => {
          if (event.target.files) addFiles(event.target.files);
          event.target.value = "";
        }} />}
      <SharedChatView
        files={files} canSend={canSend} onPick={() => picker.current?.click()}
        onRemove={index => { setFiles(prev => prev.filter((_, i) => i !== index)); setError(""); }}
        snapshot={snapshot} status={status} error={unavailable ? "" : error}
        draft={draft} onDraft={setDraft} onSend={send} sending={sending}
        scrollRef={scrollRef} onScroll={() => {
          const node = scrollRef.current;
          if (node) follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 60;
        }}
      />
    </div>
  );
}
