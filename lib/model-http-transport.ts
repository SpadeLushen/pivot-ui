import { AsyncLocalStorage } from "node:async_hooks";
import { EventEmitter } from "node:events";
import { Agent, Client, Pool, EnvHttpProxyAgent, fetch as httpFetch, type Dispatcher } from "undici";
import type { ModelRuntime, SettingsManager } from "@earendil-works/pi-coding-agent";

type Send = typeof fetch;
const state = globalThis as typeof globalThis & {
  __pivotModelFetchRoute?: AsyncLocalStorage<Send>;
  __pivotModelFetchRouter?: Send;
};
const route = state.__pivotModelFetchRoute ??= new AsyncLocalStorage<Send>();

// Install once, before extensions load, a pass-through global fetch. Extensions
// that wrap globalThis.fetch (bili, pi-proxy) stay above it; only model requests
// issued inside a session context reach that session's dispatcher at the bottom.
export function installModelFetchRouter() {
  if (state.__pivotModelFetchRouter) return;
  const base = globalThis.fetch;
  const router: Send = (input, init) => {
    const send = route.getStore();
    // An upstream wrapper that chose its own dispatcher keeps the host fetch.
    const own = init && (init as { dispatcher?: unknown }).dispatcher;
    return send && !own ? send(input, init) : base(input, init);
  };
  state.__pivotModelFetchRouter = router;
  globalThis.fetch = router;
}

const isLoopback = (input: Parameters<Send>[0]) => {
  try {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    return url.hostname === "localhost" || url.hostname === "[::1]" || /^127\.\d+\.\d+\.\d+$/.test(url.hostname);
  } catch { return false; }
};

// Pi's CLI applies the global httpProxy setting to HTTP(S)_PROXY. Pivot hosts
// Next.js in the same process, so pass it to the session dispatcher instead.
function proxySetting(settings: SettingsManager) {
  const value = settings.getGlobalSettings().httpProxy?.trim();
  return value || undefined;
}

export function bindModelHttpTransport(runtime: ModelRuntime, settings: SettingsManager) {
  let pool: { key: string; proxied: Dispatcher; direct: Dispatcher } | undefined;
  const close = (dispatcher: Dispatcher) => {
    void dispatcher.close().catch(error => console.warn("Model HTTP pool close failed", error));
  };
  const retire = () => { if (pool) { close(pool.proxied); close(pool.direct); } pool = undefined; };
  const dispatchers = () => {
    const ms = settings.getHttpIdleTimeoutMs();
    const proxy = proxySetting(settings);
    const key = `${ms}\0${proxy ?? ""}`;
    if (pool?.key === key) return pool;
    retire();
    // A mid-stream disconnect already rejects the reader. As in Pi's CLI,
    // consume the additional undici Client error event instead of crashing Node.
    const guarded = <T extends Dispatcher>(dispatcher: T) => {
      EventEmitter.prototype.on.call(dispatcher, "error", () => {});
      return dispatcher;
    };
    const client = (origin: URL | string, opts: object) => guarded(new Client(origin, opts));
    const options = { headersTimeout: ms, bodyTimeout: ms, allowH2: false,
      connect: { autoSelectFamilyAttemptTimeout: 2000 }, clientFactory: client,
      factory: (origin: URL | string, opts: object) => "connections" in opts && opts.connections === 1
        ? client(origin, opts) : guarded(new Pool(origin, { ...opts, factory: client })),
    };
    pool = {
      key,
      proxied: guarded(new EnvHttpProxyAgent({ ...options, proxyTunnel: true,
        ...(proxy ? { httpProxy: process.env.http_proxy ?? process.env.HTTP_PROXY ?? proxy,
          httpsProxy: process.env.https_proxy ?? process.env.HTTPS_PROXY ?? proxy } : {}) })),
      // Local proxies such as bili's must never be tunnelled through an upstream proxy.
      direct: guarded(new Agent(options)),
    };
    return pool;
  };
  const modelFetch: Send = (input, init) => {
    const { proxied, direct } = dispatchers();
    const dispatcher = isLoopback(input) ? direct : proxied;
    // Wrappers above may pass the host's Request class, which npm undici rejects.
    if (typeof input !== "string" && !(input instanceof URL)) {
      const { url, method, headers, body, signal, redirect } = input;
      return (httpFetch as unknown as Send)(url, { method, headers, body, signal, redirect,
        ...(body ? { duplex: "half" } : {}), ...init, dispatcher } as RequestInit);
    }
    return (httpFetch as unknown as Send)(input, { ...init, dispatcher } as RequestInit);
  };
  const stream = runtime.streamSimple;
  runtime.streamSimple = (model, context, options) => route.run(modelFetch, () => stream.call(runtime, model, context, options));
  return () => { runtime.streamSimple = stream; retire(); };
}
