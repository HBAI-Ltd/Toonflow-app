import { createHash, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { existsSync, mkdir, readFile, writeAtomic } from "@toonflow/file";
import { approvalSchema, inventorySchema, manifestSchema, scopeSchema, tenantWebFile } from "@toonflow/multi-tenant-scaffold/extension";
import { prepareModulePackage } from "@toonflow/multi-tenant-scaffold/installer";
import { hostArtifacts } from "./hostArtifacts";

const build = resolve(import.meta.dirname, "../../../build");
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

// 使用独占目录，最后写安装清单。桌面与通用容器永远不读取企业审批环境。
export async function stageModules(site?: { scope: string; approvals: unknown }) {
  const source = resolve(build, "multiTenant");
  const target = resolve(build, "distributions", randomUUID(), "multiTenant");
  await mkdir(target, { recursive: true });
  const inventory = inventorySchema.parse(JSON.parse(await readFile(resolve(source, "installed.json"), "utf8")));
  const releases = site ? approvalSchema.array().parse(site.approvals) : [];
  if (site) {
    const scope = scopeSchema.parse(site.scope);
    if (!releases.length || releases.some(item => item.scope !== scope)) throw new Error("缺少本站审批或企业不一致");
  }
  for (const file of hostArtifacts) await writeAtomic(resolve(target, file), await readFile(resolve(source, file)), { exclusive: true });
  for (const item of [...inventory, ...releases]) {
    const { packageId, version, slot, digest, server, web } = item;
    const bundled = !("scope" in item);
    const relative = bundled ? ["bundled", digest] : [packageId, version];
    const input = bundled ? resolve(source, ...relative) : resolve(build, "multiTenantReleases", item.scope, ...relative);
    const output = resolve(target, ...relative);
    // 站点构建和 Admin 手动安装使用同一个解包器。预装入口和隔离声明使用原有的部署文件。
    const unpacked = new Map<string, Buffer>();
    if (!bundled && !existsSync(resolve(input, "manifest.json"))) {
      const bundle = await readFile(resolve(input, tenantWebFile(slot)), "utf8");
      const { files } = await prepareModulePackage(bundle, text => sha(Buffer.from(text)));
      unpacked.set("manifest.json", Buffer.from(files.manifest));
      if (files.web) unpacked.set(tenantWebFile(slot), Buffer.from(files.web));
      if (files.server) unpacked.set("server.umd.cjs", Buffer.from(files.server));
    }
    const checked = async (file: string, expected: string) => {
      const bytes = unpacked.size ? unpacked.get(file) : await readFile(resolve(input, file));
      if (!bytes) throw new Error("缺少交付文件 " + slot + "/" + file);
      if (sha(bytes) !== expected) throw new Error("交付摘要不符 " + slot + "/" + file);
      return bytes;
    };
    const bytes = await checked("manifest.json", digest);
    const manifest = manifestSchema.parse(JSON.parse(bytes.toString("utf8")));
    if (manifest.slot !== slot || manifest.packageId !== packageId || manifest.version !== version ||
      manifest.web !== web || manifest.server !== server || (manifest.mode ?? "host") !== item.trust ||
      manifest.schema.id !== slot || manifest.api !== item.api || manifest.priority !== item.priority ||
      JSON.stringify(manifest.provides) !== JSON.stringify(item.provides)) throw new Error("交付清单不匹配 " + slot);
    await mkdir(output, { recursive: true });
    const copy = async (file: string, hash: string) => writeAtomic(resolve(output, file), await checked(file, hash), { exclusive: true });
    if (web) await copy(manifest.mode ? "web.json" : tenantWebFile(slot), web);
    if (server) await copy(manifest.mode ? "server.json" : "server.umd.cjs", server);
    await writeAtomic(resolve(output, "manifest.json"), bytes, { exclusive: true });
  }
  await writeAtomic(resolve(target, "installed.json"), JSON.stringify(inventory, null, 2), { exclusive: true });
  return target;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== "--site")) throw new Error("用法：stage:multiTenant [--site]");
  console.log(await stageModules(args.length ? {
    scope: scopeSchema.parse(process.env.TOONFLOW_MODULES_SCOPE),
    approvals: JSON.parse(process.env.TOONFLOW_MODULES_APPROVALS ?? "[]"),
  } : undefined));
}
