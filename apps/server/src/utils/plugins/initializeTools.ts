import { lstat, mkdir, readdir, readFile, writeAtomic } from "@toonflow/file";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { z } from "zod";
import conf from "@/utils/conf";
import { readTool, toolsDirectory } from "@/utils/plugins/tools";
import { lockWorkspaceFiles, writeWorkspaceFile } from "@/utils/workspace/files";

const managedTools = z.record(z.string(), z.object({ hash: z.string().regex(/^[a-f0-9]{64}$/), version: z.string() }).nullable());

function optionalInfo(path: string) {
  return lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
}

export default async function initializeTools(sourceDirectory: string, revision = "") {
  const revisions = new Map<string, string>();
  const files = await readdir(sourceDirectory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return [];
  });
  if (!files.length) return revisions;
  await mkdir(toolsDirectory, { recursive: true });
  if (!(await lstat(toolsDirectory)).isDirectory()) throw new Error("工具目录必须是普通目录");
  const statePath = resolve(toolsDirectory, "bundled.json");
  const marker = resolve(toolsDirectory, "initialized");
  const stateInfo = await optionalInfo(statePath);
  const markerInfo = await optionalInfo(marker);
  if ((stateInfo && !stateInfo.isFile()) || (markerInfo && !markerInfo.isFile())) throw new Error("内置工具安装记录无效");
  const state = managedTools.parse(stateInfo ? JSON.parse(await readFile(statePath, "utf8")) : {});
  const installed = conf.get("pluginInstalledAt", {});
  const market = conf.get("pluginMarketIdentifiers", {});
  for (const file of files) {
    if (!file.isFile() || !/^[a-z][a-zA-Z0-9]*\.tool\.js$/.test(file.name)) continue;
    const name = file.name.slice(0, -8);
    const path = resolve(toolsDirectory, file.name);
    const incoming = await readTool(name, sourceDirectory);
    revisions.set(name, incoming.revision);
    const release = lockWorkspaceFiles([path]);
    try {
      const info = await optionalInfo(path);
      const known = Object.hasOwn(state, name);
      const previous = known ? state[name] : undefined;
      // 旧版只有整包标记。未记录摘要时仅接管逐字节相同的文件，保留已卸载、自装及手工修改的工具。
      const external = Object.hasOwn(installed, `tool:${name}`) || !!market[`tool:${name}`]?.length;
      const original = info?.isFile() && info.size <= 20 * 1024 * 1024 ? await readFile(path) : undefined;
      const hash = original && createHash("sha256").update(original).digest("hex");
      const managed = !external && (info ? !!hash && (hash === incoming.revision || hash === previous?.hash)
        : !known && (!!stateInfo || !markerInfo));
      if (!managed) {
        if (info && hash !== incoming.revision) console.warn(`已保留本地工具 ${name}，与内置版本不同，请在插件管理中核对。`);
        if (previous !== null) {
          state[name] = null;
          await writeAtomic(statePath, JSON.stringify(state), { mode: 0o600 });
        }
        continue;
      }
      if (hash === incoming.revision && previous?.hash === hash && previous.version === incoming.metadata.version) continue;
      const changed = hash !== incoming.revision;
      if (changed) {
        if (!new Bun.Transpiler({ loader: "js" }).scan(incoming.source).exports.includes("default")) throw new Error(`内置工具 ${name} 缺少默认导出`);
        await writeWorkspaceFile(path, incoming.source, !info);
      }
      try {
        state[name] = { hash: incoming.revision, version: incoming.metadata.version };
        await writeAtomic(statePath, JSON.stringify(state), { mode: 0o600 });
      } catch (cause) {
        // 旧包和登记信息成对保留。新装时文件已完整落盘，下次启动可按相同摘要补记。
        if (changed && original) await writeWorkspaceFile(path, original);
        throw cause;
      }
      if (changed) delete require.cache[path];
    } finally { release(); }
  }
  if (!markerInfo || await readFile(marker, "utf8") !== revision) await writeAtomic(marker, revision, { mode: 0o600 });
  return revisions;
}
