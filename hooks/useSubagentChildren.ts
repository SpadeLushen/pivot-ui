"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { SessionInfo } from "@/lib/types";

export interface SubagentChildItem {
  info: SessionInfo;
  childId: string;
  name: string;
  runId: string;
  state: string;
  pending: number;
  waitingForApproval: boolean;
  stopReason?: string;
}

export interface SubagentChildrenResult {
  children: SubagentChildItem[];
  loading: boolean;
  loaded: boolean;
  error: boolean;
  refresh: () => void;
  removeChild: (childId: string) => void;
}

const EMPTY_CHILDREN: SubagentChildItem[] = [];

export function subagentStatusKey(item: Pick<SubagentChildItem, "waitingForApproval" | "stopReason" | "state">): string {
  const state = item.waitingForApproval
    ? "approval"
    : item.stopReason === "user_stop"
      ? "userStop"
      : item.stopReason === "parent_stop"
        ? "parentStop"
        : item.state;
  return `panel.child.${state}`;
}

export function useSubagentChildren(
  parentId: string | null,
  enabled = true,
  refreshKey?: number,
): SubagentChildrenResult {
  const [batch, setBatch] = useState<{ parentId: string; rows: SubagentChildItem[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const revisionRef = useRef(0);

  const fetchChildren = useCallback(async (silent = false) => {
    const requestId = ++revisionRef.current;
    if (!parentId || !enabled) {
      if (!parentId) setBatch(null);
      setLoading(false);
      setError(false);
      return;
    }
    if (!silent) setLoading(true);
    try {
      const response = await fetch(`/api/subagents?parentId=${encodeURIComponent(parentId)}`, {
        cache: "no-store",
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as { children?: SubagentChildItem[] };
      if (requestId !== revisionRef.current) return;
      setBatch({ parentId, rows: Array.isArray(data.children) ? data.children : [] });
      setError(false);
    } catch {
      if (requestId !== revisionRef.current) return;
      setError(true);
    } finally {
      if (requestId === revisionRef.current) setLoading(false);
    }
  }, [parentId, enabled]);

  useEffect(() => {
    if (!parentId || !enabled) {
      if (!parentId) setBatch(null);
      setLoading(false);
      setError(false);
      return;
    }
    void fetchChildren(batch?.parentId === parentId);
    const onFocus = () => {
      if (document.visibilityState === "visible") void fetchChildren(true);
    };
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && document.hasFocus()) void fetchChildren(true);
    }, 3000);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      revisionRef.current++;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
    // Intentionally exclude batch from deps so updates don't restart polling.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchChildren, parentId, enabled, refreshKey]);

  const refresh = useCallback(() => {
    void fetchChildren(false);
  }, [fetchChildren]);

  const removeChild = useCallback((childId: string) => {
    setBatch((current) => {
      if (!current?.rows.some((item) => item.childId === childId)) return current;
      return { ...current, rows: current.rows.filter((item) => item.childId !== childId) };
    });
  }, []);

  const loaded = Boolean(parentId && batch?.parentId === parentId);
  return {
    children: loaded ? batch!.rows : EMPTY_CHILDREN,
    loading,
    loaded,
    error,
    refresh,
    removeChild,
  };
}
