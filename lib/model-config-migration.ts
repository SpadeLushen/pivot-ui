import { getAllBuiltinModels, getBuiltinProviders } from "@earendil-works/pi-ai/providers/all";
import { isDeepStrictEqual } from "node:util";
import { ModelConfigurationError, type ModelConfiguration, type SavedModel, type SavedProvider } from "./typed-model-config";

function builtinModels(name: string) {
  const id = getBuiltinProviders().find(provider => provider === name);
  return id ? getAllBuiltinModels(id) : [];
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Materialize the defaults previously supplied by the Pivot provider overlay.
function definition(model: SavedModel, provider: SavedProvider, base: ReturnType<typeof builtinModels>[number] | undefined): SavedModel {
  const result: SavedModel = {
    ...model,
    name: model.name ?? base?.name ?? model.id,
    input: model.input ?? base?.input ?? ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, ...base?.cost, ...model.cost },
    ...(model.inputLimits === undefined && base?.inputLimits ? { inputLimits: base.inputLimits } : {}),
  };
  if (model.type === "image") {
    result.output = model.output ?? ["image"];
  } else {
    const classifier = base?.type === "classifier" ? base : undefined;
    result.contextWindow = model.contextWindow ?? classifier?.contextWindow ?? 128000;
    if (model.api === "typesafe-system-one" || model.api === "cloudflare-workers-ai-system-one") {
      const compat: Record<string, unknown> = { ...classifier?.compat };
      if (record(provider.compat)) {
        for (const key of ["imageInput", "sendImageOptInHeader"]) {
          if (Object.hasOwn(provider.compat, key)) compat[key] = provider.compat[key];
        }
      }
      if (Object.keys(compat).length) result.compat = { ...compat, ...(record(model.compat) ? model.compat : {}) };
    }
  }
  return result;
}

// Compare explicit defaults with omitted ones using the native format, not the old overlay.
function comparable(model: SavedModel, provider: SavedProvider, base?: ReturnType<typeof builtinModels>[number]) {
  return {
    name: model.id, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    ...(model.type === "image" ? { output: ["image"] } : {}),
    ...model, api: model.api ?? base?.api, baseUrl: model.baseUrl ?? provider.baseUrl ?? base?.baseUrl,
  };
}

/** Merge into a freshly parsed document. The caller commits only after validating the whole result. */
export function mergeLegacyModels(config: ModelConfiguration, legacy: unknown) {
  const invalid = () => new ModelConfigurationError("Invalid or unsupported pivot-models.json");
  if (!record(legacy) || (legacy.version !== 1 && legacy.version !== 2)
    || !record(legacy.providers) || Object.keys(legacy).some(key => key !== "version" && key !== "providers")) {
    throw invalid();
  }
  const providers = config.providers ??= {};
  let changed = false;
  for (const [name, entry] of Object.entries(legacy.providers)) {
    if (!name.trim() || !record(entry) || !Array.isArray(entry.models)
      || Object.keys(entry).some(key => key !== "models")) throw invalid();
    if (!entry.models.length) continue;
    if (!Object.hasOwn(providers, name)) {
      Object.defineProperty(providers, name, { value: {}, enumerable: true, writable: true, configurable: true });
    }
    const provider = providers[name];
    const models = provider.models ??= [];
    const defaults = builtinModels(name);
    for (const raw of entry.models) {
      if (!record(raw) || typeof raw.id !== "string" || !raw.id.trim()
        || (raw.type !== "classifier" && raw.type !== "image")
        || ["api", "name", "baseUrl"].some(key => raw[key] !== undefined && typeof raw[key] !== "string")
        || ["input", "output", "contextWindow", "inputLimits"].some(key => raw[key] === null)
        || (raw.cost !== undefined && !record(raw.cost))
        || (raw.compat !== undefined && !record(raw.compat))) throw invalid();
      const model: SavedModel = { ...raw, id: raw.id, type: raw.type };
      if (legacy.version === 1 && model.type === "image" && model.api === "openrouter-images") {
        model.api = "openrouter-chat-images";
      }
      const base = defaults.find(item => item.id === model.id && item.type === model.type);
      const existing = models.find(item => item.id === model.id && item.type === model.type);
      const migrated = definition(model, provider, base);
      if (existing) {
        if (isDeepStrictEqual(comparable(existing, provider, base), comparable(migrated, provider, base))) continue;
        if (!isDeepStrictEqual(existing, model)) {
          throw new ModelConfigurationError(
            `Conflicting definitions in models.json and pivot-models.json: ${name}/${model.id} (${model.type})`,
          );
        }
        models[models.indexOf(existing)] = migrated;
      } else {
        models.push(migrated);
      }
      changed = true;
    }
  }
  return changed;
}
