import type { ModelType } from "@earendil-works/pi-ai";
import { getBuiltinProviders } from "@earendil-works/pi-ai/providers/all";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { readModelConfiguration } from "./model-config-store";
import { knownModelLimit, VIRTUAL_CHAT_API } from "./response-model";
import type { ModelMetadata } from "./model-search";

export type CatalogModelType = ModelType;

export interface TypedModelEntry extends ModelMetadata {
  type: CatalogModelType;
  provider: string;
  id: string;
  name: string;
  input: string[];
  configured: boolean;
  virtual?: boolean;
  contextWindow?: number | null;
  maxTokens?: number | null;
  availability: "available" | "unknown" | "unavailable";
}
export type ModelTypeCounts = Record<CatalogModelType, number>;
export const modelIdentity = (type: CatalogModelType, provider: string, id: string) => JSON.stringify([type, provider, id]);

/** Only explicit custom chat definitions get the role thinking-level defaults. */
export async function configuredModelRefs(path: string) {
  const customChat = new Set<string>();
  const builtins = new Set<string>([...getBuiltinProviders(), "azure-openai-responses"]);
  const config = await readModelConfiguration(path);
  for (const [provider, definition] of Object.entries(config.providers ?? {})) {
    if (builtins.has(provider)) continue;
    for (const model of definition.models ?? []) {
      if ((model.type ?? "chat") === "chat") customChat.add(modelIdentity("chat", provider, model.id));
    }
  }
  return { customChat };
}

/** Static DTO only. No request auth, OAuth refresh, or model call. */
export function runtimeCatalog(runtime: ModelRuntime): TypedModelEntry[] {
  const chatAvailable = new Set(runtime.getAvailableSnapshot().map((m) => modelIdentity("chat", m.provider, m.id)));
  const entries = new Map<string, TypedModelEntry>();
  for (const model of runtime.getAllModels()) {
    const type = model.type ?? "chat";
    const key = modelIdentity(type, model.provider, model.id);
    const configured = runtime.getProviderAuthStatus(model.provider).configured;
    entries.set(key, {
      type, provider: model.provider, id: model.id, name: model.name, rank: model.rank, label: model.label,
      input: [...model.input], configured,
      ...(type === "chat" ? { virtual: model.api === VIRTUAL_CHAT_API,
        contextWindow: knownModelLimit("contextWindow" in model ? model.contextWindow : undefined),
        maxTokens: knownModelLimit("maxTokens" in model ? model.maxTokens : undefined) } : {}),
      availability: type === "chat" && chatAvailable.has(key) ? "available" : configured ? "unknown" : "unavailable",
    });
  }
  return [...entries.values()].sort((a, b) => a.provider.localeCompare(b.provider)
    || a.type.localeCompare(b.type) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export function modelTypeCounts(runtime: ModelRuntime, provider: string): ModelTypeCounts {
  const counts: ModelTypeCounts = { chat: 0, classifier: 0, image: 0 };
  for (const model of runtime.getAllModels(provider)) counts[model.type ?? "chat"] += 1;
  return counts;
}
