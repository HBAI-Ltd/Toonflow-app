import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { existsSync, mkdir, readdir, writeAtomic } from "@toonflow/file";
import { inventorySchema, tenantWebFile } from "../extension";
import { moduleName, type TenantBuild } from "./config";
import { buildTenantModule } from "./index";
import { describePackage } from "./package";

export const base = resolve(import.meta.dirname, "../../multiTenant");
export const repo = resolve(base, "../..");

async function readConfig(name: string) {
  const root = resolve(base, moduleName.parse(name));
  const file = resolve(root, "multiTenantConfig.ts");
  if (!existsSync(file)) return [];
  const value = (await import(pathToFileURL(file).href)).default;
  const configs: TenantBuild[] = Array.isArray(value) ? value : [value];
  if (!configs.length || configs.some(item => !item?.name || resolve(item.root) !== root))
    throw new Error("缺少入口或配置目录错误：" + file);
  return configs;
}

// 目录是工作区，name 是部署槽位。同一工作区可以交付几个互相独立的入口。
export async function discoverModules(name?: string) {
  if (name?.includes(":")) {
    const [folder, slot, ...extra] = name.split(":");
    if (!folder || !slot || extra.length) throw new Error("请指定 工作区:槽位 或 工作区:*");
    const local = await readConfig(folder);
    if (!local.length) throw new Error("未找到工作区：" + folder);
    if (slot === "*") return local;
    const selected = local.filter(item => item.name === moduleName.parse(slot));
    if (selected.length !== 1) throw new Error("未找到唯一的模块入口：" + name);
    return selected;
  }
  if (name) moduleName.parse(name);
  let direct: TenantBuild[] | undefined;
  const result: TenantBuild[] = [];
  const used = new Map<string, string>();
  for (const item of await readdir(base, { withFileTypes: true })) {
    if (!item.isDirectory() || !existsSync(resolve(base, item.name, "multiTenantConfig.ts"))) continue;
    const configs = await readConfig(item.name);
    if (name && name === item.name) direct = configs;
    for (const config of configs) {
      if (name && config.name !== name) continue;
      const key = config.name.toLowerCase();
      if (config.bundle || name) {
        if (used.has(key)) throw new Error("槽位冲突：" + used.get(key) + " 与 " + item.name + ":" + config.name);
        used.set(key, item.name + ":" + config.name);
      }
      result.push(config);
    }
  }
  if (direct) {
    if (result.some(item => !direct.includes(item))) throw new Error("工作区与槽位同名，请明确指定 " + name + ":* 或 " + used.get(name!.toLowerCase()));
    return direct;
  }
  if (name && !result.length) throw new Error("未找到模块：" + name);
  return result;
}

// 只有显式构建部署目录才更新安装清单。服务端永不扫描、执行未列入清单的文件。
export async function buildDistribution(root: string, includeDev = false) {
  const installed = [];
  for (const config of await discoverModules()) {
    if (!config.bundle && !includeDev) continue;
    const { id, info, files, access } = await buildTenantModule(config);
    console.log("[multiTenant]", id.slot, id.version);
    if (!config.bundle) continue;
    const { manifest, approval, choice } = describePackage(id, files, info, { ...access, scope: "local" });
    const { scope, ...grant } = approval!;
    const target = resolve(root, "bundled", choice.digest);
    await mkdir(target, { recursive: true });
    if (files.server) await writeAtomic(resolve(target, "server.umd.cjs"), files.server);
    if (files.web) await writeAtomic(resolve(target, tenantWebFile(id.slot)), files.web);
    await writeAtomic(resolve(target, "manifest.json"), manifest);
    installed.push({ ...grant, required: config.required, allowPageOverride: config.allowPageOverride, contract: config.contract, dataVersion: config.dataVersion, setupPrompt: config.setupPrompt });
  }
  const items = inventorySchema.parse(installed).sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0) || a.slot.localeCompare(b.slot));
  await mkdir(root, { recursive: true });
  await writeAtomic(resolve(root, "installed.json"), JSON.stringify(items, null, 2));
}
