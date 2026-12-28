import type { Express } from "express";
import { z } from "zod";
import { mkdir, withFileAccess, writeAtomic } from "@toonflow/file";
import { browserRoot, getBrowserFile } from "./fileHook";
import { revision, success } from "./workspace";

const revisionHeader = "X-Toonflow-Settings-Revision";
const personalDirectory = browserRoot + "/personalization";
const documentFields = z.object({ document: z.enum(["agents", "memory"]) });
const documentUpdate = documentFields.extend({ content: z.string().max(20000), revision: z.string().regex(/^[a-f0-9]{64}$/) });

async function personalDocument(name: string, update?: z.infer<typeof documentUpdate>) {
  const path = `${personalDirectory}/${name}.md`;
  return withFileAccess(["personalization:" + name], update ? "write" : "read", async () => {
    const file = await getBrowserFile(path).catch(cause => {
      if (cause?.code !== "ENOENT") throw cause;
    });
    if (file && file.size > 60003) throw Object.assign(new Error("个性化文档不能超过 20000 个字符"), { status: 413 });
    const content = file ? await file.text() : "";
    const current = await revision(new TextEncoder().encode(content));
    if (!update) return { content, revision: current };
    if (update.revision !== current) throw Object.assign(new Error("文件已被其他操作修改，请重新加载"), { status: 409 });
    await mkdir(personalDirectory, { recursive: true });
    await writeAtomic(path, update.content, { exclusive: !file });
    return { content: update.content, revision: await revision(new TextEncoder().encode(update.content)) };
  });
}
const saveSchema = z.object({
  expectedRevision: z.number().int().min(0).max(2147483646).optional(),
  settings: z.record(z.string(), z.json()),
});
type Update = z.infer<typeof saveSchema>;
type Snapshot = { settings: Update["settings"]; revision: number };

// 与单机设置使用同一摘要。先算好再进事务，避免等待 Web Crypto 时事务自动提交。
async function snapshot(settings: Update["settings"]): Promise<Snapshot> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(settings)));
  return { settings, revision: new DataView(digest).getUint32(0) % 2147483647 };
}

function storageError(cause: DOMException | null) {
  const full = cause?.name === "QuotaExceededError";
  return Object.assign(new Error(full ? "浏览器存储空间不足，设置未保存" : "无法读写浏览器设置，请检查站点存储权限", { cause }), { status: full ? 507 : 500 });
}

function accountToken(settings: Update["settings"]) {
  const account = settings.toonflowAccount;
  return account && typeof account === "object" && !Array.isArray(account) && typeof account.token === "string" ? account.token.trim() : "";
}

export async function accessSettings(update?: Update) {
  const empty = await snapshot({});
  const next = update && await snapshot(update.settings);
  const reset = next && next.settings.toonflowProvider != null
    ? await snapshot({ ...next.settings, toonflowProvider: null }) : next;
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("toonflow.settings", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("settings");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(storageError(request.error));
  });
  try {
    // 页面与 Service Worker 共用读写事务，跨标签页检查修订号和写入不可拆开。
    return await new Promise<Snapshot>((resolve, reject) => {
      const transaction = database.transaction("settings", next ? "readwrite" : "readonly");
      const store = transaction.objectStore("settings");
      const request: IDBRequest<Snapshot | undefined> = store.get("current");
      transaction.onabort = () => reject(storageError(transaction.error));
      request.onsuccess = () => {
        const current = request.result ?? empty;
        if (update?.expectedRevision !== undefined && update.expectedRevision !== current.revision) {
          reject(Object.assign(new Error("设置已更新，请重新读取后保存"), { status: 409 }));
          return;
        }
        // 账号切换与写入同一事务，刷新供应商前不能沿用上个账号的密钥。
        const token = next && accountToken(next.settings);
        const saved = token && token === accountToken(current.settings) ? next : reset;
        if (saved) store.put(saved, "current");
        transaction.oncomplete = () => resolve(saved ?? current);
      };
    });
  } finally {
    database.close();
  }
}

export async function getAccountToken() {
  return accountToken((await accessSettings()).settings);
}

export function registerSettings(app: Express) {
  app.get("/api/multiTenant/session", (_req, res) => {
    res.set("Cache-Control", "no-store").json({ code: 200, data: { user: null, enabled: false, cloudStorage: false }, message: "成功" });
  });

  app.use("/api/settings", (req, res, next) => {
    if (req.get("x-toonflow-workspace") !== "1") throw Object.assign(new Error("只允许 Toonflow 页面访问设置"), { status: 403 });
    res.set("Cache-Control", "no-store");
    next();
  });

  app.get("/api/settings/personalization/get", async (req, res) => {
    res.json(success(await personalDocument(documentFields.parse(req.query).document)));
  });
  app.put("/api/settings/personalization/save", async (req, res) => {
    const update = documentUpdate.parse(req.body);
    res.json(success(await personalDocument(update.document, update)));
  });

  app.get("/api/settings/get", async (_req, res) => {
    const { settings, revision } = await accessSettings();
    res.set(revisionHeader, String(revision)).json({ code: 200, data: settings, message: "成功" });
  });

  app.put("/api/settings/save", async (req, res) => {
    const { settings, revision } = await accessSettings(saveSchema.parse(req.body));
    const { general, customProviders, mediaProviderConfigs, toonflowProvider } = settings;
    const nodeMenu = general && typeof general === "object" && !Array.isArray(general) ? general.nodeMenu : undefined;
    const data = { customProviders, mediaProviderConfigs, toonflowProvider, nodeMenu: nodeMenu ?? null };
    res.set(revisionHeader, String(revision)).json({ code: 200, data, message: "设置已保存" });
  });
}
