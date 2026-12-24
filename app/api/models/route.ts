import { stat } from "fs/promises";
import { join, resolve } from "path";
import { getAgentDir, type SettingsManager } from "@earendil-works/pi-coding-agent";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { cachedModels, loadModelsWithCache, modelCatalogGeneration, type ModelsData } from "@/lib/models-cache";
import { resolveEnabledModels, localModelCandidate } from "@/lib/model-scope";
import { freshRecommendation, modelCatalogRefreshStatus } from "@/lib/model-catalog-refresh";
import { createPivotAgentSessionServices, createPivotBaseModelServices } from "@/lib/model-runtime";
import { configuredModelRefs, runtimeCatalog } from "@/lib/model-catalog";
import { roleModel } from "@/lib/subagents/role-model";
import { ModelConfigurationError } from "@/lib/typed-model-config";
import type { ModelPickerEntry } from "@/lib/session-models";
import { knownModelLimit, VIRTUAL_CHAT_API } from "@/lib/response-model";

export const dynamic = "force-dynamic";

const modelNameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function compareModelEntries(
  a: ModelPickerEntry,
  b: ModelPickerEntry,
): number {
  return (a.rank ?? 0) - (b.rank ?? 0)
    || modelNameCollator.compare(a.name || a.id, b.name || b.id)
    || modelNameCollator.compare(a.provider, b.provider)
    || modelNameCollator.compare(a.id, b.id);
}

async function loadModels(cwd: string, preview = false): Promise<ModelsData> {
  const nameMap = new Map<string, string>();
  let modelList: ModelPickerEntry[] = [];
  let defaultModel: { provider: string; modelId: string } | null = null;
  const thinkingLevels: Record<string, string[]> = {};
  const subagentThinkingLevelOverrides: Record<string, string[]> = {};
  const thinkingLevelMaps: Record<string, Record<string, string | null>> = {};

  const agentDir = getAgentDir();
  const services = preview
    ? await createPivotBaseModelServices({ cwd, agentDir })
    : await createPivotAgentSessionServices({ cwd, agentDir });
  const runtime = services.modelRuntime;
  try {
    const { customChat } = await configuredModelRefs(join(agentDir, "models.json"));
    const settings: SettingsManager = services.settingsManager;
    const patterns = settings.getEnabledModels();
    const scope = await resolveEnabledModels(runtime, patterns, preview);
    const typedCatalog = preview ? [] : runtimeCatalog(runtime);
    const visible = scope.models;
    modelList = visible.map((m) => ({
      id: m.id,
      name: m.name,
      rank: m.rank,
      label: m.label,
      provider: m.provider,
      virtual: m.api === VIRTUAL_CHAT_API,
      contextWindow: knownModelLimit(m.contextWindow),
      maxTokens: knownModelLimit(m.maxTokens),
    })).sort(compareModelEntries);
    for (const m of visible) {
      const key = `${m.provider}:${m.id}`;
      nameMap.set(key, m.name);
      thinkingLevels[key] = getSupportedThinkingLevels(m);
      const forRole = roleModel(m, customChat);
      if (forRole !== m) subagentThinkingLevelOverrides[key] = getSupportedThinkingLevels(forRole);
      if (m.thinkingLevelMap) thinkingLevelMaps[key] = m.thinkingLevelMap;
    }

    const provider = settings.getDefaultProvider();
    const modelId = settings.getDefaultModel();
    const defaultThinkingLevel = settings.getDefaultThinkingLevel() ?? null;
    let defaultModelResolved = false;
    if (provider && modelId && visible.some((m) => m.provider === provider && m.id === modelId)) {
      defaultModel = { provider, modelId };
      defaultModelResolved = true;
    } else if (!preview && visible.length) {
      // Honour a valid enabledModels scope in SDK order; sorting the menu is presentation only.
      defaultModelResolved = scope.scoped;
      const initial = scope.scoped ? visible[0] : localModelCandidate(runtime, id => freshRecommendation(id, cwd));
      const selected = visible.find(m => m.provider === initial?.provider && m.id === initial.id) ?? visible[0];
      defaultModel = { provider: selected.provider, modelId: selected.id };
    }

    const llamaConfigured = !!runtime.getRegisteredNativeProvider("llama.cpp") && runtime.hasConfiguredAuth("llama.cpp");
    return { typedCatalog, llamaConfigured, modelScopeDiagnostics: scope.diagnostics, catalogUnavailable: !!runtime.getError(),
      ...(runtime.getError() ? { catalogError: "models.configurationInvalid" } : {}), models: Object.fromEntries(nameMap), modelList, defaultModel, defaultModelResolved, defaultThinkingLevel, thinkingLevels, thinkingLevelMaps, subagentThinkingLevelOverrides };
  } finally {
    await runtime.dispose();
  }
}

const EMPTY_MODELS: ModelsData = {
  typedCatalog: [],
  catalogUnavailable: true,
  models: {},
  modelList: [],
  defaultModel: null,
  defaultThinkingLevel: null,
  thinkingLevels: {},
  thinkingLevelMaps: {},
};

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const requestedCwd = params.get("cwd") || process.cwd();
  const cwd = resolve(requestedCwd);

  let cwdStat;
  try {
    cwdStat = await stat(cwd);
  } catch {
    return Response.json({ error: `Directory does not exist: ${cwd}` }, { status: 400 });
  }
  if (!cwdStat.isDirectory()) {
    return Response.json({ error: `Not a directory: ${cwd}` }, { status: 400 });
  }

  try {
    // A warm chat needs just one response. On a miss, don't join a slow full
    // load until the browser has received the local picker entries.
    let data = cachedModels(cwd);
    if (!data && params.get("initial") === "1") {
      const base = await loadModelsWithCache(`base\0${cwd}`, () => loadModels(cwd, true));
      data = cachedModels(cwd);
      if (!data) return Response.json({
        ...base, partial: true, catalogGeneration: modelCatalogGeneration(),
      });
    }
    data ??= await loadModelsWithCache(cwd, () => loadModels(cwd));
    return Response.json({ ...data, catalogGeneration: modelCatalogGeneration(),
      ...(data.llamaConfigured ? { llamaCatalog: modelCatalogRefreshStatus("llama.cpp", cwd) } : {}),
      ...(data.typedCatalog.some((model) => model.provider === "openrouter" && model.configured)
        ? { openRouterCatalog: modelCatalogRefreshStatus("openrouter", cwd) } : {}),
    });
  } catch (error) {
    return Response.json({ ...EMPTY_MODELS, catalogGeneration: modelCatalogGeneration(),
      ...(params.get("initial") === "1" ? { partial: true } : {}),
      ...(error instanceof ModelConfigurationError ? { catalogError: error.message } : {}),
    });
  }
}
