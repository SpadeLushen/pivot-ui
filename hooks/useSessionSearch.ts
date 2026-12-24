"use client";

import { useEffect, useMemo, useState } from "react";
import { usePreferences } from "@/lib/preferences-context";
import type { SessionSearchResult } from "@/lib/session-search-types";

export function useSessionSearch(query: string, includePreviews = false) {
  const { preferences } = usePreferences();
  const enabled = preferences["session-search-enabled"];
  const [debouncedPhrase, setDebouncedPhrase] = useState("");
  // Clearing search should reveal the destination list without waiting for the debounce.
  const phrase = query.trim() ? debouncedPhrase : "";
  const [result, setResult] = useState<{ query: string; path: string; ids: string[]; previews?: SessionSearchResult["previews"]; indexing: boolean; error: string }>({
    query: "", path: "", ids: [], indexing: false, error: "",
  });
  useEffect(() => {
    if (!query.trim()) {
      setDebouncedPhrase("");
      return;
    }
    const timer = setTimeout(() => setDebouncedPhrase(query.trim()), 500);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    if (!enabled || !phrase) {
      setResult({ query: "", path: "", ids: [], indexing: false, error: "" });
      return;
    }
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const response = await fetch("/api/session-search?q=" + encodeURIComponent(phrase) + (includePreviews ? "&previews=1" : ""), {
          signal: controller.signal, cache: "no-store",
        });
        const data = await response.json() as Partial<SessionSearchResult> & { error?: string };
        if (!response.ok) throw new Error(data.error ?? String(response.status));
        if (controller.signal.aborted) return;
        setResult({ query: phrase, path: preferences["session-search-path"], ids: data.ids ?? [], previews: data.previews, indexing: data.status?.indexing ?? false, error: data.status?.error ?? "" });
        timer = setTimeout(() => void load(), data.status?.indexing ? 2000 : 15_000);
      } catch (error) {
        if (controller.signal.aborted) return;
        setResult({ query: phrase, path: preferences["session-search-path"], ids: [], indexing: false, error: String(error) });
        timer = setTimeout(() => void load(), 15_000);
      }
    };
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [phrase, enabled, includePreviews, preferences["session-search-path"]]);
  const current = enabled && result.query === phrase && result.path === preferences["session-search-path"] ? result : null;
  const contentIds = useMemo(() => new Set(current?.ids), [current]);
  return {
    phrase, contentIds, enabled, previews: current?.previews,
    indexing: current?.indexing ?? false,
    error: current?.error ?? "",
    pending: query.trim() !== phrase || Boolean(enabled && phrase && !current),
  };
}
