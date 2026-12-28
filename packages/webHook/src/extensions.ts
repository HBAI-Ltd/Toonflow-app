import type { Express, Request } from "express";
import { z } from "zod";
import { configSchema, revisionSchema } from "./localNodes";
import { nodeConfig, nodeStates } from "./nodes";
import { success } from "./workspace";

const name = z.string().max(96).regex(/^ext-[a-z][a-zA-Z0-9]*$/);
const extensionSchema = z.object({
  id: name, displayName: z.string().trim().min(1), version: z.string().trim().min(1),
  extensions: z.array(z.string().regex(/^[a-z0-9]+$/)), resourceKind: z.enum(["file", "canvasNode"]),
  icon: z.string().optional(), text: z.boolean().optional(), configRules: z.array(configSchema).max(100).default([]),
  readme: z.string().default(""), author: z.string().default(""), github: z.string().default(""),
  revision: revisionSchema, integrity: z.string().regex(/^sha256-[A-Za-z0-9+/]{43}=$/),
});

function requireWorkspace(req: Request) {
  if (req.get("x-toonflow-workspace") !== "1") throw Object.assign(new Error("只允许 Toonflow 页面管理文件扩展"), { status: 403 });
}

async function readExtensions() {
  const response = await fetch("/ext/index.json", { cache: "no-cache", redirect: "error" });
  if (!response.ok) throw new Error("内置文件扩展清单读取失败");
  const parsed = z.array(extensionSchema).safeParse(await response.json());
  if (!parsed.success) throw new Error("内置文件扩展清单无效");
  return parsed.data;
}

async function readScript(extension: z.infer<typeof extensionSchema>) {
  const response = await fetch(`/ext/${extension.id.slice(4)}.ext.js?revision=${extension.revision}`, {
    integrity: extension.integrity, redirect: "error",
  });
  if (!response.ok) throw new Error("内置文件扩展读取失败");
  return response.arrayBuffer();
}

export function registerExtensions(app: Express) {
  // 扩展 ID 带有 ext- 前缀，与节点名不冲突。启停、配置沿用同一个浏览器插件状态库。
  let extensions: Awaited<ReturnType<typeof readExtensions>> | undefined;
  async function findExtension(id: string) {
    const extension = (extensions ??= await readExtensions()).find(item => item.id === id);
    if (!extension) throw Object.assign(new Error("文件扩展不存在"), { status: 404 });
    return extension;
  }
  app.get("/api/ext/list", async (req, res) => {
    const canManage = req.get("x-toonflow-workspace") === "1";
    const [list, states] = await Promise.all([readExtensions(), nodeStates()]);
    extensions = list;
    const byName = new Map(states.map(state => [state.name, state]));
    const data = list.map(({ integrity, ...extension }) => ({
      ...extension, name: extension.id, url: `/api/ext/read?name=${extension.id}`, builtin: true,
      canManage, canConfigure: canManage, enabled: byName.get(extension.id)?.enabled !== false,
      config: canManage ? nodeConfig(extension.configRules, byName.get(extension.id)?.config ?? {}) : {},
    }));
    res.set("Cache-Control", "no-store").json(success(data));
  });
  app.get("/api/ext/read", async (req, res) => {
    const input = z.object({ name, revision: z.string().optional() }).parse(req.query);
    const extension = await findExtension(input.name);
    if ((await nodeStates(input.name))[0]?.enabled === false) throw Object.assign(new Error("文件扩展已停用"), { status: 404 });
    // 文档加载器在脚本版本号后追加当前页面刷新扩展清单的次数。
    if (input.revision && input.revision.split("-")[0] !== extension.revision) throw Object.assign(new Error("文件扩展已更新，请重新打开"), { status: 409 });
    res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }).type("application/javascript").send(await readScript(extension));
  });
  app.get("/api/plugins/export", async (req, res, next) => {
    if (req.query.type !== "ext") return next();
    requireWorkspace(req);
    const extension = await findExtension(name.parse(req.query.name));
    const fileName = `${extension.id.slice(4)}.ext.js`;
    res.set({ "Cache-Control": "no-store", "Content-Disposition": `attachment; filename="${fileName}"` })
      .type("application/octet-stream").send(await readScript(extension));
  });
  app.put("/api/ext/setEnabled", async (req, res) => {
    requireWorkspace(req);
    const input = z.object({ name, enabled: z.boolean() }).parse(req.body);
    await findExtension(input.name);
    await nodeStates(input.name, { enabled: input.enabled });
    res.json(success(input));
  });
  app.put("/api/ext/save", async (req, res) => {
    requireWorkspace(req);
    const input = z.object({ name, config: configSchema }).parse(req.body);
    const { configRules } = await findExtension(input.name);
    const config = nodeConfig(configRules, input.config, true);
    for (const { type, field, props, title } of configRules) {
      if (typeof field !== "string" || !Object.hasOwn(config, field)) continue;
      const value = config[field];
      const limits = props && typeof props === "object" && !Array.isArray(props) ? props : {};
      if (type === "switch" && value !== (limits.activeValue ?? true) && value !== (limits.inactiveValue ?? false)
        || type === "inputNumber" && (typeof value !== "number" || typeof limits.min === "number" && value < limits.min || typeof limits.max === "number" && value > limits.max)) {
        throw Object.assign(new Error(`${title || field}的配置值无效`), { status: 400 });
      }
    }
    await nodeStates(input.name, { config });
    res.json(success(config));
  });
}
