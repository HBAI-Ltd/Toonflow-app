import { resolve } from "node:path";
import { readFile } from "@toonflow/file";
import { bundlePrefix } from "@toonflow/multi-tenant-scaffold/installer";
import { tenantWebFile } from "@toonflow/multi-tenant-scaffold/extension";
import { publishTenantModule } from "@toonflow/multi-tenant-scaffold/build/package";
import { z } from "zod";

// 兼容已有的原始 UMD 和隔离声明文件。工作区模块统一走 package:multiTenant，保留配置中的能力和审批信息。
const [slot, packageId, version, input, mode] = z.tuple([
  z.string().regex(/^[a-z][a-zA-Z0-9]{0,63}$/),
  z.string().regex(/^[a-z][a-zA-Z0-9]*(?:[.-][a-zA-Z0-9]+)*$/).max(100),
  z.string().regex(/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9]+)?$/).max(60),
  z.string().min(1),
  z.literal("isolated").optional(),
]).parse(process.argv.slice(2));
const root = resolve(import.meta.dirname, "../../../build/multiTenantManual");
const source = resolve(input);
if (packageId.startsWith("standard.") || source === root) throw new Error("请指定模块包名和独立的构建目录");
const read = (name: string) => readFile(resolve(source, name)).catch((cause: NodeJS.ErrnoException) => {
  if (cause.code !== "ENOENT") throw cause;
  return undefined;
});
// 末尾参数 isolated 只读取声明文件，不能将 JavaScript 误打包成隔离扩展。
let web = await read(mode ? slot + ".web.json" : tenantWebFile(slot));
if (!mode && web?.toString("utf8", 0, bundlePrefix.length) === bundlePrefix) {
  throw new Error("此文件已是完整安装包，请直接在模块管理中安装");
}
const server = await read(slot + (mode ? ".server.json" : ".server.umd.cjs"));
// 节点开发包仍采用节点脚手架的文件名，只接收有节点标识的独立产物。
if (!mode && !web && !server) {
  const node = await read(slot + ".umd.js");
  if (node?.toString("utf8", 0, 24).startsWith("/*! toonflowNode:")) web = node;
}
if (!web && !server) throw new Error("没有找到对应模块的构建产物");
if (mode) {
  for (const bytes of [web, server]) {
    if (!bytes) continue;
    if (bytes.length > 64 * 1024) throw new Error("扩展声明超过 64 KiB");
    const declaration = JSON.parse(bytes.toString("utf8"));
    if (declaration?.slot !== slot || declaration?.apiVersion !== 1) throw new Error("扩展声明与槽位或接口版本不匹配");
  }
}
const { plan } = await publishTenantModule(root, { slot, packageId, version, mode }, { web, server });
console.log(JSON.stringify(plan, null, 2));
