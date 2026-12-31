import type { Express, Request } from "express";
import { gt, valid } from "semver";
import { z } from "zod";
import { panelMetadataSchema, panelNameFromFile, panelNameSchema, validatePanelSource } from "@toonflow/panel-scaffold/metadata";
import { pluginDigest, revisionSchema } from "./localNodes";
import { revision, success } from "./workspace";

const panelSchema = panelMetadataSchema.extend({ revision: revisionSchema });
const installedSchema = panelSchema.extend({
  script: z.instanceof(Blob).refine(file => file.size > 0 && file.size <= 20 * 1024 * 1024),
  installedAt: z.number().int().positive(),
  marketIdentifiers: z.array(z.string()),
});
const stateSchema = z.object({
  name: panelNameSchema,
  enabled: z.boolean(),
  bundleRevision: revisionSchema.optional(),
  removed: z.boolean().optional(),
  installed: installedSchema.optional(),
});
type PanelState = z.infer<typeof stateSchema>;
type Panel = z.infer<typeof panelSchema> & Partial<z.infer<typeof installedSchema>> & { enabled: boolean; builtin: boolean };

function fail(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status });
}

function requireWorkspace(req: Request) {
  if (req.get("x-toonflow-workspace") !== "1") fail("只允许 Toonflow 页面管理面板", 403);
}

// 只保存用户安装的脚本和启停、卸载状态。版本判断与写入在同一事务内，避免多标签页覆盖。
async function accessPanels(change?: (panels: Map<string, Panel>) => PanelState) {
  const response = await fetch("/panel/index.json", { cache: "no-cache", redirect: "error" });
  if (!response.ok) fail("内置面板清单读取失败", 500);
  const bundled = panelSchema.array().parse(await response.json());
  // 与独立服务一致，换应用版本或同版本替换内置脚本都重新同步。进入事务前计算摘要。
  const manifest = bundled.map(item => `${item.name}:${item.revision}`).sort();
  const bundleRevision = await revision(new TextEncoder().encode(JSON.stringify([import.meta.env.appVersion, manifest])));
  const panels = new Map<string, Panel>(bundled.map(item => [item.name, { ...item, enabled: true, builtin: true }]));
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("toonflow.panels", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("panels", { keyPath: "name" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<Map<string, Panel>>((resolve, reject) => {
      const transaction = database.transaction("panels", "readwrite");
      const store = transaction.objectStore("panels");
      const request = store.getAll();
      request.onsuccess = () => {
        try {
          const updates = new Map<string, PanelState>();
          for (const row of request.result) {
            const state = stateSchema.parse(row);
            const { name, installed, enabled, removed } = state;
            const builtin = panels.get(name);
            if (builtin && state.bundleRevision !== bundleRevision && (installed || removed)) {
              // 卸载只对当次构建有效。更新同名脚本时保留用户的禁用选择。
              builtin.enabled = removed || enabled;
              updates.set(name, { name, enabled: builtin.enabled });
              continue;
            }
            const current = installed ?? builtin;
            if (removed) panels.delete(name);
            else if (current?.name === name) panels.set(name, { ...current, enabled, builtin: !!builtin });
          }
          if (change) {
            const next = change(panels);
            updates.set(next.name, next);
          }
          for (const state of updates.values()) store.put({ ...state, bundleRevision });
        } catch (error) {
          transaction.abort();
          reject(error);
        }
      };
      transaction.oncomplete = () => resolve(panels);
      transaction.onabort = () => reject(new Error("面板读写失败，请检查浏览器存储空间与权限", { cause: transaction.error }));
    });
  } finally { database.close(); }
}

export async function installPanel(file: File, confirm: (revision: string) => boolean, market?: { version?: string; identifier?: string }) {
  const name = panelNameFromFile(file.name);
  if (!name) fail("请选择小驼峰命名的 .panel.js 文件");
  if (!file.size || file.size > 20 * 1024 * 1024) fail("请选择非空且不超过 20 MB 的插件文件");
  const bytes = await file.arrayBuffer();
  const metadata = validatePanelSource(new TextDecoder("utf-8", { fatal: true }).decode(bytes), name);
  if (market?.version && market.version !== metadata.version) fail("面板文件版本与插件市场不一致", 409);
  const { revision } = await pluginDigest(bytes);
  if (!confirm(revision)) fail("已取消安装");
  await accessPanels(panels => {
    const current = panels.get(name);
    if (!current && [...panels.keys()].some(key => key.toLowerCase() === name.toLowerCase())) fail("面板文件名大小写冲突", 409);
    if (current && (!valid(current.version) || !valid(metadata.version) || !gt(metadata.version, current.version))) {
      fail("面板已安装，请选择更高版本", 409);
    }
    const identifiers = new Set(current?.marketIdentifiers);
    if (market?.identifier) identifiers.add(market.identifier);
    const installed = { ...metadata, revision, marketIdentifiers: [...identifiers], installedAt: Date.now(), script: file };
    return { name, enabled: current?.enabled ?? false, installed };
  });
  return { name, revision };
}

async function readScript(panel: Panel) {
  let bytes: ArrayBuffer;
  if (panel.script) bytes = await panel.script.arrayBuffer();
  else {
    const response = await fetch(`/panel/${panel.name}.panel.js?revision=${panel.revision}`, { redirect: "error" });
    if (!response.ok) fail("内置面板脚本读取失败", 500);
    bytes = await response.arrayBuffer();
  }
  if ((await pluginDigest(bytes)).revision !== panel.revision) fail("面板脚本完整性校验失败", 409);
  return new Uint8Array(bytes);
}

export function registerPanels(app: Express) {
  app.get("/api/panels/get", async (req, res) => {
    const canManage = req.get("x-toonflow-workspace") === "1";
    const panels = [...(await accessPanels()).values()].filter(panel => canManage || panel.enabled);
    res.set("Cache-Control", "no-store").json(success(panels.sort((a, b) => a.name.localeCompare(b.name))
      .map(({ script, ...panel }) => ({ ...panel, canManage, url: `/api/panels/files?name=${panel.name}` }))));
  });
  app.get("/api/panels/files", async (req, res) => {
    const { name, revision } = z.object({ name: panelNameSchema, revision: revisionSchema.optional() }).parse(req.query);
    const panel = (await accessPanels()).get(name);
    if (!panel?.enabled) fail("面板不存在或未启用", 404);
    if (revision && revision !== panel.revision) fail("面板已更新，请重试", 409);
    res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }).type("application/javascript").send(await readScript(panel));
  });
  app.put("/api/panels/setEnabled", async (req, res) => {
    requireWorkspace(req);
    const { name, enabled } = z.object({ name: panelNameSchema, enabled: z.boolean() }).parse(req.body);
    await accessPanels(panels => {
      const panel = panels.get(name);
      if (!panel) fail("面板不存在", 404);
      return { name, enabled, installed: panel.script ? installedSchema.parse(panel) : undefined };
    });
    res.json(success({ name, enabled }));
  });
  app.delete("/api/panels/uninstall", async (req, res) => {
    requireWorkspace(req);
    const name = panelNameSchema.parse(req.body?.name);
    await accessPanels(panels => {
      if (!panels.has(name)) fail("面板不存在", 404);
      return { name, enabled: false, removed: true };
    });
    res.json(success(null));
  });
  app.get("/api/plugins/export", async (req, res, next) => {
    if (req.query.type !== "panel") return next();
    requireWorkspace(req);
    const name = panelNameSchema.parse(req.query.name);
    const panel = (await accessPanels()).get(name);
    if (!panel) fail("面板不存在", 404);
    res.set("Content-Disposition", `attachment; filename="${name}.panel.js"`).type("application/octet-stream").send(await readScript(panel));
  });
}
