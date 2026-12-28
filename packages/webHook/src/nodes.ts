import type { Express, Request } from "express";
import { z } from "zod";
import { configSchema, nameSchema, pluginDigest, readNodes, revisionSchema, type BrowserNode } from "./localNodes";

type Config = z.infer<typeof configSchema>;
type NodeState = { name: string; enabled?: boolean; config?: Config };

// 状态与脚本分开保存，启停和配置的读改写共用一个事务，避免不同标签页互相覆盖。
export async function nodeStates(name?: string, update?: Omit<NodeState, "name">) {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("toonflow.nodes", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("states", { keyPath: "name" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<NodeState[]>((resolve, reject) => {
      const transaction = database.transaction("states", update ? "readwrite" : "readonly");
      const store = transaction.objectStore("states");
      const request: IDBRequest<NodeState[]> = store.getAll(name);
      if (update) request.onsuccess = () => store.put({ ...request.result[0], name, ...update });
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(new Error("节点状态读写失败，请检查浏览器存储空间与权限", { cause: transaction.error }));
    });
  } finally {
    database.close();
  }
}

export function nodeConfig(rules: BrowserNode["configRules"], config: Config, validate = false) {
  const result: Config = Object.create(null);
  function visit(rules: Config[string][], conditional: boolean) {
    for (const rule of rules) {
      if (!rule || typeof rule !== "object" || Array.isArray(rule)) continue;
      const { field, children, control } = rule;
      if (typeof field === "string" && field) {
        const submitted = Object.hasOwn(config, field);
        const value = submitted ? config[field] : rule.value;
        const required = rule.required === true || (Array.isArray(rule.validate) && rule.validate.some(item =>
          item && typeof item === "object" && !Array.isArray(item) && item.required === true));
        if (validate && required && (submitted || !conditional) &&
          (value == null || (typeof value === "string" && !value.trim()) || (Array.isArray(value) && !value.length))) {
          const label = typeof rule.title === "string" && rule.title.trim() ? rule.title : field;
          throw Object.assign(new Error(`请填写${label}`), { status: 400 });
        }
        if (value !== undefined) result[field] = value;
      }
      if (Array.isArray(children)) visit(children, conditional);
      if (Array.isArray(control)) for (const item of control) {
        if (item && typeof item === "object" && !Array.isArray(item) && Array.isArray(item.rule)) visit(item.rule, true);
      }
    }
  }
  visit(rules, false);
  return result;
}

function requireWorkspace(req: Request) {
  if (req.get("x-toonflow-workspace") !== "1") throw Object.assign(new Error("只允许 Toonflow 页面管理节点"), { status: 403 });
}

async function readScript(node: BrowserNode) {
  if (node.script) {
    const bytes = await node.script.arrayBuffer();
    const digest = await pluginDigest(bytes);
    if (digest.revision !== node.revision || digest.integrity !== node.integrity) throw new Error("本地节点脚本完整性校验失败");
    return new Uint8Array(bytes);
  }
  const response = await fetch(`/nodes/${node.name}.umd.js?revision=${node.revision}`, {
    integrity: node.integrity, redirect: "error",
  });
  if (!response.ok) throw new Error("内置节点脚本读取失败");
  return new Uint8Array(await response.arrayBuffer());
}

export function registerNodes(app: Express) {
  let nodes: BrowserNode[] | undefined;
  async function getNode(name: string) {
    const node = (nodes ??= await readNodes()).find(item => item.name === name);
    if (!node) throw Object.assign(new Error("节点不存在"), { status: 404 });
    return node;
  }
  app.get("/api/nodes/get", async (req, res) => {
    const canConfigure = req.get("x-toonflow-workspace") === "1";
    const [list, states] = await Promise.all([readNodes(), nodeStates()]);
    nodes = list;
    const byName = new Map(states.map(item => [item.name, item]));
    const data = list.map(({ integrity, script, ...node }) => ({
      ...node, url: `/api/nodes/files?name=${node.name}`, builtin: !script, origin: script ? "disk" : "module",
      enabled: byName.get(node.name)?.enabled !== false, canConfigure,
      config: canConfigure ? nodeConfig(node.configRules, byName.get(node.name)?.config ?? {}) : {},
    }));
    res.set("Cache-Control", "no-store").json({ code: 200, data, message: "成功" });
  });
  app.get("/api/nodes/files", async (req, res) => {
    const { name, revision } = z.object({ name: nameSchema, revision: revisionSchema.optional() }).parse(req.query);
    const node = await getNode(name);
    if ((await nodeStates(name))[0]?.enabled === false) return res.status(404).json({ code: 404, data: null, message: "节点未启用" });
    if ((node.script || revision) && revision !== node.revision) return res.status(409).json({ code: 409, data: null, message: "节点已更新，请重试" });
    res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }).type("application/javascript").send(await readScript(node));
  });
  app.put("/api/nodes/setEnabled", async (req, res) => {
    requireWorkspace(req);
    const { name, enabled } = z.object({ name: nameSchema, enabled: z.boolean() }).parse(req.body);
    await getNode(name);
    await nodeStates(name, { enabled });
    res.json({ code: 200, data: { name, enabled }, message: "成功" });
  });
  app.put("/api/nodes/save", async (req, res) => {
    requireWorkspace(req);
    const { name, config } = z.object({ name: nameSchema, config: configSchema }).parse(req.body);
    const data = nodeConfig((await getNode(name)).configRules, config, true);
    await nodeStates(name, { config: data });
    res.json({ code: 200, data, message: "节点配置已保存" });
  });
  app.get("/api/plugins/export", async (req, res) => {
    requireWorkspace(req);
    const { name } = z.object({ type: z.literal("node"), name: nameSchema }).parse(req.query);
    const node = await getNode(name);
    res.set("Content-Disposition", `attachment; filename="${name}.umd.js"`).type("application/octet-stream").send(await readScript(node));
  });
}
