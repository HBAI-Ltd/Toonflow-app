import { currentModules, nodeBinding, nodeSlots } from "@/utils/multiTenant/registry";
import { t } from "@/lib/i18n";
import { errorFromCause } from "@/lib/responseFormat";
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, readdir, writeAtomic } from "@toonflow/file";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import { mergeLocalModelDeclarations } from "@toonflow/plugin-server/localModels";
import { nodeSlotMetadataSchema } from "@toonflow/plugin-server/nodeSlots";
import conf from "@/utils/conf";
import { parseNodeMetadata } from "./nodeMetadata";
import { loadToolModule, parseTool, validateToolConfig } from "./tools";

export const nodeNameSchema = z.string().max(96).regex(/^[a-z][a-zA-Z0-9]*$/);
export const nodesDirectory = resolve(dirname(conf.path), "nodes");
export const configRulesSchema = z.array(z.record(z.string(), z.json())).max(100);
type ConfigRule = z.infer<typeof configRulesSchema>[number];

function missing(cause: NodeJS.ErrnoException) {
  if (cause.code !== "ENOENT") throw cause;
}

// 审批包即使在磁盘没有同名文件也要列出。清单已下线的节点不得退回到旧的磁盘版本。
export async function listNodeNames() {
  const directory = await lstat(nodesDirectory).catch(missing);
  const files = directory?.isDirectory() ? await readdir(nodesDirectory, { withFileTypes: true }).catch(missing) : [];
  const names = new Set<string>();
  for (const file of files ?? []) {
    const name = file.isFile() && /^([a-z][a-zA-Z0-9]{0,95})\.umd\.js$/.exec(file.name)?.[1];
    if (name && nodeBinding(name) !== null) names.add(name);
  }
  const snapshot = currentModules();
  for (const name of nodeSlots) if (snapshot?.bindings.get(name)?.asset) names.add(name);
  return [...names].sort((left, right) => left.localeCompare(right));
}

export function parseNodeDeclaration(source: string) {
  const metadata = parseNodeMetadata(source);
  if (source.startsWith("/*! toonflowNode:") && !Object.keys(metadata).length) {
    throw Object.assign(new Error("节点声明无效，请重新构建节点"), { status: 400 });
  }
  const slots = nodeSlotMetadataSchema.safeParse(metadata);
  if (!slots.success) throw Object.assign(new Error("节点槽位声明无效，请重新构建节点", { cause: slots.error }), { status: 400 });
  return { metadata, slotMetadata: slots.data };
}

export async function readNodePackage(name: string, includeDisabled = false) {
  nodeNameSchema.parse(name);
  const binding = nodeBinding(name);
  if (binding === null) throw Object.assign(new Error("节点未启用"), { status: 404, code: "ENOENT" });
  const directory = await lstat(nodesDirectory).catch(missing);
  if (directory && !directory.isDirectory()) throw Object.assign(new Error("节点目录必须是普通文件夹"), { status: 403 });
  const marker = await lstat(resolve(nodesDirectory, name + ".disabled")).catch(missing);
  if (marker && !includeDisabled) throw Object.assign(new Error("节点已禁用"), { status: 404, code: "ENOENT" });
  const asset = binding?.asset;
  let bytes: Buffer;
  let installedAt = 0;
  if (asset) bytes = asset.bytes;
  else {
    const path = resolve(nodesDirectory, name + ".umd.js");
    const file = await lstat(path).catch(missing);
    if (!file) throw Object.assign(new Error("节点不存在"), { status: 404, code: "ENOENT" });
    if (!file.isFile()) throw Object.assign(new Error("节点文件无效"), { status: 400 });
    if (file.size > 20 * 1024 * 1024) throw Object.assign(new Error("节点文件不能超过 20 MB"), { status: 400 });
    installedAt = file.mtimeMs;
    bytes = await readFile(path);
  }
  if (bytes.length > 20 * 1024 * 1024) throw Object.assign(new Error("节点文件不能超过 20 MB"), { status: 400 });
  const source = bytes.toString("utf8");
  const revision = asset?.digest ?? createHash("sha256").update(bytes).digest("hex");
  return { source, bytes, ...parseNodeDeclaration(source), installedAt, revision, enabled: !marker, origin: asset ? "module" : "disk" };
}

function nodeDetails(name: string, metadata: Record<string, unknown>, installedAt: number) {
  let github = "";
  if (typeof metadata.github === "string" && URL.canParse(metadata.github)) {
    const url = new URL(metadata.github);
    if (url.origin === "https://github.com" && !url.username && !url.password) github = url.href;
  }
  const rules = configRulesSchema.safeParse(metadata.configRules ?? []);
  if (!rules.success) throw Object.assign(new Error("节点配置表单规则无效，请重新构建节点"), { status: 400 });
  return {
    name,
    installedAt: conf.get("pluginInstalledAt", {})[`node:${name}`] ?? installedAt,
    projectKind: typeof metadata.projectKind === "string" ? metadata.projectKind : undefined,
    displayName: typeof metadata.displayName === "string" && metadata.displayName.trim() ? metadata.displayName : name,
    version: typeof metadata.version === "string" ? metadata.version.trim() : "",
    author: typeof metadata.author === "string" ? metadata.author : "",
    readme: typeof metadata.readme === "string" ? metadata.readme : "",
    github,
    configRules: rules.data,
  };
}

export async function readNode(name: string) {
  const { metadata, slotMetadata, installedAt, revision, enabled, origin } = await readNodePackage(name, true);
  return { ...nodeDetails(name, metadata, installedAt), ...slotMetadata, revision, enabled, origin };
}

export function parseNodeModels(source: string) {
  const { localModels, serverTool } = parseNodeMetadata(source);
  const toolHeader = typeof serverTool === "string" ? serverTool.match(/^\/\*! toonflowTool:([^\r\n]*) \*\/(?:\r?\n|$)/)?.[1] : undefined;
  try { return mergeLocalModelDeclarations(localModels, toolHeader ? JSON.parse(toolHeader).localModels : undefined); }
  catch (cause) { throw Object.assign(new Error("节点或配套工具的本地模型声明无效或冲突", { cause }), { status: 400 }); }
}

export function parseNodeServerTool(source: string, name: string) {
  const embedded = parseNodeMetadata(source).serverTool;
  if (embedded === undefined) return;
  if (typeof embedded !== "string" || !embedded.trim() || Buffer.byteLength(embedded, "utf8") > 20 * 1024 * 1024) {
    throw Object.assign(new Error(t`节点配套服务源码无效或超过 20 MB`), { status: 400 });
  }
  const parsed = parseTool(embedded, name);
  try {
    if (!new Bun.Transpiler({ loader: "js" }).scan(embedded).exports.includes("default")) throw new Error("default");
  } catch { throw Object.assign(new Error(t`节点配套服务脚本语法无效或缺少默认导出`), { status: 400 }); }
  return { source: embedded, metadata: parsed.metadata };
}

export async function listNodeServerTools() {
  const result: { name: string; displayName: string; revision: string; loadError?: string }[] = [];
  for (const name of await listNodeNames()) {
    let revision = "";
    try {
      const bundle = await readNodePackage(name);
      revision = bundle.revision;
      const tool = parseNodeServerTool(bundle.source, name);
      if (tool) result.push({ name, revision, displayName: tool.metadata.displayName });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      // 保留故障节点的名称，不能静默改用同名全局工具。
      result.push({ name, revision, displayName: name, loadError: errorFromCause(error).message });
    }
  }
  return result;
}

export async function loadNodeServerTool(name: string, expectedRevision?: string) {
  const bundle = await readNodePackage(name);
  if (expectedRevision && bundle.revision !== expectedRevision) throw new Error("节点已更新，请重试");
  const tool = parseNodeServerTool(bundle.source, name);
  if (!tool) throw Object.assign(new Error(t`节点 ${name} 没有配套服务工具，请重新安装完整节点`), { status: 400 });
  const revision = createHash("sha256").update(tool.source).digest("hex");
  // ACT: 仅缓存已安装可信节点内的同名服务，源码修订使用独立文件；不写全局工具、不清理旧修订或用户作品。
  let directory = nodesDirectory;
  if (bundle.origin === "module") await mkdir(directory, { recursive: true });
  for (const segment of ["pluginResources", name]) {
    const parent = await lstat(directory);
    if (!parent.isDirectory() || parent.isSymbolicLink()) throw Object.assign(new Error(t`节点服务缓存目录无效`), { status: 403 });
    directory = resolve(directory, segment);
    await mkdir(directory, { recursive: true });
  }
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw Object.assign(new Error(t`节点服务缓存目录无效`), { status: 403 });
  const path = resolve(directory, `server${revision}.tool.js`);
  const cached = await lstat(path).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
  if (cached && !cached.isFile()) throw Object.assign(new Error(t`节点服务缓存文件无效`), { status: 403 });
  if (!cached) {
    await writeAtomic(path, tool.source, { exclusive: true }).catch((error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error; });
  }
  if (!(await lstat(path)).isFile()) throw Object.assign(new Error(t`节点服务缓存文件无效`), { status: 403 });
  if (await readFile(path, "utf8") !== tool.source) throw Object.assign(new Error(t`节点服务缓存与已安装修订不一致`), { status: 409 });
  const loaded = await loadToolModule(path, tool.metadata, { kind: "node", name, revision: bundle.revision });
  return { ...loaded, config: validateToolConfig(loaded.plugin, getNodeConfig(nodeDetails(name, bundle.metadata, bundle.installedAt))) };
}

export function configFields(rules: ConfigRule[], conditional = false): { rule: ConfigRule; conditional: boolean }[] {
  return rules.flatMap(rule => {
    const children = Array.isArray(rule.children) ? rule.children.filter(item => item && typeof item === "object" && !Array.isArray(item)) as ConfigRule[] : [];
    const controls = Array.isArray(rule.control) ? rule.control.flatMap(control => control && typeof control === "object" && !Array.isArray(control)
      && Array.isArray(control.rule) ? control.rule.filter(item => item && typeof item === "object" && !Array.isArray(item)) as ConfigRule[] : []) : [];
    return [{ rule, conditional }, ...configFields(children, conditional), ...configFields(controls, true)];
  });
}

export function declaredConfig(rules: ConfigRule[], config: Record<string, unknown>) {
  return Object.fromEntries(configFields(rules).map(({ rule }) => rule)
    .filter(rule => typeof rule.field === "string" && rule.field.length > 0)
    .flatMap(rule => {
      const field = rule.field as string;
      const value = Object.hasOwn(config, field) ? config[field] : rule.value;
      return value === undefined ? [] : [[field, value]];
    }));
}

export function getNodeConfig(node: { name: string; configRules: ConfigRule[] }) {
  const configs = conf.get("nodeConfigs", {});
  return declaredConfig(node.configRules, Object.hasOwn(configs, node.name) ? configs[node.name]! : {});
}

export function validateNodeConfig(rules: ConfigRule[], config: Record<string, unknown>) {
  const parsed = declaredConfig(rules, config);
  for (const { rule, conditional } of configFields(rules)) {
    const required = rule.required === true || (Array.isArray(rule.validate) && rule.validate.some(validation =>
      validation && typeof validation === "object" && !Array.isArray(validation) && validation.required === true));
    if (!required || typeof rule.field !== "string" || !rule.field) continue;
    // ACT: 条件控件由表单决定是否提交；隐藏且未提交的字段不触发必填校验。
    if (conditional && !Object.hasOwn(config, rule.field)) continue;
    const value = Object.hasOwn(parsed, rule.field) ? parsed[rule.field] : undefined;
    if (value == null || (typeof value === "string" && !value.trim()) || (Array.isArray(value) && !value.length)) {
      const label = typeof rule.title === "string" && rule.title.trim() ? rule.title : rule.field;
      throw Object.assign(new Error(t`请填写${label}`), { status: 400 });
    }
  }
  return parsed;
}
