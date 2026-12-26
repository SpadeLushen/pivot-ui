"use client";

import { useEffect, useRef, useState } from "react";
import { useBackdropDismiss } from "@/hooks/useBackdropDismiss";
import { useI18n } from "@/lib/i18n";
import { copyText } from "@/lib/clipboard";
import type { ShareAccess, ShareInfo, ShareMode } from "@/lib/share-types";
import { ShareDialogView } from "./ShareViews";

interface ShareForm {
  access: ShareAccess;
  mode: ShareMode;
  fixed: string;
  minutes: string;
}

function localDeadline(timestamp = Date.now() + 24 * 60 * 60_000) {
  const date = new Date(timestamp);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

type CopyField = "url" | "prompt";

interface Result {
  existing?: boolean;
  info: ShareInfo;
  url: string;
  prompt: string;
}

// Start the clipboard write during the click, even in browsers where waiting
// for the owner request first would lose transient user activation.
async function copyWhenReady(details: Promise<Result>, field: CopyField) {
  if (typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function") {
    const data = details.then(result => new Blob([result[field]], { type: "text/plain" }));
    const write = navigator.clipboard.write([new ClipboardItem({ "text/plain": data })]);
    await Promise.all([data, write]);
  } else {
    await copyText((await details)[field]);
  }
}

export function ShareDialog({ sessionId, title, onClose }: {
  sessionId: string;
  title: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const endpoint = `/api/sessions/${encodeURIComponent(sessionId)}/shares`;
  const dialog = useRef<HTMLDialogElement>(null);
  const backdrop = useBackdropDismiss(onClose);
  const [draft, setDraft] = useState<ShareForm>(() => ({
    access: "read", mode: "fixed", fixed: localDeadline(), minutes: "60",
  }));
  const [edit, setEdit] = useState<{ link: ShareInfo; form: ShareForm } | null>(null);
  const editing = edit?.link;
  const form = edit?.form ?? draft;
  const setForm = (change: Partial<ShareForm>) => {
    if (edit) setEdit({ ...edit, form: { ...edit.form, ...change } });
    else setDraft({ ...draft, ...change });
  };
  const [links, setLinks] = useState<ShareInfo[]>([]);
  const [result, setResult] = useState<Result | null>(null);
  const [loadingLinks, setLoadingLinks] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const busy = loadingLinks || submitting;
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<{ id: string; field: CopyField } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  useEffect(() => {
    if (result) return;
    const controller = new AbortController();
    const { signal } = controller;
    setLoadingLinks(true);
    void fetch(endpoint, { signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!signal.aborted) setLinks(data.links);
      })
      .catch(() => { if (!signal.aborted) setError(t("share.manageError")); })
      .finally(() => { if (!signal.aborted) setLoadingLinks(false); });
    return () => controller.abort();
  }, [endpoint, result, t]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 1800);
    return () => clearTimeout(timer);
  }, [copied]);

  function shareDetails({ info, token }: { info: ShareInfo; token: string }): Result {
    const guide = location.origin + "/share-api.md";
    return {
      info, url: location.origin + "/share#" + token,
      prompt: t(info.access === "write" ? "share.writePrompt" : "share.readPrompt", { guide, token }),
    };
  }

  function startEdit(link: ShareInfo) {
    setConfirming(null);
    setRowError(null);
    setCopied(null);
    setError("");
    setEdit({ link, form: {
      access: link.access,
      mode: link.idleMinutes === null ? "fixed" : "idle",
      fixed: localDeadline(link.idleMinutes === null ? link.expiresAt : undefined),
      minutes: String(link.idleMinutes ?? 60),
    } });
  }

  function finishEdit() {
    setEdit(null);
    setError("");
    requestAnimationFrame(() => {
      dialog.current?.querySelector<HTMLButtonElement>(`[data-edit-id="${editing?.id}"]`)?.focus();
    });
  }

  async function save() {
    if (busy || pending) return;
    setConfirming(null);
    setRowError(null);
    const { access, mode, fixed, minutes } = form;
    const expiresAt = new Date(fixed).getTime();
    const idleMinutes = Number(minutes);
    const changeExpiry = !editing || (mode === "fixed"
      ? editing.idleMinutes !== null || localDeadline(editing.expiresAt) !== fixed
      : editing.idleMinutes !== idleMinutes);
    const changeAccess = editing?.access !== access;
    if (!changeAccess && !changeExpiry) return finishEdit();
    if (changeExpiry && (mode === "fixed" ? !(expiresAt > Date.now())
      : !Number.isSafeInteger(idleMinutes) || idleMinutes < 1)) {
      setError(t("share.expiryError"));
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const expiry = mode === "fixed" ? { mode, expiresAt } : { mode, idleMinutes };
      const response = await fetch(editing ? `${endpoint}?link=${encodeURIComponent(editing.id)}` : endpoint, {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(changeAccess && { access }), ...(changeExpiry && expiry) }),
      });
      if (editing && response.status === 404) {
        setLinks(prev => prev.filter(link => link.id !== editing.id));
        finishEdit();
        return setError(t("share.status.unavailable"));
      }
      if (response.status === 400) return setError(t("share.expiryError"));
      if (!response.ok) throw new Error();

      const data = await response.json();
      if (editing) {
        setLinks(prev => prev.map(link => link.id === editing.id ? data.info : link));
        finishEdit();
      } else {
        setResult(shareDetails(data));
      }
    } catch {
      setError(t("share.manageError"));
    } finally {
      setSubmitting(false);
    }
  }

  function cancelRevoke() {
    if (!confirming || pending) return;
    setConfirming(null);
    setRowError(null);
    requestAnimationFrame(() => {
      dialog.current?.querySelector<HTMLButtonElement>(`[data-revoke-id="${confirming}"]`)?.focus();
    });
  }

  async function revoke() {
    const id = confirming;
    if (busy || pending || !id) return;
    setPending(id);
    setRowError(null);
    try {
      const response = await fetch(`${endpoint}?link=${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!response.ok) throw new Error();
      setLinks(previous => previous.filter(link => link.id !== id));
      setConfirming(null);
    } catch {
      setRowError({ id, message: t("share.manageError") });
    } finally {
      setPending(null);
    }
  }

  async function copyExisting(id: string, field: CopyField) {
    if (busy || pending) return;
    setPending(id);
    setConfirming(null);
    setCopied(null);
    setRowError(null);
    const details = fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "copy", link: id }),
    }).then(async response => {
      if (response.status === 404) throw new Error("unavailable");
      if (!response.ok) throw new Error();
      return shareDetails(await response.json());
    });
    const [loaded, written] = await Promise.allSettled([details, copyWhenReady(details, field)]);
    setPending(null);
    if (loaded.status === "rejected") {
      const unavailable = loaded.reason?.message === "unavailable";
      setRowError({ id, message: t(unavailable ? "share.status.unavailable" : "share.manageError") });
    } else if (written.status === "rejected") {
      setResult({ ...loaded.value, existing: true });
      setError(t("share.copyError"));
    } else {
      setCopied({ id, field });
    }
  }

  async function copy(field: CopyField) {
    if (!result) return;
    setError("");
    try {
      await copyText(result[field]);
      setCopied({ id: result.info.id, field });
    } catch {
      setError(t("share.copyError"));
    }
  }

  return (
    <dialog ref={dialog} aria-label={t(editing ? "share.editTitle" : "share.title")} {...backdrop}
      style={{ background: "transparent", border: 0, padding: 0, margin: "auto", maxWidth: "100vw", maxHeight: "100dvh" }}
      onCancel={event => {
        event.preventDefault();
        if (confirming) cancelRevoke();
        else if (!editing) onClose();
        else if (!busy) finishEdit();
      }}>
      <ShareDialogView
        title={title} {...form} onAccess={access => setForm({ access })} onMode={mode => setForm({ mode })}
        onFixed={fixed => setForm({ fixed })} onMinutes={minutes => setForm({ minutes })}
        editing={editing ?? null} onEdit={startEdit} onCancelEdit={finishEdit}
        busy={submitting} error={error} links={loadingLinks ? null : links} onClose={onClose} onSubmit={save}
        onRevoke={id => { setRowError(null); setConfirming(id); }}
        listActions={{ copied, confirming, pending, error: rowError, onCopy: copyExisting,
          onCancel: cancelRevoke, onConfirm: revoke }}
        result={result} copied={copied?.field ?? null} onCopy={copy}
        onBack={() => { setLoadingLinks(true); setResult(null); setCopied(null); setError(""); }}
      />
    </dialog>
  );
}
