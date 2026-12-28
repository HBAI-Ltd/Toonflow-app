import type { Express, Response } from "express";
import { sttnAsset } from "@toonflow/server/sttn";
import type { LocalModelClient, LocalModelItem } from "@toonflow/plugin-server/localModelClient";
import { z } from "zod";
import type { BrowserRequest } from "./expressHook/request";
import { modelCatalog, type ModelAsset } from "./modelCatalog";
import { registerModelJobs } from "./modelJob";
import { registerModelProbe } from "./modelProbe";
import { runModel } from "./modelRuntime";
import { revision, success } from "./workspace";

const progress = new Map<string, NonNullable<LocalModelItem["progress"]>>();
const listeners = new Set<Response>();
const installFields = z.object({ id: z.string(), source: z.string().optional() });

function findAsset(id: string) {
  const asset = modelCatalog.find(item => item.id === id);
  if (!asset) throw Object.assign(new Error("当前浏览器版不支持此模型"), { status: 404 });
  return asset;
}

// 以清单摘要区分模型版本。只在安装完成后提交文件，列目录不读取权重内容。
async function modelStore<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("toonflow.localModels", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("weights");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction("weights", mode);
      const request = action(transaction.objectStore("weights"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(new Error("浏览器模型存储失败，请检查空间与权限", { cause: transaction.error }));
    });
  } finally {
    database.close();
  }
}

const model: LocalModelClient = {
  async list() {
    const keys = new Set(await modelStore("readonly", store => store.getAllKeys()));
    return modelCatalog.map(({ sha256, ...item }) => {
      const installed = keys.has(sha256);
      const canRun = installed && item.requiredAssetIds.every(id => keys.has(findAsset(id).sha256));
      return { ...item, installed, canRun, installing: progress.has(item.id), progress: progress.get(item.id) };
    });
  },
  async run(request, signal = new AbortController().signal) {
    signal.throwIfAborted();
    const asset = findAsset(request.id);
    return runModel(request, signal, async () => {
      const file = await modelStore<File | undefined>("readonly", store => store.get(asset.sha256));
      if (!file || file.size !== asset.size) throw new Error("请先下载或导入模型：" + asset.name);
      return file;
    });
  },
};

async function status() {
  return { target: "web", directory: "", items: await model.list() };
}

function notify(event: string, data: unknown) {
  const message = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of listeners) res.write(message);
}

async function readWeights(body: ReadableStream<Uint8Array>, size: number, report: (count: number) => void) {
  const reader = body.getReader();
  const bytes = new Uint8Array(size);
  let received = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (received + value.byteLength > size) {
        await reader.cancel();
        throw new Error("模型文件大于清单标注的大小");
      }
      bytes.set(value, received);
      received += value.byteLength;
      report(received);
    }
  } finally {
    reader.releaseLock();
  }
  if (received !== size) throw new Error("模型文件不完整，请切换线路或重新导入");
  return bytes;
}

async function install(asset: ModelAsset, request: Request, source?: string) {
  const { id, size, fileName, sha256 } = asset;
  if (progress.has(id)) throw Object.assign(new Error("正在安装此模型"), { status: 409 });
  const importing = request.headers.get("content-type") === "application/octet-stream";
  const url = asset.sources.find(item => item.id === source)?.url;
  if (!importing && !url) throw Object.assign(new Error("模型下载线路无效"), { status: 400 });
  const { signal } = request;
  const phase = importing ? "importing" : "downloading";
  let last = 0;
  function report(received: number, verifying = false) {
    if (received && !verifying && performance.now() - last < 120) return;
    last = performance.now();
    const state = { phase: verifying ? "verifying" : phase, received, total: size } as const;
    progress.set(id, state);
    notify("progress", { id, progress: state });
  }
  async function download(address: string, length: number, offset = 0) {
    const timeout = AbortSignal.timeout(15 * 60000);
    try {
      const response = await fetch(address, { signal: AbortSignal.any([signal, timeout]), credentials: "omit", referrerPolicy: "no-referrer" });
      if (!response.ok || !response.body) throw new Error(response.statusText);
      return await readWeights(response.body, length, count => report(offset + count));
    } catch (cause) {
      signal.throwIfAborted();
      if (timeout.aborted) throw new Error("模型下载超时，请切换线路或导入文件", { cause });
      throw new Error("模型下载失败，请切换线路或导入文件", { cause });
    }
  }
  report(0);
  try {
    let bytes: Uint8Array;
    if (importing) {
      if (!request.body) throw new Error("请选择模型文件");
      bytes = await readWeights(request.body, size, report);
    } else if (id === "sttn") {
      // 只向清单中的发布路径取分片，先逐一校验，再复用服务端的合成算法。
      const parts: Uint8Array[] = [];
      let offset = 0;
      for (const part of sttnAsset.parts) {
        const data = await download(new URL(part.fileName, url).href, part.size, offset);
        if (await revision(data) !== part.sha256) throw new Error("模型分片校验失败：" + part.fileName);
        parts.push(data);
        offset += part.size;
      }
      bytes = sttnAsset.build(parts);
    } else {
      bytes = await download(url!, size);
    }
    report(size, true);
    if (bytes.length !== size || await revision(bytes) !== sha256) throw new Error("模型文件校验失败，请切换线路或重新导入");
    signal.throwIfAborted();
    const file = new File([bytes as Uint8Array<ArrayBuffer>], fileName, { type: "application/octet-stream" });
    await modelStore("readwrite", store => store.put(file, sha256));
  } finally {
    progress.delete(id);
    if (listeners.size) notify("status", await status());
  }
}

export function registerLocalModels(app: Express) {
  app.get("/api/localModels/status", async (req, res) => {
    const data = await status();
    if (req.get("Accept") !== "text/event-stream") return res.json(success(data));
    if (res.destroyed) return;
    listeners.add(res);
    res.once("close", () => listeners.delete(res));
    res.type("text/event-stream").write(`event: status\ndata: ${JSON.stringify(data)}\n\n`);
  });
  app.post("/api/localModels/download", async (req, res) => {
    const { id, source } = installFields.parse(req.body);
    await install(findAsset(id), (req as unknown as BrowserRequest).source, source);
    res.json(success());
  });
  app.post("/api/localModels/importFile", async (req, res) => {
    if (!req.is("application/octet-stream")) throw Object.assign(new Error("请导入模型文件"), { status: 400 });
    const { id } = installFields.parse(req.query);
    await install(findAsset(id), (req as unknown as BrowserRequest).source);
    res.json(success());
  });
  app.post("/api/localModels/run", async (req, res) => {
    const { id } = installFields.parse(req.body);
    res.json(success(await model.run({ ...req.body, id }, (req as unknown as BrowserRequest).source.signal)));
  });
  registerModelJobs(app, model);
  registerModelProbe(app, model);
}
