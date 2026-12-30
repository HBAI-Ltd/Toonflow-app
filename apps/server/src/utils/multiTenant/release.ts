import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { existsSync, readFile, realpath, stat } from "@toonflow/file";
import { z } from "zod";
import { approvalSchema, type inventorySchema, readsVersion, extensionPath, observedOnly, planSchema, reservedSlots, scopeSchema, selection, tenantWebFile } from "@toonflow/multi-tenant-scaffold/extension";
import type { ExtensionRequest } from "@toonflow/multi-tenant-scaffold/runtime";
import { imports, moduleImports } from "./serverSdk";
import { distributionRoot, moduleFile, readInventory } from "./inventory";
import { catalog, discoverNodes, serviceLabels } from "./catalog";
import { readFields, readOperations, readPanel } from "./isolated";
import { moduleAccess } from "./access";
import { requestIdentity } from "./context";
import { success } from "@/lib/responseFormat";
import type { HostModule } from "./control";
import type { Response } from "express";
import { eventHooks, type EventHandler } from "./eventExtension";
import { bundlePrefix } from "@toonflow/multi-tenant-scaffold/installer";
import { parseModuleManifest, removeModuleFiles, storeModule, uploadedPackage, type ModuleUpload } from "./moduleUpload";
import { includesVersion, openPlan, planConflict, type ModuleSelection, type ModuleSelections } from "./modulePlan";
import { currentModules, eventBus, indexCapabilities, nodeSlots, publish, runModuleBackground, stageModules } from "./registry";
import type { Adapter, Binding, Entry } from "./registry";
import { notifyModelCatalogChange } from "@/utils/localModel/events";
import { databaseWriteBlock } from "@/utils/database/settings";
import { cloudStorageRoot } from "@/utils/storage";
import { storageWriteBlock } from "@/utils/storage/settings";
import { admitWrite, deploymentPaused } from "./deployment";
import { trackBackground } from "./transfer";
import { readStartupFile, updateStartupFile } from "./startup";

const pages = new Set(["adminShell", "memberShell"]);
const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const load = createRequire(import.meta.url);
type Selection = z.infer<typeof selection>;

// 一个进程只服务一个站点。预装、部署配置与超管安装的版本共用相同的运行契约。
type Approval = z.infer<typeof approvalSchema>;
type Installed = z.infer<typeof inventorySchema>[number];

// 部署基线拥有最低能力约束。版本包不能自行降低要求或改变数据回退范围。
function compatible(base: Installed | undefined, grant: Approval) {
  if (!base?.required && !base?.contract) return true;
  return base.api === grant.api && base.trust === grant.trust && (!base.web || !!grant.web) &&
    (!base.server || !!grant.server) && base.roles.every(role => grant.roles.includes(role)) &&
    (base.provides ?? []).every(key => grant.provides?.includes(key));
}

function probeContract(adapter: Adapter, base?: Installed) {
  for (const [name, expected] of Object.entries(base?.contract?.factories ?? {})) {
    const factory = Object.hasOwn(adapter, name) && Reflect.get(adapter, name);
    const value = typeof factory === "function" ? factory.call(adapter) : undefined;
    if (!value || expected.some(method => typeof value[method] !== "function"))
      throw new Error("模块返回的接口不完整 " + base?.slot + "." + name);
  }
}

function assertDataVersion(slot: string, next: NonNullable<Entry["schema"]>, base?: Installed) {
  for (const schema of [base?.dataVersion, currentModules()?.bindings.get(slot)?.entry.schema]) {
    if (schema && (!readsVersion(next, schema.writeVersion) || !readsVersion(schema, next.writeVersion))) {
      throw Object.assign(new Error("模块 " + slot + " 的数据版本不支持在线切换或回退，请选择与本站数据兼容的版本"), { status: 409 });
    }
  }
}

function assertContract(binding: Binding, base?: Installed) {
  const { entry, adapter } = binding;
  if (!base?.contract) return;
  const { methods, memberBase, routes } = base.contract;
  for (const path of methods) {
    let value: unknown = adapter;
    for (const key of path.split(".")) {
      value = value && typeof value === "object" && Object.hasOwn(value, key) ? Reflect.get(value, key) : undefined;
    }
    if (typeof value !== "function") throw new Error("缺少模块接口 " + entry.slot + "." + path);
  }
  if (memberBase && entry.memberBase !== memberBase || routes.some(path => !adapter.default.hostAccess?.user?.includes(path)))
    throw new Error("模块成员入口不符合部署契约 " + entry.slot);
}

async function deploymentPolicy(root: string, site: string, webRoot?: string) {
  // 发行基线由部署提供。手动安装无法变更基线、必要能力和锁定状态。
  const inventory = await readInventory(root);
  const defaults = new Map<string, Approval>();
  const locked = new Set<string>();
  const raw = process.env.TOONFLOW_MODULES_APPROVALS;
  const deployed = raw === undefined ? [] : z.array(approvalSchema).parse(JSON.parse(raw));
  if (deployed.length && !process.env.TOONFLOW_MODULES_SCOPE) throw new Error("部署配置缺少站点标识");
  const grants = [...deployed];
  const standard = new Map<string, Adapter | undefined>(Object.entries(catalog));
  const nodes = await discoverNodes(webRoot, inventory, grants);
  for (const [slot, adapter] of nodes.builtins) standard.set(slot, adapter);
  const baselines = new Map(inventory.map(item => [item.slot, item]));
  for (const { required, contract, dataVersion, allowPageOverride, setupPrompt, ...item } of inventory) {
    if (standard.has(item.slot) || defaults.has(item.slot)) throw new Error("默认模块与已有入口冲突：" + item.slot);
    defaults.set(item.slot, { ...item, scope: site });
    if (required) locked.add(item.slot);
  }
  const approved = new Map<string, Approval>();
  const standalone = new Set<string>();
  const reserved = new Set([...standard.keys(), ...reservedSlots].map(slot => slot.toLowerCase()));
  function validate(grant: Approval) {
    const bundled = defaults.get(grant.slot) === grant;
    const { slot, packageId, version, server, web, roles, paths, posts } = grant;
    const custom = !standard.has(slot);
    if (custom) {
      if (!/^[a-z][a-zA-Z0-9]{0,63}$/.test(slot) || reserved.has(slot.toLowerCase()) ||
          [...standalone].some(name => name !== slot && name.toLowerCase() === slot.toLowerCase()) ||
          paths.some(path => !extensionPath(slot, path)) || roles.includes("guest") || grant.trust !== "host" && !defaults.has(slot)) {
        throw new Error("独立模块必须使用唯一槽位、登录角色和本模块的扩展路径");
      }
    }
    if ((!bundled && grant.scope !== site) || packageId.startsWith("standard.")) {
      throw new Error("模块的站点、槽位或包名无效");
    }
    const key = JSON.stringify([slot, packageId, version]);
    const existing = defaults.get(slot);
    if (!bundled && existing?.packageId === packageId && existing.version === version) throw new Error("同一包的版本号不能重复注册");
    if (approved.has(key) || new Set(roles).size !== roles.length || (!web && !server)) throw new Error("重复或无效的模块声明");
    if (grant.events.length && (grant.trust !== "host" || !server || roles.includes("guest") ||
      new Set(grant.events.map(event => event.name)).size !== grant.events.length ||
      grant.events.some(event => event.mode === "guard" && observedOnly.has(event.name)))) {
      throw new Error("事件声明无效，已完成的操作只能观察");
    }
    const ui = grant.memberUi;
    if (ui && (!web || grant.trust !== "host" || !roles.includes("user") || roles.includes("guest") || nodeSlots.has(slot) ||
        new Set(ui.points).size !== ui.points.length || new Set(ui.actions).size !== ui.actions.length)) {
      throw new Error("成员端扩展需要有效的入口声明和成员页面包");
    }
    const operations = paths.length + posts.length + grant.events.length;
    if (grant.api === "module") {
      if (!custom || !server || operations || grant.trust !== "host") throw new Error("服务适配器需要提供完整模块声明");
    } else if (grant.provides?.length || (server ? !operations || !roles.some(role => role !== "guest") : operations > 0)) throw new Error("服务扩展需要明确授权路径和登录角色");
    if (new Set(paths).size !== paths.length || new Set(posts.map(post => post.path)).size !== posts.length || posts.some(post => !extensionPath(slot, post.path))) {
      throw new Error("扩展操作重复或 POST 不属于独立扩展路径");
    }
    if (grant.trust === "isolated" && (nodeSlots.has(slot) || roles.includes("guest") || paths.some(path => !extensionPath(slot, path))
        || web && !defaults.get(slot)?.web)) {
      throw new Error("声明式扩展只支持独立接口和登录后的业务面板");
    }
    if (paths.some(path => !path.startsWith("/api/multitenant/" + slot.toLowerCase() + "/") || path.split("/").some(p => p === "." || p === ".."))) {
      throw new Error("扩展路径必须属于当前模块");
    }
    if (web && !custom && !pages.has(slot) && !nodeSlots.has(slot) && slot !== "creation") throw new Error("此槽位不支持页面扩展");
    if (roles.includes("guest") && (!web || slot !== "memberShell")) throw new Error("仅登录壳可在登录前加载");
    if (web && slot === "memberShell" && (!roles.includes("guest") || !roles.includes("user") || roles.includes("admin"))) {
      throw new Error("成员壳必须同时覆盖访客登录和成员页面");
    }
    if (web && slot === "adminShell" && (roles.length !== 1 || roles[0] !== "admin")) throw new Error("管理壳仅支持管理员授权");
    if (web && slot === "creation" && (roles.length !== 1 || roles[0] !== "user")) throw new Error("创作壳仅支持成员授权");
    if (nodeSlots.has(slot) && (server || roles.length !== 1 || roles[0] !== "user")) throw new Error("节点包仅支持创作端授权");
    return () => {
      if (custom) standalone.add(slot);
      if (!bundled) approved.set(key, grant);
    };
  }
  for (const grant of [...defaults.values(), ...deployed]) validate(grant)();
  const manual = new Set<Approval>();
  function register(grant: Approval) {
    if (standard.has(grant.slot) || nodeSlots.has(grant.slot)) throw new Error("不能通过功能模块替换基础服务或画布节点");
    if (!compatible(baselines.get(grant.slot), grant)) throw new Error("版本缺少必要能力");
    const add = validate(grant);
    return () => {
      add();
      grants.push(grant);
      manual.add(grant);
    };
  }
  return {
    grants, defaults, baselines, locked, standalone, standard, manual, register, nodeLabels: nodes.labels,
    scope: sha256(site), policy: sha256(JSON.stringify([inventory, deployed])),
    reload(installed: Approval[]) {
      for (const slot of new Set(Array.from(manual, grant => grant.slot))) this.unregister(slot);
      for (const grant of installed) {
        // 后续部署已包含同一版本时优先使用发行目录，不重复注册。
        const same = [defaults.get(grant.slot), ...deployed].some(item => item?.slot === grant.slot &&
          item.packageId === grant.packageId && item.version === grant.version);
        if (!same) register(grant)();
      }
    },
    unregister(slot: string) {
      for (const grant of manual) {
        if (grant.slot !== slot) continue;
        manual.delete(grant);
        approved.delete(JSON.stringify([slot, grant.packageId, grant.version]));
        grants.splice(grants.indexOf(grant), 1);
      }
      if (!defaults.has(slot) && !deployed.some(grant => grant.slot === slot)) standalone.delete(slot);
    },
    review(slot: string, choice: Selection) {
      const item = approved.get(JSON.stringify([slot, choice.packageId, choice.version]));
      if (!item || item.digest !== choice.digest) throw new Error("本站未登记此模块版本或摘要 " + slot);
      if (!compatible(baselines.get(slot), item)) throw new Error("版本缺少必要能力 " + slot);
      return item;
    },
  };
}

const extensionMethod = z.custom<() => unknown>(value => typeof value === "function");
const extension = z.strictObject({
  apiVersion: z.literal(1), slot: z.string(),
  handle: z.custom<(request: ExtensionRequest) => unknown>(value => typeof value === "function").optional(),
  onEvent: z.custom<EventHandler>(value => typeof value === "function").optional(),
  prepare: extensionMethod.optional(), probe: extensionMethod.optional(),
  beforeUnload: extensionMethod.optional(), dispose: extensionMethod.optional(),
});

// 仅用于可信来源的自包含 CJS，超管启用后以服务进程权限运行。直接执行已核验的字节，不再按文件名二次加载。
// 精简参数防止误用，不是 JS 沙箱。不同企业必须使用独立进程、数据目录和站点来源。
async function trustedServer(grant: Approval, bytes: Buffer) {
  if (grant.trust !== "host") throw new Error("该模块不支持执行宿主代码");
  const { slot, scope, packageId, version } = grant;
  const target = { exports: {} as unknown };
  const execute = new Function("module", "exports", '"use strict";\n' + bytes.toString("utf8"));
  execute(target, target.exports);
  if (typeof target.exports !== "function") throw new Error("服务端入口必须导出工厂");
  const api = extension.parse(await target.exports(Object.freeze({ hostApi: 1, slot, scope, packageId, version })));
  if ((grant.paths.length || grant.posts.length) && !api.handle) throw new Error("缺少扩展路由入口");
  if (api.slot !== slot) throw new Error("服务扩展槽位不匹配");
  return api;
}

async function extendServer(base: Adapter, grant: Approval, bytes: Buffer): Promise<Adapter> {
  const api: Pick<z.infer<typeof extension>, "handle" | "prepare" | "probe" | "beforeUnload" | "dispose" | "onEvent"> =
    grant.trust === "isolated" ? readOperations(bytes, grant) : await trustedServer(grant, bytes);
  const original = base.default;
  const prefix = "/api/multitenant/" + grant.slot.toLowerCase();
  const access = { ...original.access };
  // 仅给独立扩展端点增加成员规则。既有接口的授权、同源检查和审计仍由入口中间件执行。
  if (grant.roles.includes("user")) {
    const key = grant.roles.includes("admin") ? "shared" : "user";
    const reads = grant.paths.filter(path => extensionPath(grant.slot, path)).map(path => "GET " + path.slice(prefix.length));
    const writes = grant.posts.map(post => "POST " + post.path.slice(prefix.length));
    access[key] = [...access[key], ...reads, ...writes];
  }
  const service: HostModule = {
    ...original, access,
    events: [...original.events ?? [], ...eventHooks(grant.events, api.onEvent)],
    async prepare() { await original.prepare(); await api.prepare?.(); },
    async probe() { await original.probe?.(); await api.probe?.(); },
    async beforeUnload() { await original.beforeUnload?.(); await api.beforeUnload?.(); },
    async dispose() { try { await api.dispose?.(); } finally { await original.dispose?.(); } },
    async handle(req, res) {
      const user = requestIdentity(req);
      const path = req.path.toLowerCase().replace(/\/+$/, "");
      const post = req.method === "POST" ? grant.posts.find(item => item.path === path) : undefined;
      const independent = path.startsWith(prefix + "/extensions/");
      if (user && grant.roles.includes(user.role) && (post || req.method === "GET" && grant.paths.includes(path))) {
        if (post && (!req.is("application/json") || Object.keys(req.query).length)) throw Object.assign(new Error("扩展仅接受 JSON 请求体"), { status: 400 });
        const actor = { path, userId: user.id, role: user.role };
        const result = await api.handle!(post
          ? Object.freeze({ ...actor, method: "POST", body: readFields(req.body, post) })
          : Object.freeze({ ...actor, method: "GET" }));
        if (result !== undefined) {
          res.json(success(result));
          return true;
        }
      }
      if (independent) throw Object.assign(new Error("未获准的扩展操作"), { status: 403 });
      return original.handle?.(req, res) ?? false;
    },
  };
  return { ...base, default: service };
}

async function verified(directory: string, file: string, expected: string) {
  const bytes = await readFile(await moduleFile(directory, file));
  if (sha256(bytes) !== expected) throw new Error(`模块文件摘要不匹配 ${file}`);
  return bytes;
}

// 每次用已核验字节实例化适配器。版本间不共享模块变量和路由对象。
async function instantiate(bytes: Buffer, slot: string): Promise<Adapter> {
  const sdk = await moduleImports();
  const target = { exports: {} as unknown };
  const execute = new Function("module", "exports", "require", '"use strict";\n' + bytes.toString("utf8"));
  execute(target, target.exports, (name: string) => {
    if (Object.hasOwn(sdk, name)) return sdk[name];
    if (name.startsWith("node:")) return load(name);
    throw new Error("模块使用了未声明的接口 " + name);
  });
  const adapter = target.exports as Adapter;
  if (adapter?.default?.name !== slot || typeof adapter.default.prepare !== "function"
      || adapter.router !== undefined && typeof adapter.router !== "function") throw new Error("服务模块入口不匹配 " + slot);
  return adapter;
}

async function install(root: string, slot: string, builtin: Adapter | undefined, grant: Approval | undefined, key: string, bundled: boolean, source?: string, baseline?: Installed): Promise<Binding> {
  // 仅宿主协议使用内建适配器。动态模块选中哪个版本就只加载该版本。
  const base: Adapter = builtin ?? load(await moduleFile(root, slot + ".server.umd.cjs"))({ imports: {
    ...imports, "@/utils/media/tasks": await import("@/utils/media/tasks"), "@/agent/runtime/sessions": await import("@/agent/runtime/sessions"),
  } });
  if (base?.default?.name !== slot || typeof base.default.prepare !== "function") throw new Error("无效的服务模块 " + slot);
  const entry: Entry = { slot, packageId: "standard." + slot, version: "1.0.0" };
  let adapter = base;
  let bytes: Buffer | undefined;
  if (grant) {
    const { packageId, version, digest } = grant;
    const directory = source ?? resolve(root, "bundled", digest);
    const manifest = parseModuleManifest((await verified(directory, "manifest.json", digest)).toString("utf8"), grant);
    assertDataVersion(slot, manifest.schema, baseline);
    if (nodeSlots.has(slot) && (!manifest.web || manifest.server)) throw new Error("画布节点应提供含配套工具的节点包");
    entry.schema = manifest.schema;
    entry.roles = grant.roles;
    entry.displayName = manifest.displayName ?? slot;
    entry.description = manifest.description;
    entry.provides = manifest.provides;
    entry.packageId = packageId;
    if (grant.memberUi) entry.memberUi = grant.memberUi;
    entry.version = version;
    if (bundled) entry.bundled = true;
    else entry.approval = { scope: sha256(grant.scope), digest, mode: manifest.mode, web: manifest.mode ? undefined : grant.web, roles: grant.roles };
    // 公开清单只携带已验证的面板数据。页面脚本及节点产物绝不从声明文件生成。
    if (manifest.mode === "isolated" && manifest.web) {
      entry.panel = readPanel(await verified(directory, "web.json", manifest.web), grant);
    } else if (manifest.web) {
      bytes = await verified(directory, tenantWebFile(slot), manifest.web);
      if (nodeSlots.has(slot) && (bytes.length > 20 * 1024 * 1024 || !bytes.toString("utf8", 0, 24).startsWith("/*! toonflowNode:"))) {
        throw new Error("画布节点文件大小或元数据无效");
      }
    }
    if (manifest.server) {
      const name = manifest.mode === "isolated" ? "server.json" : "server.umd.cjs";
      const code = await verified(directory, name, manifest.server);
      adapter = grant.api === "module" ? await instantiate(code, slot) : await extendServer(base, grant, code);
    }
  }
  if (!grant && adapter.default.memberUi) entry.memberUi = adapter.default.memberUi;
  if (adapter.default.memberFeatures?.length) entry.features = adapter.default.memberFeatures;
  if (adapter.default.memberBase) {
    if (!/^\/api\/multiTenant\/[a-zA-Z0-9]+(?:\/[a-zA-Z0-9]+)*$/.test(adapter.default.memberBase)) throw new Error("模块成员接口前缀无效");
    entry.memberBase = adapter.default.memberBase;
  }
  if (!bytes && pages.has(slot)) bytes = await readFile(await moduleFile(root, tenantWebFile(slot)));
  if (!bytes) return { key, adapter, entry };
  // 浏览器只接收拆分后的页面入口，不能将安装包当作网页文件直接分发。
  if (bytes.toString("utf8", 0, bundlePrefix.length) === bundlePrefix) throw new Error("不能直接加载未拆分的安装包 " + slot);
  const digest = sha256(bytes);
  const asset = { digest, bytes };
  if (!nodeSlots.has(slot)) {
    entry.web = `/api/multiTenant/modules/web?slot=${slot}&digest=${digest}`;
    entry.integrity = "sha256-" + Buffer.from(digest, "hex").toString("base64");
  }
  return { key, adapter, entry, asset };
}

export function publicManifest() {
  const snapshot = currentModules();
  if (!snapshot) throw Object.assign(new Error("多租户尚未开启"), { status: 404 });
  const { revision, scope, policy } = snapshot;
  return { revision, scope, policy, modules: Array.from(snapshot.bindings.values(), item => item.entry) };
}

export function webAsset(slot: string, digest: string) {
  const binding = currentModules()?.bindings.get(slot);
  if (!binding?.entry.web || binding.asset?.digest !== digest) throw Object.assign(new Error("模块版本不存在"), { status: 404 });
  return binding.asset.bytes;
}

const coreSlots = new Set(["adminShell", "memberShell", "identity", "dbDriver", "fileDriver"]);
type Command = { input: ModuleSelection | ModuleUpload; actor: string; response: Response };
let sharedPlanPending = false;
export function modulePlanPending() { return sharedPlanPending; }
let syncPlan: ((revision?: string) => Promise<boolean>) | undefined;
export async function ensureModulePlan(revision?: string) {
  const message = "本站模块配置已更新，当前实例尚未就绪，请稍后重试";
  try {
    if (await syncPlan?.(revision)) return;
  } catch (cause) { throw Object.assign(new Error(message, { cause }), { status: 503 }); }
  throw Object.assign(new Error(message), { status: 503 });
}
let control: ((command?: Command) => Promise<unknown>) | undefined;
export async function controlModules(command?: Command) {
  if (!control) throw Object.assign(new Error("模块管理暂不可用"), { status: 503 });
  return control(command);
}

export async function startModules(webRoot?: string, directory?: string) {
  const root = await distributionRoot(webRoot);
  const configured = scopeSchema.optional().parse(process.env.TOONFLOW_MODULES_SCOPE);
  const site = configured ?? "local";
  const planSite = configured ? sha256(configured) : "default";
  const store = directory ? await openPlan(directory, planSite) : undefined;
  const deployment = await deploymentPolicy(root, site, webRoot);
  const { scope, policy, review, standalone, defaults, locked, standard } = deployment;
  const hasDefault = (slot: string) => standard.has(slot) || defaults.has(slot);
  // 手装版本随后被原样预装时，界面只显示一次。保留本站限定的摘要，避免保存其他槽位时把它改成跟随未来的默认版本。
  function defaultChoice(slot: string, configured: ModuleSelections[string] | undefined) {
    const local = defaults.get(slot);
    return local && !includesVersion(configured, "standard") && includesVersion(configured, local.digest) ? local.digest : "standard";
  }
  // 安装记录来自站点数据库，文件来自同一站点的存储。不能通过枚举对象或本机缓存自行发现新版本。
  const storage = cloudStorageRoot();
  const localRoot = directory ? resolve(await realpath(directory), "multiTenant", "modulePackages", planSite) : undefined;
  const uploadRoot = storage && localRoot ? resolve(storage, "modulePackages", planSite) : localRoot;
  const uploaded = new Set<string>();
  function distribution(grant: Approval) {
    if (deployment.manual.has(grant)) return;
    const shipped = resolve(root, grant.packageId, grant.version);
    if (existsSync(resolve(shipped, "manifest.json"))) return shipped;
  }
  function packageSource(grant: Approval) {
    const shipped = distribution(grant);
    if (shipped) return shipped;
    if (uploadRoot && uploaded.has(grant.digest)) return resolve(uploadRoot, grant.digest);
  }
  const slots = new Map(standard);
  function addSlot(slot: string) {
    if (!slots.has(slot)) slots.set(slot, { default: { name: slot, access: { user: [], public: [], shared: [], unaudited: [] }, prepare: async () => {} } });
  }
  async function reloadPackages(installed: Approval[], selections: ModuleSelections) {
    deployment.reload(installed);
    slots.clear();
    for (const [slot, adapter] of standard) slots.set(slot, adapter);
    for (const slot of standalone) addSlot(slot);
    if (!localRoot || !uploadRoot) return;
    const available = new Set<string>();
    for (const grant of deployment.grants) {
      if (distribution(grant) || !includesVersion(selections[grant.slot], grant.digest)) continue;
      const { digest } = grant;
      const local = resolve(localRoot, digest);
      const hasLocal = existsSync(resolve(local, "manifest.json"));
      if (!storage) {
        if (hasLocal) available.add(digest);
        continue;
      }
      const target = resolve(uploadRoot, digest);
      const found = await stat(resolve(target, "manifest.json")).catch((cause: NodeJS.ErrnoException) => {
        if (cause.code !== "ENOENT") throw cause;
      });
      if (!found && hasLocal) {
        // 旧版手装文件只在本机。首次接入共享存储时，仅补齐已登记且逐项核验通过的包。
        const isolated = grant.trust === "isolated";
        await storeModule(target, grant, {
          manifest: (await verified(local, "manifest.json", digest)).toString("utf8"),
          web: grant.web && (await verified(local, isolated ? "web.json" : tenantWebFile(grant.slot), grant.web)).toString("utf8"),
          server: grant.server && (await verified(local, isolated ? "server.json" : "server.umd.cjs", grant.server)).toString("utf8"),
        });
      }
      if (found?.isFile() || hasLocal) available.add(digest);
    }
    uploaded.clear();
    for (const digest of available) uploaded.add(digest);
  }
  const file = resolve(process.env.TOONFLOW_MODULES_FILE || resolve(root, "modules.json"));
  let last: string | undefined;
  let appliedRevision: string | undefined;
  let required = !!process.env.TOONFLOW_MODULES_FILE;
  const readSource = () => readFile(file, "utf8").catch((cause: NodeJS.ErrnoException) => {
    if (required || cause.code !== "ENOENT") throw cause;
    return '{"slots":{}}';
  });
  function version(raw: string, revision: string) { return sha256(JSON.stringify([scope, policy, raw, revision])); }
  async function readPlan(refreshPackages = false) {
    const previous = appliedRevision;
    const saved = await store?.read() ?? { revision: "", selections: {} as ModuleSelections };
    // 只暂停已确认落后于共享版本的实例。读库异常、本机配置语法错误和未提交的操作不改变就绪状态。
    if (previous !== undefined && previous === appliedRevision && saved.revision !== previous) sharedPlanPending = true;
    if (refreshPackages && previous !== saved.revision) {
      await reloadPackages(store ? await store.packages(saved.selections) : [], saved.selections);
      if (store && (await store.read()).revision !== saved.revision) planConflict();
    }
    const raw = await readSource();
    const plan = planSchema.parse(JSON.parse(raw));
    // 发行包可以移除默认槽位，但不能丢掉管理员明确选中的版本。保留停用和卸载记录。
    let missing = Object.keys(saved.selections).find(slot => {
      const item = saved.selections[slot];
      return !slots.has(slot) && (typeof item === "object" ? item.choice : item) !== "off";
    });
    const options = new Map<string, { value: string; label: string }[]>();
    for (const slot of slots.keys()) {
      if (coreSlots.has(slot) || Object.hasOwn(plan.slots, slot)) continue;
      const available = deployment.grants.filter(grant => grant.slot === slot && compatible(deployment.baselines.get(slot), grant));
      const variants: { value: string; label: string; memberUi?: Approval["memberUi"] }[] =
        available.map(grant => ({ value: grant.digest, label: grant.packageId + " " + grant.version, memberUi: grant.memberUi }));
      const local = defaults.get(slot);
      if (hasDefault(slot)) variants.unshift({ value: "standard", label: local ? local.packageId + " " + local.version : "内置版本" });
      if (!locked.has(slot)) variants.push({ value: "off", label: "停用" });
      options.set(slot, variants);
      const configured = saved.selections[slot];
      const value = typeof configured === "object" ? configured.choice : configured;
      if (!value) continue;
      if (value === "off") plan.slots[slot] = false;
      else if ((value === "standard" && hasDefault(slot)) || value === local?.digest) plan.slots[slot] = true;
      else {
        const selected = available.find(grant => grant.digest === value);
        if (!selected) { missing ??= slot; continue; }
        plan.slots[slot] = selection.parse({ packageId: selected.packageId, version: selected.version, digest: selected.digest });
      }
    }
    const unavailable = missing && "配置引用的模块版本不存在或不兼容 " + missing;
    return { raw, saved, plan, options, unavailable, version: version(raw, saved.revision) };
  }
  type Plan = Awaited<ReturnType<typeof readPlan>>;
  function canManage(state: Plan, slot: string) {
    return state.options.has(slot) && !locked.has(slot) && !standard.has(slot) && !nodeSlots.has(slot);
  }
  function restoreChoice(state: Plan, slot: string) {
    if (!canManage(state, slot)) return;
    if (defaults.has(slot)) return "standard";
    return deployment.grants.find(grant => grant.slot === slot && compatible(deployment.baselines.get(slot), grant)
      && distribution(grant))?.digest;
  }
  function describe(state: Plan, snapshot = currentModules()) {
    if (!snapshot) throw Object.assign(new Error("模块尚未就绪"), { status: 503 });
    const pending = !!state.unavailable || state.version !== last;
    const items = Array.from(slots.keys(), slot => {
      const value = state.plan.slots[slot] ?? hasDefault(slot);
      const binding = snapshot.bindings.get(slot);
      const options = state.options.get(slot) ?? [];
      const local = defaults.get(slot);
      const versions = deployment.grants.filter(grant => grant.slot === slot && options.some(option => option.value === grant.digest));
      const node = deployment.nodeLabels.get(slot);
      const info = local ?? versions[0] ?? deployment.grants.find(grant => grant.slot === slot);
      const standardName = node?.displayName ?? serviceLabels.get(slot);
      const selection = state.saved.selections[slot];
      const releases = (local ? [local, ...versions] : versions).map(grant => {
        const bundled = grant === local;
        const source = bundled ? undefined : packageSource(grant);
        return {
          packageId: grant.packageId, version: grant.version, digest: grant.digest, web: grant.web, server: grant.server,
          trust: grant.trust, roles: grant.roles, bundled,
          uploaded: !!uploadRoot && source === resolve(uploadRoot, grant.digest),
          installed: includesVersion(selection, bundled ? defaultChoice(slot, selection) : grant.digest) && (bundled || !!source),
        };
      });
      const versionsHere = new Set(releases.filter(item => item.installed).map(item => item.bundled ? "standard" : item.digest));
      if (standard.has(slot)) versionsHere.add("standard");
      const installed = !!binding || versionsHere.size > 0;
      return {
        displayName: binding?.entry.displayName ?? standardName ?? info?.displayName ?? slot,
        description: binding?.entry.description ?? info?.description ?? "",
        kind: nodeSlots.has(slot) ? "node" : standard.has(slot) ? "system" : "module",
        releases, installed, canUninstall: installed && canManage(state, slot),
        canRestore: !installed && !!restoreChoice(state, slot),
        slot, active: !!binding, packageId: binding?.entry.packageId ?? "",
        version: (binding?.entry.approval ? undefined : node?.version) ?? binding?.entry.version ?? "",
        choice: typeof value === "boolean" ? value ? "standard" : "off" : value.digest,
        options: options.filter(option => option.value === "off" || versionsHere.has(option.value)),
        disableNotice: binding?.adapter.default.disableNotice ?? (typeof value === "object" ? review(slot, value).disableNotice : info?.disableNotice),
        required: locked.has(slot), schema: binding?.entry.schema, provides: binding?.entry.provides,
        memberUi: binding?.entry.memberUi,
        mounts: (binding?.adapter.default.events ?? []).map(({ event, order }) => ({ event, order })),
      };
    });
    return {
      revision: state.version, activeRevision: snapshot.revision, writable: !!store && !pending && !databaseWriteBlock(),
      pending, reason: state.unavailable ?? (pending ? "正在等待当前实例加载最新配置。若持续未生效，请检查已安装版本和未完成任务。" : undefined),
      items, events: eventBus(snapshot).describe(),
    };
  }
  async function apply(state: Plan, command?: Command) {
    if (state.unavailable) throw new Error(state.unavailable);
    const { raw, plan, saved } = state;
    const grants = new Map<string, Approval>();
    for (const [slot, choice] of Object.entries(plan.slots)) {
      if (!slots.has(slot) || (!hasDefault(slot) && choice === true)) throw new Error("未知模块或未指定已安装版本 " + slot);
      if (choice === false && locked.has(slot)) throw new Error("必要的模块不能停用 " + slot);
      if (typeof choice !== "boolean") grants.set(slot, review(slot, choice));
    }
    if (databaseWriteBlock()) throw new Error("数据库切换期间不更换模块");
    const active = currentModules();
    const bindings = new Map<string, Binding>();
    const staged: HostModule[] = [];
    try {
      const selectedPackage = (slot: string) => grants.get(slot) ?? defaults.get(slot);
      const rank = (slot: string) => selectedPackage(slot)?.priority ?? 0;
      for (const [slot, base] of [...slots].sort(([a], [b]) => rank(a) - rank(b))) {
        const selected = plan.slots[slot] ?? hasDefault(slot);
        if (!selected) continue;
        const grant = selectedPackage(slot);
        const key = JSON.stringify(grant ?? true);
        const current = active?.bindings.get(slot);
        if (current?.key === key) { bindings.set(slot, current); continue; }
        const baseline = deployment.baselines.get(slot);
        // 仅部署清单明确开放的管理页面可单独换皮。访问策略仍来自已核验的默认服务。
        const pageOnly = baseline?.allowPageOverride && grant?.web && !grant.server;
        if (pageOnly && (grant.roles.length !== 1 || grant.roles[0] !== "admin" || grant.trust !== "host"))
          throw new Error("后台页面替换仅允许可信的管理员入口");
        const service = pageOnly ? (await install(root, slot, base, defaults.get(slot), key, true)).adapter : base;
        const bundled = !!grant && defaults.get(slot) === grant;
        const source = grant && !bundled ? packageSource(grant) : undefined;
        if (grant && !bundled && !source) throw new Error("模块版本尚未安装 " + slot);
        const item = await install(root, slot, service, grant, key, bundled, source, baseline);
        const module = item.adapter.default;
        staged.push(module);
        assertContract(item, baseline);
        bindings.set(slot, item);
      }
      const registrations = Array.from(bindings.values(), binding => binding.adapter.default);
      const access = moduleAccess(registrations);
      const revision = sha256(JSON.stringify([scope, policy, Array.from(bindings.values(), item => [item.entry, item.key])]));
      const candidate = { bindings, capabilities: indexCapabilities(bindings), registrations, access, revision, scope, policy,
        plan: { site: planSite, revision: saved.revision } };
      const prepare = () => stageModules(candidate, async () => {
        for (const module of staged) await module.prepare();
        for (const module of staged) {
          probeContract(bindings.get(module.name)!.adapter, deployment.baselines.get(module.name));
          await module.probe?.();
        }
      });
      if (databaseWriteBlock()) throw new Error("数据库正在切换");
      if (command) {
        await publish(candidate, {
          response: command.response,
          async commit() {
            // 先等在途请求与旧模块的卸载检查通过，避免已确定不能切换时仍修改原库表结构。
            if (!store || databaseWriteBlock() || await readSource() !== raw || (await store.read()).revision !== saved.revision) planConflict();
            await prepare();
            if (databaseWriteBlock() || await readSource() !== raw) planConflict();
            saved.revision = await store.save(saved.revision, saved.selections, command.actor);
            candidate.plan.revision = saved.revision;
            state.version = version(raw, saved.revision);
          },
        });
        // 请求入口只调用了旧快照的审计钩子。首次接入的钩子在发布成功后补挂，版本替换不重复记录。
        const { response } = command;
        const { req } = response;
        const user = requestIdentity(req);
        const path = req.baseUrl.toLowerCase();
        if (user && candidate.access.audited({ method: req.method, path }, user.role)) {
          for (const module of staged) {
            if (!module.audit || active?.bindings.get(module.name)?.adapter.default.audit) continue;
            try { module.audit(req, response, user, path); }
            catch (cause) { console.error("[多租户] 接入操作日志失败", cause); }
          }
        }
      } else {
        await prepare();
        if (databaseWriteBlock()) throw new Error("数据库正在切换");
        await publish(candidate);
      }
      last = state.version;
      appliedRevision = saved.revision;
      if (active && [...nodeSlots].some(slot => active.bindings.get(slot) !== bindings.get(slot))) {
        try { notifyModelCatalogChange(); }
        catch (cause) { console.warn("[多租户] 节点目录刷新通知失败", cause); }
      }
      if (raw !== '{"slots":{}}') required = true;
      console.log("[多租户] 模块版本已生效", revision.slice(0, 12));
      return candidate;
    } catch (cause) {
      for (const item of staged.reverse()) await Promise.resolve().then(() => item.dispose?.()).catch(console.error);
      throw cause;
    }
  };
  // 安装状态与运行选择在同一条带版本号的站点配置中提交。只变更目录时保留当前运行快照。
  async function saveInventory(state: Plan, actor: string, grant?: Approval) {
    if (!store || databaseWriteBlock() || await readSource() !== state.raw) planConflict();
    const id = await store.save(state.saved.revision, state.saved.selections, actor, grant);
    last = version(state.raw, id);
    appliedRevision = id;
    currentModules()!.plan.revision = id;
  }
  async function changeInstallation(state: Plan, command: Command, action: "uninstall" | "restore") {
    const { slot } = command.input;
    if (!uploadRoot || !canManage(state, slot)) {
      throw Object.assign(new Error("基础服务、画布节点、必需模块和部署锁定的模块不能在此装卸"), { status: 403 });
    }
    const item = describe(state).items.find(entry => entry.slot === slot);
    if (action === "restore") {
      const version = restoreChoice(state, slot);
      if (!item?.canRestore || !version) planConflict();
      state.saved.selections[slot] = { choice: "off", installed: [version] };
      await saveInventory(state, command.actor);
      return describe(await readPlan());
    }
    if (!item?.canUninstall) planConflict();
    const uploads = deployment.grants.filter(grant => grant.slot === slot &&
      (deployment.manual.has(grant) || packageSource(grant) === resolve(uploadRoot, grant.digest)));
    state.saved.selections[slot] = { choice: "off", installed: [] };
    state.plan.slots[slot] = false;
    // 运行中的模块先通过请求、事件及 beforeUnload 检查，再原子提交，失败时保持原安装。
    const next = item.active ? await apply(state, command) : undefined;
    if (!item.active) await saveInventory(state, command.actor);
    deployment.unregister(slot);
    if (!standalone.has(slot)) slots.delete(slot);
    // 确认退役后才清理本站文件。清理失败不能把已卸载的版本重新挂回去。
    let cleanupWarning: string | undefined;
    for (const grant of uploads) {
      uploaded.delete(grant.digest);
      if (storage) continue;
      try { await removeModuleFiles(uploadRoot, grant); }
      catch (cause) {
        console.warn("[多租户] 卸载后未能清理本地安装文件", slot, grant.digest, cause);
        cleanupWarning = "模块已卸载，部分本地安装文件未能清理，请查看服务日志。";
      }
    }
    return { ...describe(await readPlan(), next), cleanupWarning };
  }
  // 仅在模块成功发布后交付。先前停用的模块在本次启用时接收，避免下次重启覆盖后台已修改的设置。
  let pendingSlots = directory ? Object.keys((await readStartupFile(directory))?.setupValues ?? {}) : [];
  async function finishSetup(bindings: Map<string, Binding>) {
    if (!directory || !pendingSlots.some(slot => bindings.get(slot)?.adapter.default.setup)) return;
    const updated = await updateStartupFile(directory, async saved => {
      if (!saved || saved.mode !== "multiTenant") throw new Error("启动配置已变化，请重新启动");
      const pending = { ...saved.setupValues };
      for (const [slot, values] of Object.entries(pending)) {
        const module = bindings.get(slot)?.adapter.default;
        if (!module?.setup) continue;
        await module.setup(values);
        delete pending[slot];
      }
      return { ...saved, setupValues: Object.keys(pending).length ? pending : undefined };
    });
    pendingSlots = Object.keys(updated.setupValues ?? {});
  }
  let switching = false;
  async function refresh() {
    if (switching) return;
    switching = true;
    try {
      const state = await readPlan(true);
      if (last !== state.version) {
        const next = await apply(state);
        await finishSetup(next.bindings);
      }
      sharedPlanPending = false;
    } finally { switching = false; }
  }
  await trackBackground(refresh());
  async function manage(command?: Command) {
    if (!command) return describe(await readPlan());
    if (switching || !store) planConflict();
    switching = true;
    try {
      const state = await readPlan();
      const { slot, revision } = command.input;
      if (state.version !== revision || state.version !== last) planConflict();
      if ("action" in command.input) return await changeInstallation(state, command, command.input.action);
      const { choice } = command.input;
      const configured = state.saved.selections[slot];
      const selected = deployment.grants.find(grant => grant.slot === slot && grant.digest === choice);
      if ("bundle" in command.input) {
        if (!uploadRoot || coreSlots.has(slot) || standard.has(slot) || nodeSlots.has(slot) ||
            (slots.has(slot) && !state.options.has(slot)) || (!slots.has(slot) && Object.hasOwn(state.plan.slots, slot))) {
          throw Object.assign(new Error("该入口由宿主或部署清单锁定"), { status: 403 });
        }
        const { grant, files, schema } = await uploadedPackage(command.input, site);
        assertDataVersion(slot, schema, deployment.baselines.get(slot));
        const bundled = defaults.get(slot)?.digest === choice;
        const value = bundled ? defaultChoice(slot, configured) : choice;
        const present = bundled || selected && packageSource(selected);
        if (present && includesVersion(configured, value)) throw Object.assign(new Error("该版本已安装"), { status: 409 });
        let register: (() => void) | undefined;
        try {
          if (!selected && !bundled) register = deployment.register(grant);
          else if (selected && !compatible(deployment.baselines.get(slot), selected)) throw new Error("版本缺少必要能力");
        } catch (cause) {
          throw Object.assign(new Error(cause instanceof Error ? cause.message : "无效的模块版本"), { status: 400 });
        }
        if (!present) await storeModule(resolve(uploadRoot, choice), selected ?? grant, files);
        if (typeof configured === "object" && !configured.installed.includes(value)) configured.installed.push(value);
        await saveInventory(state, command.actor, present ? undefined : selected ?? grant);
        if (!present) uploaded.add(choice);
        register?.();
        addSlot(slot);
        return describe(await readPlan());
      }
      const stored = choice === "standard" ? defaultChoice(slot, configured) : choice;
      if (choice !== "off" && !includesVersion(configured, stored)) {
        throw Object.assign(new Error("该版本已卸载，请先重新安装"), { status: 400 });
      }
      if (!state.options.get(slot)?.some(item => item.value === choice)) {
        throw Object.assign(new Error("该模块由部署清单锁定，或版本不存在"), { status: 403 });
      }
      if (selected && !packageSource(selected)) throw Object.assign(new Error("请先安装所选版本"), { status: 400 });
      state.plan.slots[slot] = selected ? { digest: selected.digest, version: selected.version, packageId: selected.packageId } : choice === "standard";
      state.saved.selections[slot] = typeof configured === "object" ? { ...configured, choice: stored } : stored;
      const next = await apply(state, command);
      await finishSetup(next.bindings);
      return describe(state, next);
    } finally { switching = false; }
  }

  // 关库时也要等只读清单请求结束。unref 只能允许进程退出，不能停止轮询。
  const pending = new Set<Promise<unknown>>();
  function track<T>(job: Promise<T>) {
    pending.add(job);
    return job.finally(() => pending.delete(job));
  }
  const run = (command?: Command) => track(manage(command));
  control = run;
  let refreshing: Promise<void> | undefined;
  const sync = () => refreshing ??= track(trackBackground(refresh())).finally(() => { refreshing = undefined; });
  async function ensure(revision?: string) {
    // 写入准入已取得修订号。读请求各自查本站主键，不能复用提交前发出的查询。
    const expected = revision ?? await store?.readRevision();
    const behind = () => expected !== undefined && currentModules()?.plan.revision !== expected;
    // 进行中的轮询可能先于本次提交。等它完成再核对，仍落后时只补一次同步。
    if (behind() && refreshing) await refreshing;
    if (behind() && !deploymentPaused()) await sync();
    return !sharedPlanPending && !behind();
  }
  const checkPlan = (revision?: string) => track(ensure(revision));
  syncPlan = checkPlan;
  let stopped = false;
  let error = "";
  // 复用清单轮询与停机排空。候选版本不执行后台任务，网络等待不阻塞下一轮清单刷新。
  const running = new Set<HostModule>();
  async function runBatch(module: HostModule) {
    const revision = await admitWrite(planSite);
    if (stopped || deploymentPaused() || databaseWriteBlock() || storageWriteBlock() || sharedPlanPending
      || revision !== undefined && currentModules()?.plan.revision !== revision) return;
    await runModuleBackground(module);
  }
  function startBatches() {
    if (stopped || deploymentPaused() || databaseWriteBlock() || storageWriteBlock() || sharedPlanPending) return;
    for (const module of currentModules()?.registrations ?? []) {
      if (!module.background || running.has(module)) continue;
      running.add(module);
      void track(trackBackground(runBatch(module))).catch(() => {
        console.warn("[多租户] 模块后台任务暂时未完成，将稍后重试", module.name);
      }).finally(() => running.delete(module));
    }
  }
  async function poll() {
    if (stopped) return;
    try {
      if (deploymentPaused()) return;
      await sync();
      startBatches();
      error = "";
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "模块准备失败";
      if (message !== error) console.warn("[多租户] 保留原模块版本", message);
      error = message;
    } finally {
      if (!stopped) timer = setTimeout(poll, 2500).unref();
    }
  }
  let timer = setTimeout(poll, 2500).unref();
  async function stop() {
    stopped = true;
    clearTimeout(timer);
    if (control === run) control = undefined;
    if (syncPlan === checkPlan) syncPlan = undefined;
    await Promise.allSettled(pending);
  }
  store?.beforeClose(stop);
  return store ? store.close : stop;
}
