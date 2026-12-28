import { z } from "zod";
import { accountProvider, invalid, mediaModels, parseProvider, providerId, replaceModels } from "./providerSource";
import { accessSettings, getAccountToken } from "./settings";
import { revision } from "./workspace";

type Settings = Awaited<ReturnType<typeof accessSettings>>["settings"];
type Entry = { source: string; revision: string; account?: string };
export const mediaFile = z.string().refine(name => name.endsWith(".ts") && providerId.safeParse(name.slice(0, -3)).success)
  .refine(name => name.toLowerCase() !== "toonflow.ts", "Toonflow 供应商由账号与余额管理");
export const currentFile = z.object({ fileName: mediaFile, revision: z.string().regex(/^[a-f0-9]{64}$/) });
type Current = z.infer<typeof currentFile>;

export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function disabled(settings: Settings, kind: "text" | "media", id: string) {
  const ids = record(settings.disabledProviders)[kind];
  return Array.isArray(ids) && ids.includes(id);
}

export function compareIndex(left: { index?: number }, right: { index?: number }) {
  return (left.index ?? Number.MAX_SAFE_INTEGER) - (right.index ?? Number.MAX_SAFE_INTEGER);
}

export async function providerRequest(url: URL, signal: AbortSignal, headers?: HeadersInit) {
  try {
    const response = await fetch(url, { signal, headers, redirect: "error", credentials: "omit", cache: "no-store" });
    if (!response.ok) {
      await response.body?.cancel();
      invalid(`供应商请求失败（HTTP ${response.status}），请检查接口地址与密钥`, 502);
    }
    return response;
  } catch (error) {
    if (signal.aborted && signal.reason?.name === "TimeoutError") invalid("供应商请求超时，请检查网络后重试", 504);
    signal.throwIfAborted();
    if (error instanceof TypeError) invalid("浏览器无法连接供应商，请检查网络、接口地址及供应商是否允许跨域请求（CORS）", 502);
    throw error;
  }
}

function digest(value: string) {
  return revision(new TextEncoder().encode(value));
}

async function openProviders() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("toonflow.mediaProviders", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("providers");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readEntries(fileName?: string) {
  const database = await openProviders();
  try {
    return await new Promise<Entry[]>((resolve, reject) => {
      const store = database.transaction("providers").objectStore("providers");
      const request: IDBRequest<Entry[]> = store.getAll(fileName);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally { database.close(); }
}

// IDB 读写事务串行执行，检查版本后才可覆盖或删除，避免两个页签同时保存相互覆盖。
async function changeEntry(fileName: string, expectedRevision: string | undefined, entry: Entry | null) {
  const database = await openProviders();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction("providers", "readwrite");
      const store = transaction.objectStore("providers");
      const request: IDBRequest<Entry | undefined> = store.get(fileName);
      transaction.onabort = () => reject(transaction.error);
      transaction.oncomplete = () => resolve();
      request.onsuccess = () => {
        if (!entry?.account && request.result?.revision !== expectedRevision) {
          const message = expectedRevision ? "供应商文件已被修改，请刷新页面后再编辑" : "此供应商已安装，请在供应商列表中编辑";
          reject(Object.assign(new Error(message), { status: 409 }));
          return;
        }
        if (entry) store.put(entry, fileName);
        else store.delete(fileName);
      };
    });
  } finally { database.close(); }
}

export function deleteMediaProvider({ fileName, revision }: Current) {
  return changeEntry(fileName, revision, null);
}

export async function getSource(fileName: string, expectedRevision?: string) {
  const [entry] = await readEntries(fileName);
  if (!entry) invalid("请先在媒体模型设置中添加供应商", 404);
  if (expectedRevision && expectedRevision !== entry.revision) invalid("供应商文件已被修改，请刷新页面后再编辑", 409);
  return entry;
}

export async function saveMediaProvider(source: string, current?: Current, accountToken?: string) {
  const { metadata, value } = parseProvider(source);
  if (current && current.fileName !== metadata.fileName) invalid("供应商 ID 与文件名不一致");
  const entry: Entry = { source, revision: await digest(source) };
  if (accountToken) {
    if (metadata.id !== "toonflow") invalid("账号媒体供应商 ID 必须为 toonflow");
    const token = value("token");
    if (token !== undefined && (typeof token !== "string" || !token.trim())) invalid("账号媒体供应商 token 无效");
    // 账号源码可能内含凭据，切换账号后旧脚本不得被新账号复用。
    entry.account = await digest(accountToken);
    if (await getAccountToken() !== accountToken) invalid("账号已变更，请重新登录后刷新", 401);
  } else if (metadata.id.toLowerCase() === "toonflow") invalid("Toonflow 供应商由账号与余额管理，请登录后刷新");
  await changeEntry(metadata.fileName, current?.revision, entry);
  return { ...metadata, revision: entry.revision };
}

async function matchesAccount(entry: Entry, settings: Settings) {
  if (!accountProvider.safeParse(settings.toonflowProvider).success) return false;
  const token = record(settings.toonflowAccount).token;
  return typeof token === "string" && !!token.trim() && await digest(token.trim()) === entry.account;
}

export async function listMediaProviders(settings: Settings) {
  const providers = [];
  for (const entry of await readEntries()) {
    if (entry.account && !await matchesAccount(entry, settings)) continue;
    const { metadata } = parseProvider(entry.source);
    providers.push({ ...metadata, revision: entry.revision });
  }
  return providers.sort((left, right) => Number(right.id === "toonflow") - Number(left.id === "toonflow"));
}

function mediaConfig(settings: Settings, id: string) {
  return record(record(settings.mediaProviderConfigs)[id]);
}

export async function getMediaProvider(id: string) {
  const [{ settings }, entry] = await Promise.all([accessSettings(), getSource(`${providerId.parse(id)}.ts`)]);
  if (disabled(settings, "media", id)) invalid("该供应商已停用，请在「媒体模型」设置中启用");
  const { metadata, value } = parseProvider(entry.source);
  if (metadata.id !== id) invalid("供应商 ID 与文件名不一致");
  const defaults = Object.fromEntries(metadata.rules.filter(rule => typeof rule.field === "string").map(rule => [rule.field, rule.value]));
  const config: Record<string, unknown> = { ...defaults, ...mediaConfig(settings, id) };
  if (id === "toonflow") {
    if (!await matchesAccount(entry, settings)) invalid("请先登录 Toonflow 账号并刷新供应商", 401);
    const token = value("token");
    if (typeof token === "string") config.token = token;
  }
  return { ...metadata, source: entry.source, revision: entry.revision, config };
}

async function readApiKey(id: string) {
  const { apiKey } = mediaConfig((await accessSettings()).settings, id);
  return typeof apiKey === "string" ? apiKey.trim().replace(/^Bearer(?:\s+|$)/i, "").trim() : "";
}

export async function refreshMediaModels(current: Current, signal: AbortSignal) {
  const { source } = await getSource(current.fileName, current.revision);
  const { metadata } = parseProvider(source);
  if (!metadata.modelsUrl) invalid("供应商未配置 modelsUrl");
  const url = new URL(metadata.modelsUrl);
  const apiKey = await readApiKey(metadata.id);
  const response = await providerRequest(url, signal, { Accept: "application/json", ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) });
  const result = z.object({ data: z.array(mediaModels.element.partial({ label: true, type: true }).extend({
    modelInfo: z.record(z.string(), z.json()).optional(),
  })).max(2000) }).safeParse(await response.json());
  if (!result.success || !result.data.data.length) invalid("未获取到有效的媒体模型，保留原有列表", 502);
  const requested = mediaModels.element.shape.type.safeParse(url.searchParams.get("type"));
  const models = result.data.data.map(({ modelInfo, ...model }) => {
    const id = model.id.trim();
    const previous = metadata.models.find(item => item.id === id);
    const type = model.type ?? (requested.success ? requested.data : previous?.type);
    if (!type || requested.success && requested.data !== type) invalid(`模型 ${id} 缺少类型或与请求类型不一致`);
    const label = model.label ?? previous?.label ?? (typeof model.display_name === "string" ? model.display_name : typeof model.displayName === "string" ? model.displayName : id);
    return { ...previous, ...model, ...modelInfo, id, label, type };
  });
  const types = new Set(models.map(model => model.type));
  const merged = mediaModels.parse([...metadata.models.filter(model => !types.has(model.type)), ...models]);
  if (apiKey !== await readApiKey(metadata.id)) invalid("供应商配置已变更，请重试", 409);
  signal.throwIfAborted();
  return saveMediaProvider(replaceModels(source, merged), current);
}
