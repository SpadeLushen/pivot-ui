import { readFile, writeFile, rename, rm, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import lockfile from "proper-lockfile";
import { ModelConfigurationError, nativeModelConfiguration, validateModelConfiguration,
  type ModelConfiguration } from "./typed-model-config";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { mergeLegacyModels } from "./model-config-migration";
import { piSdkModule } from "./pi-sdk-module";
import { invalidateModelsCache } from "./models-cache";
import { notifyResourceConfigurationChanged } from "./session-resource-events";

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
function readableModels(value: unknown): value is Record<string, unknown>[] {
  return Array.isArray(value) && value.every((model) => record(model) && typeof model.id === "string"
    && ["api", "name", "baseUrl"].every((key) => model[key] === undefined || typeof model[key] === "string")
    && ["input", "output"].every((key) => model[key] === undefined || (Array.isArray(model[key]) && model[key].every((v) => typeof v === "string"))));
}
async function optionalFile(path: string): Promise<string | undefined> {
  try { return await readFile(path, "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
}
export async function withModelConfigLock<T>(path: string, action: () => Promise<T>): Promise<T> {
  await mkdir(dirname(path), { recursive: true });
  let compromised: Error | undefined;
  const release = await lockfile.lock(path, { realpath: false, stale: 30_000,
    retries: { retries: 120, factor: 1, minTimeout: 25, maxTimeout: 25 },
    onCompromised: (error) => { compromised = error; } });
  try {
    const result = await action();
    if (compromised) throw compromised;
    return result;
  } finally { await release(); }
}

function parseDocument(source: string, name: string): unknown {
  const { stripJsonComments } = piSdkModule<{ stripJsonComments(input: string): string }>("utils/json.js");
  try { return JSON.parse(stripJsonComments(source.replace(/^\uFEFF/, ""))); }
  catch { throw new ModelConfigurationError(`Invalid JSON in ${name}`); }
}

export function nativeDocument(source?: string): ModelConfiguration {
  if (source === undefined) return { providers: {} };
  const config = parseDocument(source, "models.json");
  if (!record(config) || (config.providers !== undefined && !record(config.providers))
    || Object.values(config.providers ?? {}).some(provider => !record(provider)
      || (provider.models !== undefined && !readableModels(provider.models)))) {
    throw new ModelConfigurationError("Invalid models.json");
  }
  return config as ModelConfiguration;
}

/** SDK schema + provider composition only. No credentials, commands, discovery or network. */
async function validateNativeFile(path: string, config: ModelConfiguration) {
  const runtime = await ModelRuntime.create({
    modelsPath: path, credentials: new InMemoryCredentialStore(), refreshOnCreate: false,
  });
  try {
    if (runtime.getError()) {
      throw new ModelConfigurationError("Invalid models.json: check model definitions, APIs, base URLs and overrides");
    }
    for (const [name, provider] of Object.entries(config.providers ?? {})) {
      for (const model of provider.models ?? []) {
        const type = model.type ?? "chat";
        if (!runtime.getModelOfType(type, name, model.id)) {
          throw new ModelConfigurationError(`Cannot load ${name}/${model.id} (${type}) from models.json`);
        }
      }
    }
  } finally {
    await runtime.dispose();
  }
}

async function replaceFile(path: string, config: ModelConfiguration, checkSource: () => Promise<void>) {
  const temporary = `${path}.tmp-${randomUUID()}`;
  const contents = JSON.stringify(config, null, 2);
  try {
    await writeFile(temporary, contents, { encoding: "utf8", mode: 0o600, flag: "wx" });
    await validateNativeFile(temporary, config);
    await checkSource();
    await rename(temporary, path);
    return contents;
  } finally { await rm(temporary, { force: true }); }
}

const migrations = new Map<string, Promise<boolean>>();
async function migrate(path: string): Promise<boolean> {
  const legacyPath = join(dirname(path), "pivot-models.json");
  if (await optionalFile(legacyPath) === undefined) return false;
  return withModelConfigLock(path, async () => {
    const legacy = await optionalFile(legacyPath);
    if (legacy === undefined) return false;
    const source = await optionalFile(path);
    const config = nativeDocument(source);
    const changed = mergeLegacyModels(config, parseDocument(legacy, "pivot-models.json"));
    const checkSource = async () => {
      if (await optionalFile(path) !== source || await optionalFile(legacyPath) !== legacy) {
        throw new ModelConfigurationError("Model files changed during migration; reopen Models");
      }
    };
    validateModelConfiguration(config);
    let destination = source;
    if (changed) {
      destination = await replaceFile(path, config, checkSource);
    } else {
      // Even on a resumed cleanup, keep the original if the destination is invalid.
      if (source !== undefined) await validateNativeFile(path, config);
    }
    // A crash between the rename and removal leaves equivalent entries.
    // The next load accepts them without appending a second copy.
    if (await optionalFile(path) !== destination || await optionalFile(legacyPath) !== legacy) {
      throw new ModelConfigurationError("Model files changed during migration; reopen Models");
    }
    await rm(legacyPath);
    return true;
  });
}

export function ensureModelMigration(path: string): Promise<boolean> {
  const pending = migrations.get(path);
  if (pending) return pending;
  const task = migrate(path).then(migrated => {
    if (migrated) {
      invalidateModelsCache();
      notifyResourceConfigurationChanged();
    }
    return migrated;
  }).finally(() => migrations.delete(path));
  migrations.set(path, task);
  return task;
}

export async function readModelConfiguration(path: string) {
  await ensureModelMigration(path);
  return nativeDocument(await optionalFile(path));
}

export async function saveModelConfiguration(path: string, input: unknown) {
  if (await ensureModelMigration(path)) {
    throw new ModelConfigurationError("Model configuration migrated; reopen Models before saving");
  }
  validateModelConfiguration(input);
  return withModelConfigLock(path, async () => {
    const source = await optionalFile(path);
    nativeDocument(source);
    await replaceFile(path, nativeModelConfiguration(input), async () => {
      if (await optionalFile(path) !== source) throw new ModelConfigurationError("models.json changed while saving");
    });
  });
}
