import { dirname, resolve } from "node:path";
import { writeAtomic } from "@toonflow/file";
import type { CatalogSummary, RuntimeDiagnostics, RuntimeErrorId, RuntimeFailure } from "@toonflow/contracts";
import { getRuntimePlatform } from "@/lib/platform";
import { getAccountProvider, getAccountToken, getConfiguredProviders, listAiModels } from "@/utils/ai";
import { currentIdentity } from "@/utils/multiTenant/context";
import { readUpstreamProbe } from "./upstream";

type RuntimeDiagnosticsOptions = { webRoot: string; webRootExists: boolean; dataDirectory: string };

let options: RuntimeDiagnosticsOptions | undefined;
let startedAt = Date.now();
let recentFailure: RuntimeFailure | undefined;

let catalogCache: { value: CatalogSummary; expires: number } | undefined;
let catalogPending: Promise<CatalogSummary> | undefined;
const catalogLifetime = 3000;
const catalogTimeout = 500;

function failedCatalog(): CatalogSummary {
  return {
    state: "failed",
    localProviderCount: 0,
    localModelCount: 0,
    officialProviderInstalled: !!getAccountProvider(),
    tenantModelCount: 0,
    total: 0,
    errorId: "runtime.catalogFailed",
  };
}

function summarizeCatalog(models: Awaited<ReturnType<typeof listAiModels>>): CatalogSummary {
  const providers = getConfiguredProviders();
  const localProviders = providers.filter(provider => String(provider?.id ?? "").toLowerCase() !== "toonflow");
  const localModelCount = localProviders.reduce((total, provider) => {
    const providerModels = Array.isArray(provider?.models) ? provider.models as Array<{ id?: unknown }> : [];
    return total + providerModels.filter(model => typeof model?.id === "string" && model.id.trim()).length;
  }, 0);
  return {
    state: "ok",
    localProviderCount: localProviders.length,
    localModelCount,
    officialProviderInstalled: !!getAccountProvider(),
    tenantModelCount: models.length,
    total: models.length,
  };
}

function readCatalog(): Promise<CatalogSummary> {
  if (catalogCache && catalogCache.expires > Date.now()) return Promise.resolve(catalogCache.value);
  if (catalogPending) return catalogPending;
  const work = listAiModels().then(summarizeCatalog).catch(() => failedCatalog());
  const task = Promise.race([
    work,
    new Promise<CatalogSummary>(resolveCatalog => setTimeout(() => resolveCatalog(failedCatalog()), catalogTimeout)),
  ]).then(value => {
    if (value.state === "ok") catalogCache = { value, expires: Date.now() + catalogLifetime };
    else void work.then(background => {
      if (background.state === "ok") catalogCache = { value: background, expires: Date.now() + catalogLifetime };
    });
    return value;
  }).finally(() => {
    if (catalogPending === task) catalogPending = undefined;
  });
  catalogPending = task;
  return task;
}

function parseTarget(target?: string) {
  if (!target || !URL.canParse(target)) return {};
  const url = new URL(target);
  return { host: url.hostname, port: url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80 };
}

async function refreshSnapshot() {
  if (!options) return;
  try {
    const diagnostics = await readRuntimeDiagnostics({ port: null, address: null });
    const content = JSON.stringify({
      capturedAt: Date.now(),
      dataDirectory: options.dataDirectory,
      webRoot: options.webRoot,
      ...diagnostics,
    }, null, 2);
    await writeAtomic(resolve(options.dataDirectory, "runtimeDiagnostics.json"), content);
  } catch (error) {
    console.warn("运行诊断快照写入失败：", error instanceof Error ? error.message : error);
  }
}

export function initializeRuntimeDiagnostics(next: RuntimeDiagnosticsOptions) {
  options = { ...next };
  startedAt = Date.now();
  void refreshSnapshot().catch(() => {});
  void readUpstreamProbe(true).then(() => refreshSnapshot()).catch(() => {});
}

export function recordRuntimeFailure(failure: { errorId?: RuntimeErrorId; target?: string; at?: number }) {
  recentFailure = {
    ...(failure.errorId ? { errorId: failure.errorId } : {}),
    at: failure.at ?? Date.now(),
    ...parseTarget(failure.target),
  };
}

export async function readRuntimeDiagnostics(input: { port: number | null; address: string | null; refresh?: boolean }): Promise<RuntimeDiagnostics> {
  const platform = getRuntimePlatform();
  const upstream = await readUpstreamProbe(input.refresh === true);
  const catalog = await readCatalog();
  return {
    local: {
      hostKind: platform.desktop ? "desktop" : platform.mobile ? "mobile" : "server",
      development: platform.development,
      port: input.port,
      address: input.address,
      startedAt,
      uptimeMs: Date.now() - startedAt,
      dataDirectoryLabel: options ? `数据目录（${dirname(options.dataDirectory) === options.dataDirectory ? "根目录" : "已配置"}）` : "数据目录（未配置）",
      webRootExists: options?.webRootExists === true,
    },
    upstream,
    catalog,
    auth: { loggedIn: Boolean(currentIdentity() || getAccountToken()) },
    ...(recentFailure ? { recentFailure } : {}),
  };
}