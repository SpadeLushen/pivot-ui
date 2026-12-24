import { resolveModelScopeWithDiagnostics, type ModelRuntime } from "@earendil-works/pi-coding-agent";
import { trackModelCatalogRefresh, type ModelScopeDiagnosticDto } from "./models-cache";
import { piSdkModule } from "./pi-sdk-module";

type ModelResolver = {
  resolveModelScopeFromModels(patterns: string[], models: ReturnType<ModelRuntime["getAvailableSnapshot"]>):
    Awaited<ReturnType<typeof resolveModelScopeWithDiagnostics>>;
  defaultModelPerProvider: Record<string, string>;
  findProviderDefault(runtime: ModelRuntime, provider: string, models: ReturnType<ModelRuntime["getAvailableSnapshot"]>):
    ReturnType<ModelRuntime["getModel"]>;
};

/** Display only. findInitialModel may now refresh authenticated providers over the network. */
export function localModelCandidate(runtime: ModelRuntime, recommendation: (provider: string) => string | undefined) {
  const resolver = piSdkModule<ModelResolver>("core/model-resolver.js");
  const snapshot = runtime.getAvailableSnapshot();
  const grouped = Map.groupBy(snapshot, model => model.provider);
  for (const provider of new Set([...Object.keys(resolver.defaultModelPerProvider), ...grouped.keys()])) {
    const models = grouped.get(provider);
    if (!models) continue;
    const id = recommendation(provider);
    const selected = models.find(model => model.id === id) ?? resolver.findProviderDefault(runtime, provider, models);
    if (selected) return selected;
  }
  return snapshot[0];
}

/** Resolve only during a cached load. Auth availability refresh is cancellable and bounded. */
export async function resolveEnabledModels(runtime: ModelRuntime, patterns: string[] | undefined, preview = false) {
  const snapshot = runtime.getAvailableSnapshot();
  const diagnostics: ModelScopeDiagnosticDto[] = [];
  if (!patterns?.length) return { models: snapshot, diagnostics, scoped: false };
  if (preview) {
    // Reuse the SDK matcher without refreshing auth or falling back to all
    // providers when the only matches belong to unloaded extensions.
    const resolver = piSdkModule<ModelResolver>("core/model-resolver.js");
    const { scopedModels } = resolver.resolveModelScopeFromModels(patterns, snapshot);
    return { models: scopedModels.map(({ model }) => model), diagnostics, scoped: true };
  }
  const controller = new AbortController();
  const untrack = trackModelCatalogRefresh(controller);
  const timeout = setTimeout(() => controller.abort(), 5_000);
  let onAbort: (() => void) | undefined;
  try {
    const result = await Promise.race([
      resolveModelScopeWithDiagnostics(patterns, runtime, { signal: controller.signal }),
      new Promise<never>((_resolve, reject) => {
        onAbort = () => reject(new Error("Model scope resolution cancelled"));
        controller.signal.addEventListener("abort", onAbort, { once: true });
      }),
    ]);
    diagnostics.push(...result.diagnostics.map(({ code, pattern }) => ({ code, pattern })));
    const models = result.scopedModels.map(({ model }) => model);
    if (models.length) return { models, diagnostics, scoped: true };
    diagnostics.push({ code: "fallback", pattern: "" });
    return { models: runtime.getAvailableSnapshot(), diagnostics, scoped: false };
  } catch {
    // Never return SDK error text: availability failures can contain credential diagnostics.
    return { models: snapshot, scoped: false, diagnostics: [{ code: "unavailable", pattern: "" }] as ModelScopeDiagnosticDto[] };
  } finally {
    clearTimeout(timeout);
    untrack();
    if (onAbort) controller.signal.removeEventListener("abort", onAbort);
  }
}
