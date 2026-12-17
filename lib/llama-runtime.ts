import type { Provider } from "@earendil-works/pi-ai";
import { getAgentDir, type ExtensionAPI, type InlineExtension, type ModelRuntime } from "@earendil-works/pi-coding-agent";
import { storedLlamaServer } from "./auth-store";
import { piSdkModule } from "./pi-sdk-module";
import { invalidateModelsCache } from "./models-cache";
import { notifyResourceConfigurationChanged } from "./session-resource-events";

export const LLAMA_ID = "llama.cpp";

// Only the public server address belongs in the editor. Never expose URL credentials.
export function llamaServerUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || !URL.canParse(value)) return;
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash || !["http:", "https:"].includes(url.protocol)) return;
  url.pathname = url.pathname.replace(/\/+$/, "").replace(/\/v1$/, "");
  return url.href.replace(/\/$/, "");
}

async function configuredLlamaServer(agentDir: string) {
  return llamaServerUrl(await storedLlamaServer(agentDir) ?? process.env.LLAMA_BASE_URL);
}

/** Auth pages must offer setup even when there is no provider to enumerate yet. */
export async function llamaSetup(runtime: ModelRuntime) {
  if (runtime.getProvider(LLAMA_ID)) return; // User-defined models.json provider.
  const serverUrl = await configuredLlamaServer(getAgentDir());
  if (serverUrl) {
    const { createLlamaProvider } = piSdkModule<{ createLlamaProvider(): { provider: Provider } }>("extensions/llama/provider.js");
    runtime.registerNativeProvider(createLlamaProvider().provider);
    await runtime.refresh({ providers: [LLAMA_ID], allowNetwork: false });
  }
  return { serverUrl, configured: !!serverUrl };
}

export async function checkLlamaServer(url: string, key: string, signal: AbortSignal) {
  const { LlamaClient } = piSdkModule<{
    LlamaClient: new (url: string, key?: string) => { list(options: { signal: AbortSignal }): Promise<unknown> };
  }>("extensions/llama/client.js");
  await new LlamaClient(url, key || undefined).list({ signal });
}

// Pi 1.10 exposes no public factory for the CLI extension. These are its two registrations.
type LlamaFactory = (api: Pick<ExtensionAPI, "registerCommand"> & {
  registerProvider(provider: Provider): void;
}) => void;

/** The SDK keeps ModelRuntime across reloads. Remove only this factory's previous instance. */
export function llamaExtension(runtime: ModelRuntime, agentDir: string): InlineExtension {
  let owned: Provider | undefined;
  return { name: "pivot-llama", hidden: true, replaceable: true, factory: async pi => {
    if (owned && runtime.getRegisteredNativeProvider(LLAMA_ID) === owned) {
      runtime.unregisterProvider(LLAMA_ID);
    }
    owned = undefined;
    if (runtime.getProvider(LLAMA_ID) || !await configuredLlamaServer(agentDir)) return;
    const extension = piSdkModule<{ default: LlamaFactory }>("extensions/llama/index.js").default;
    extension({
      registerProvider(provider) {
        owned = provider;
        pi.registerProvider(provider);
      },
      registerCommand(name, command) {
        pi.registerCommand(name, { ...command, async handler(args, ctx) {
          try { await command.handler(args, ctx); }
          finally {
            // The router may have loaded/unloaded models. Other sessions pick up the SDK cache at idle.
            invalidateModelsCache({ catalogChanged: false });
            notifyResourceConfigurationChanged();
          }
        } });
      },
    });
    // On reload, queued provider registrations run after the wrapper's initial refresh.
    pi.on("session_start", async event => {
      if (event.reason === "reload") await runtime.refresh({ providers: [LLAMA_ID], allowNetwork: false });
    });
  } };
}
