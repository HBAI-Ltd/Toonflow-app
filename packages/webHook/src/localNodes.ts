import { parse } from "@babel/parser";
import { nodeSlotMetadataSchema } from "@toonflow/plugin-server/nodeSlots";
import { z } from "zod";

const maxBytes = 20 * 1024 * 1024;
export const nameSchema = z.string().regex(/^[a-z][a-zA-Z0-9]{0,95}$/);
export const revisionSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const configSchema = z.record(z.string(), z.json());
const nodeSchema = nodeSlotMetadataSchema.safeExtend({
  name: nameSchema, displayName: z.string().trim().min(1), revision: revisionSchema,
  integrity: z.string().regex(/^sha256-[A-Za-z0-9+/]{43}=$/),
  projectKind: z.string().optional(), version: z.string().optional(), author: z.string().optional(),
  readme: z.string().optional(), github: z.string().optional(), configRules: z.array(configSchema).max(100).default([]),
});
const localSchema = nodeSchema.safeExtend({
  script: z.instanceof(Blob).refine(file => file.size > 0 && file.size <= maxBytes),
  installedAt: z.number().int().positive(),
  version: z.string().trim().min(1).max(256),
  projectKind: z.never().optional(),
});
type LocalNode = z.infer<typeof localSchema>;
export type BrowserNode = z.infer<typeof nodeSchema> & { script?: Blob; installedAt?: number };

export async function pluginDigest(bytes: ArrayBuffer) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const revision = Array.from(digest, value => value.toString(16).padStart(2, "0")).join("");
  return { revision, integrity: "sha256-" + btoa(String.fromCharCode(...digest)) };
}

// 只在页面确认信任后写入，不提供可被请求触发的安装接口。
async function localNodes(install?: LocalNode) {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("toonflow.localNodes", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("nodes", { keyPath: "name" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<LocalNode[]>((resolve, reject) => {
      const transaction = database.transaction("nodes", install ? "readwrite" : "readonly");
      const store = transaction.objectStore("nodes");
      if (install) store.add(install);
      const read = install ? undefined : store.getAll();
      transaction.oncomplete = () => resolve(read?.result ?? []);
      transaction.onabort = () => reject(new Error(transaction.error?.name === "ConstraintError"
        ? "同名节点已安装，不能覆盖" : "本地节点读写失败，请检查站点存储空间与权限", { cause: transaction.error }));
    });
  } finally {
    database.close();
  }
}

export async function readNodes(): Promise<BrowserNode[]> {
  const response = await fetch("/nodes/index.json", { cache: "no-cache", redirect: "error" });
  if (!response.ok) throw new Error("内置节点清单读取失败");
  const parsed = z.array(nodeSchema).safeParse(await response.json());
  if (!parsed.success) throw new Error("内置节点清单无效");
  const nodes: BrowserNode[] = parsed.data;
  const names = new Set(nodes.map(node => node.name.toLowerCase()));
  for (const item of await localNodes()) {
    const local = localSchema.safeParse(item);
    if (local.success && !names.has(local.data.name.toLowerCase())) nodes.push(local.data);
  }
  for (const node of nodes) {
    const url = node.github && URL.canParse(node.github) ? new URL(node.github) : undefined;
    node.github = url?.origin === "https://github.com" && !url.username && !url.password ? url.href : "";
  }
  return nodes;
}

export async function downloadMarketPlugin(link: string, fileName: string, signal: AbortSignal) {
  const url = new URL(link);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("插件下载地址必须是 HTTPS 地址");
  const response = await fetch(url, {
    credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
    signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
  }).catch(error => {
    signal.throwIfAborted();
    throw new Error("无法下载插件，请检查网络和跨域权限，或在已安装页选择本地文件", { cause: error });
  });
  if (!response.ok || !response.body) throw new Error(`插件下载失败（HTTP ${response.status}）`);
  const reader = response.body.getReader();
  const chunks: BlobPart[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new Error("插件文件不能超过 20 MB");
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  return new File(chunks, fileName);
}

export async function installLocalNode(file: File, confirm: (revision: string) => Promise<boolean>, version?: string) {
  const name = /^([a-z][a-zA-Z0-9]{0,95})\.umd\.js$/.exec(file.name)?.[1];
  if (!name || Object.hasOwn(Object.prototype, name)) throw new Error("请选择小驼峰命名的节点脚本，例如 myNode.umd.js");
  if (!file.size || file.size > maxBytes) throw new Error("请选择非空且不超过 20 MB 的插件文件");
  const nodes = await readNodes();
  if (nodes.some(node => node.name.toLowerCase() === name.toLowerCase())) throw new Error("不能覆盖内置节点或已安装的同名节点");
  const bytes = await file.arrayBuffer();
  let source: string;
  try { source = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw new Error("节点文件不是有效的 UTF-8 文本"); }
  const header = /^\/\*! toonflowNode:([^\r\n]*) \*\/(?:\r?\n|$)/.exec(source);
  if (!header) throw new Error("没有找到节点声明，请选择节点脚手架生成的 .umd.js 文件");
  let metadata: Record<string, unknown>;
  try { metadata = z.record(z.string(), z.unknown()).parse(JSON.parse(header[1]!)); }
  catch { throw new Error("节点声明格式无效"); }
  if (metadata.serverTool !== undefined || metadata.projectKind !== undefined ||
    (metadata.localModels !== undefined && (!Array.isArray(metadata.localModels) || metadata.localModels.length))) {
    throw new Error("纯前端版仅支持不依赖配套服务、本地模型和项目扩展的画布节点");
  }
  const body = source.slice(header[0].length);
  if (!body.includes("toonflowNodeHost") || !new RegExp(`\\btoonflowNodes\\.${name}\\s*=`).test(body)) {
    throw new Error("节点脚本与宿主不兼容或导出名称与文件名不一致");
  }
  try { parse(source, { sourceType: "script", attachComment: false }); }
  catch { throw new Error("节点脚本语法无效，请重新构建完整的 .umd.js 文件"); }
  const digest = await pluginDigest(bytes);
  const node = localSchema.safeParse({ ...metadata, name, ...digest, script: new Blob([bytes]), installedAt: Date.now() });
  if (!node.success) throw new Error("节点名称、版本、配置或槽位声明无效");
  if (version && version !== node.data.version) throw new Error("下载文件的节点版本与市场声明不一致");
  if (!await confirm(digest.revision)) return;
  await localNodes(node.data);
  return { name, revision: digest.revision };
}
