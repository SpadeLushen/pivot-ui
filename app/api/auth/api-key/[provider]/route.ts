import { createPivotModelRuntime, LEGACY_AZURE_PROVIDER } from "@/lib/model-runtime";
import { NextResponse } from "next/server";
import { getAuthStore, deleteStoredCredential } from "@/lib/auth-store";
import { cancelProviderLogin } from "@/lib/provider-login";
import { notifyMcpConfigurationChanged } from "@/lib/session-resource-events";
import { invalidateModelsCache } from "@/lib/models-cache";
import { refreshModelCatalog } from "@/lib/model-catalog-refresh";
import { checkLlamaServer, llamaServerUrl, llamaSetup, LLAMA_ID } from "@/lib/llama-runtime";
import { modelTypeCounts } from "@/lib/model-catalog";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ provider: string }> };

// GET /api/auth/api-key/[provider] — returns auth status (never returns the actual key)
export async function GET(_req: Request, { params }: Params) {
  const { provider } = await params;
  const runtime = await createPivotModelRuntime({}, provider === LEGACY_AZURE_PROVIDER);
  try {
    const llama = provider === LLAMA_ID ? await llamaSetup(runtime) : undefined;
    const status = runtime.getProviderAuthStatus(provider);
    const displayName = runtime.getProvider(provider)?.name ?? provider;
    const modelCounts = modelTypeCounts(runtime, provider);
    const models = Object.values(modelCounts).reduce((sum, count) => sum + count, 0);
    const storedType = (await runtime.listCredentials()).find((credential) => credential.providerId === provider)?.type;
    return NextResponse.json({ provider, displayName, configured: status.configured && !runtime.isUsingOAuth(provider), source: status.source, models, modelCounts, storedType, ...llama });
  } finally {
    await runtime.dispose();
  }
}

// POST /api/auth/api-key/[provider] — llama.cpp also accepts a keyless server URL.
export async function POST(req: Request, { params }: Params) {
  const { provider } = await params;
  try {
    const { apiKey = "", replaceOAuth, serverUrl } = await req.json() as { apiKey?: string; replaceOAuth?: boolean; serverUrl?: string };
    const url = provider === LLAMA_ID ? llamaServerUrl(serverUrl) : undefined;
    if (provider === LLAMA_ID && serverUrl !== undefined && !url) {
      return NextResponse.json({ error: "models.llamaInvalid" }, { status: 400 });
    }
    if (typeof apiKey !== "string" || (!url && !apiKey.trim())) {
      return NextResponse.json({ error: "apiKey is required" }, { status: 400 });
    }
    if (url && process.env.PI_OFFLINE === undefined) {
      try { await checkLlamaServer(url, apiKey.trim(), req.signal); }
      catch { return NextResponse.json({ error: "models.llamaFailed" }, { status: 400 }); }
    }
    const authStore = getAuthStore();
    await authStore.modify(provider, async (current) => {
      if (current?.type === "oauth" && replaceOAuth !== true) throw new Error("auth.replaceOAuth");
      cancelProviderLogin(provider);
      if (url) {
        const previous = current?.type === "api_key" ? current : undefined;
        // URL normalization may collapse aliases such as /v1. Preserve a key only at the same endpoint.
        const sameServer = llamaServerUrl(previous?.env?.LLAMA_BASE_URL) === url;
        return { ...previous, type: "api_key", key: apiKey.trim() || (sameServer ? previous?.key : undefined),
          env: { ...previous?.env, LLAMA_BASE_URL: url } };
      }
      return current?.type === "api_key" ? { ...current, key: apiKey.trim() } : { type: "api_key", key: apiKey.trim() };
    });
    invalidateModelsCache();
    if (url && process.env.PI_OFFLINE === undefined) {
      const refreshed = await refreshModelCatalog(provider, { force: true }).catch(() => ({ ok: false }));
      if (!refreshed.ok) notifyMcpConfigurationChanged();
      return NextResponse.json({ success: true, refreshed: refreshed.ok });
    }
    notifyMcpConfigurationChanged();
    if (provider === "openrouter") void refreshModelCatalog(provider).catch(() => undefined);
    return NextResponse.json({ success: true });
  } catch (error) {
    const conflict = error instanceof Error && error.message === "auth.replaceOAuth";
    return NextResponse.json({ error: conflict ? "auth.replaceOAuth" : "auth.credentialsWriteFailed" }, { status: conflict ? 409 : 500 });
  }
}

// DELETE /api/auth/api-key/[provider] — removes stored API key
export async function DELETE(_req: Request, { params }: Params) {
  const { provider } = await params;
  try {
    if ((await getAuthStore().read(provider))?.type === "api_key") cancelProviderLogin(provider);
    await deleteStoredCredential(provider, "api_key");
    invalidateModelsCache();
    notifyMcpConfigurationChanged();
    if (provider === "openrouter") void refreshModelCatalog(provider).catch(() => undefined);
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: "auth.credentialsWriteFailed" }, { status: 500 });
  }
}
