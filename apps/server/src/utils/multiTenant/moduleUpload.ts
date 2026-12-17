import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { isStoragePath, lstat, mkdir, readFile, realpath, rmdir, unlink, writeAtomic } from "@toonflow/file";
import { bundleLimit, prepareModulePackage } from "@toonflow/multi-tenant-scaffold/installer";
import { manifestSchema, selection, tenantWebFile, approvalSchema } from "@toonflow/multi-tenant-scaffold/extension";
import { z } from "zod";
import { moduleSelection } from "./modulePlan";

type Approval = z.infer<typeof approvalSchema>;
const digest = (data: string) => createHash("sha256").update(data).digest("hex");
export const moduleUpload = moduleSelection.extend({
  choice: selection.shape.digest,
  bundle: z.string().min(1).refine(value => Buffer.byteLength(value) <= bundleLimit, "模块安装包不能超过 32 MiB"),
});
export type ModuleUpload = z.infer<typeof moduleUpload>;

function reject(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status });
}

export function parseModuleManifest(input: string, grant: Approval) {
  if (digest(input) !== grant.digest) reject("模块清单与安装记录不符");
  let manifest: z.infer<typeof manifestSchema>;
  try { manifest = manifestSchema.parse(JSON.parse(input)); }
  catch { reject("模块清单格式无效，请使用脚手架生成的 manifest.json"); }
  if (manifest.slot !== grant.slot || manifest.packageId !== grant.packageId || manifest.version !== grant.version ||
      manifest.schema.id !== grant.slot) reject("模块身份或数据契约与安装记录不符");
  if ((!manifest.web && !manifest.server) || manifest.web !== grant.web || manifest.server !== grant.server ||
      (manifest.mode ?? "host") !== grant.trust) reject("模块入口或执行方式与安装记录不符");
  if (manifest.api !== grant.api || manifest.priority !== grant.priority ||
      JSON.stringify(manifest.provides) !== JSON.stringify(grant.provides)) reject("模块接口或能力与安装记录不符");
  return manifest;
}

export async function uploadedPackage(input: ModuleUpload, scope: string) {
  const prepared = await prepareModulePackage(input.bundle, digest).catch(cause => {
    reject(cause instanceof Error ? cause.message : "模块包格式无效");
  });
  const { manifest, files, access } = prepared;
  if (input.slot !== manifest.slot || input.choice !== prepared.digest) reject("所选版本与实际上传的文件不一致");
  const { schema, hostApi, access: declared, mode, ...identity } = manifest;
  const grant = approvalSchema.parse({ ...identity, ...access, digest: prepared.digest, scope, trust: "host" });
  return { grant, files, schema };
}

async function prepareDirectory(directory: string) {
  // 从已规范化的数据根逐层创建，避免递归 mkdir 穿过已有的目录链接。
  for (const path of [resolve(directory, "../../.."), resolve(directory, "../.."), dirname(directory), directory]) {
    await mkdir(path).catch((cause: NodeJS.ErrnoException) => {
      if (cause.code !== "EEXIST") throw cause;
    });
    if (!(await lstat(path)).isDirectory() || await realpath(path) !== path) reject("模块安装目录无效或包含链接", 409);
  }
}

export async function storeModule(directory: string, grant: Approval, files: Awaited<ReturnType<typeof prepareModulePackage>>["files"]) {
  const manifest = files.manifest;
  if (!manifest) reject("缺少模块清单");
  parseModuleManifest(manifest, grant);
  if ((files.web === undefined ? undefined : digest(files.web)) !== grant.web) reject("页面入口缺失或与清单不符");
  if ((files.server === undefined ? undefined : digest(files.server)) !== grant.server) reject("服务入口缺失或与清单不符");

  const shared = isStoragePath(directory);
  if (!shared) await prepareDirectory(directory);
  async function publish(name: string, content: string) {
    const path = resolve(directory, name);
    try {
      await writeAtomic(path, content, { exclusive: true });
      if (!shared) return;
    }
    catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause;
    }
    // 共享存储写完要读回，其他实例看到登记后就会取用。中断重试不覆盖已有文件。
    const info = await lstat(path);
    if (!info.isFile() || info.size !== Buffer.byteLength(content) || await realpath(path) !== path ||
        !(await readFile(path)).equals(Buffer.from(content))) reject("模块安装目录存在冲突文件，请联系部署者", 409);
  }
  const isolated = grant.trust === "isolated";
  if (files.web !== undefined) await publish(isolated ? "web.json" : tenantWebFile(grant.slot), files.web);
  if (files.server !== undefined) await publish(isolated ? "server.json" : "server.umd.cjs", files.server);
  await publish("manifest.json", manifest);
}

// 仅清理超管上传到本站私有目录的入口。发行目录、挂载存储和模块业务数据不属于卸载范围。
export async function removeModuleFiles(root: string, grant: Approval) {
  const directory = resolve(root, selection.shape.digest.parse(grant.digest));
  if (isStoragePath(directory)) throw new Error("模块目录必须在本机磁盘上");
  const info = await lstat(directory).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code !== "ENOENT") throw cause;
  });
  if (!info) return;
  if (!info.isDirectory() || await realpath(directory) !== directory) throw new Error("模块目录无效");
  const candidates = new Map([["manifest.json", grant.digest]]);
  if (grant.web) candidates.set(tenantWebFile(grant.slot), grant.web);
  if (grant.server) candidates.set("server.umd.cjs", grant.server);
  const files: string[] = [];
  for (const [name, expected] of candidates) {
    const path = resolve(directory, name);
    if (isStoragePath(path)) throw new Error("模块文件必须在本机磁盘上");
    const stat = await lstat(path).catch((cause: NodeJS.ErrnoException) => {
      if (cause.code !== "ENOENT") throw cause;
    });
    if (!stat) continue;
    if (!stat.isFile() || await realpath(path) !== path || createHash("sha256").update(await readFile(path)).digest("hex") !== expected)
      throw new Error("模块文件与安装记录不符");
    files.push(path);
  }
  for (const file of files) await unlink(file);
  await rmdir(directory);
}
