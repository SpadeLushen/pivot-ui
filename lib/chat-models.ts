"use client";

import type { ModelsData } from "./models-cache";
import type { ModelCatalogRefreshStatus } from "./model-refresh-types";

export type ChatModels = ModelsData & {
  partial?: boolean;
  catalogGeneration: number;
  openRouterCatalog?: ModelCatalogRefreshStatus;
};

export const emptyChatModels: ChatModels = {
  catalogGeneration: -1, catalogUnavailable: true,
  models: {}, modelList: [], typedCatalog: [], thinkingLevels: {}, thinkingLevelMaps: {},
  defaultModel: null, defaultThinkingLevel: null,
};

type Reader = (snapshot: ChatModels) => void;
type Load = {
  readers: Set<Reader>;
  controller: AbortController;
  delay: number;
  resume?: () => void;
  done: Promise<ChatModels | undefined>;
};

// Keep display data only. Defaults and availability are revalidated on every
// mount; a previous visit must never decide which model starts a new session.
const snapshots = new Map<string, ChatModels>();
const loads = new Map<string, Load>();
const listeners = new Map<() => Promise<void>, string>();

export function cachedChatModels(cwd: string) {
  return snapshots.get(cwd);
}

export function onChatModelsInvalidated(cwd: string, reload: () => Promise<void>) {
  listeners.set(reload, cwd);
  return () => { listeners.delete(reload); };
}

export async function invalidateChatModels(cwd?: string, keepDisplay = false) {
  if (cwd === undefined) {
    if (!keepDisplay) snapshots.clear();
    for (const load of loads.values()) { load.resume?.(); load.controller.abort(); }
    loads.clear();
  } else {
    if (!keepDisplay) snapshots.delete(cwd);
    const load = loads.get(cwd);
    load?.resume?.();
    load?.controller.abort();
    loads.delete(cwd);
  }
  const pending: Promise<void>[] = [];
  for (const [reload, key] of listeners) {
    if (cwd === undefined || key === cwd) pending.push(reload());
  }
  await Promise.all(pending);
}

/** An explicit picker open should never wait for browsing to settle. */
export function prioritizeChatModels(cwd: string) {
  const load = loads.get(cwd);
  if (load) {
    load.delay = 0;
    load.resume?.();
  }
}

async function fetchCatalog(cwd: string, initial: boolean, signal: AbortSignal): Promise<ChatModels> {
  const url = `/api/models?cwd=${encodeURIComponent(cwd)}${initial ? "&initial=1" : ""}`;
  const res = await fetch(url, { cache: "no-store", signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function publish(cwd: string, load: Load, next: ChatModels) {
  if (loads.get(cwd) !== load) return;
  const old = snapshots.get(cwd);
  const compatible = old && old.catalogGeneration === next.catalogGeneration;
  if (compatible && !old.partial && next.partial && !next.catalogError) return;
  if (compatible && next.catalogUnavailable && !next.modelList.length && old.modelList.length) {
    next = { ...old, catalogUnavailable: true, catalogError: next.catalogError };
  }
  snapshots.delete(cwd);
  if (snapshots.size >= 16) snapshots.delete(snapshots.keys().next().value!);
  snapshots.set(cwd, next);
  for (const read of load.readers) read(next);
}

async function discover(cwd: string, load: Load) {
  const first = await fetchCatalog(cwd, true, load.controller.signal);
  if (loads.get(cwd) !== load) return;
  publish(cwd, load, first);
  if (!first.partial) return first;

  // Let history paint first. A quick pass through a workspace should not
  // launch its extensions; switching chats in the same cwd keeps this load.
  if (load.delay) await new Promise<void>(resolve => {
    const timer = setTimeout(resolve, load.delay);
    load.resume = () => { clearTimeout(timer); resolve(); };
  });
  load.resume = undefined;
  if (!load.readers.size || loads.get(cwd) !== load) return;
  const full = await fetchCatalog(cwd, false, load.controller.signal);
  if (loads.get(cwd) !== load) return;
  publish(cwd, load, full);
  return full;
}

/** An individual chat detaches without aborting other readers' requests. */
export async function loadChatModels(cwd: string, read: Reader, signal?: AbortSignal, delay = 900) {
  signal?.throwIfAborted();
  let load = loads.get(cwd);
  if (!load) {
    const current: Load = { readers: new Set(), controller: new AbortController(), delay, done: Promise.resolve(undefined) };
    loads.set(cwd, current);
    current.done = discover(cwd, current).finally(() => {
      if (loads.get(cwd) === current) loads.delete(cwd);
    });
    load = current;
  }
  if (delay < load.delay) prioritizeChatModels(cwd);
  load.readers.add(read);
  const { readers } = load;
  const detach = () => {
    if (!readers.delete(read) || readers.size) return;
    // Same-cwd remounts subscribe during the same React effect flush.
    queueMicrotask(() => {
      if (readers.size || loads.get(cwd) !== load) return;
      loads.delete(cwd);
      load.resume?.();
      load.controller.abort();
    });
  };
  signal?.addEventListener("abort", detach, { once: true });
  try {
    const result = await load.done;
    signal?.throwIfAborted();
    return result;
  } finally {
    signal?.removeEventListener("abort", detach);
    detach();
  }
}
