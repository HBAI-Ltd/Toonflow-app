import { lstat, mkdir, readFile, readdir, writeAtomic } from "@toonflow/file";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { z } from "zod";
import { extFileName, extNameFromFile, extPaths, parseExt, resolveExtPath, validateExtSource } from "@/utils/plugins/ext";
import { requireNewerVersion } from "@/utils/plugins/install";
import { lockWorkspaceFiles, writeWorkspaceFile } from "@/utils/workspace/files";

const bundledExts = z.record(z.string(), z.object({
  hash: z.string().optional(),
  revision: z.string().optional(),
  validatedHash: z.string().optional(),
}));

function optionalInfo(path: string) {
  return lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
}

export default async function initializeExt(targetDirectory: string, sourceDirectory: string, revision?: string) {
  const files = await readdir(sourceDirectory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  await mkdir(targetDirectory, { recursive: true });
  if ((await lstat(targetDirectory)).isSymbolicLink()) throw new Error("文件扩展目录不能是符号链接");
  const statePath = resolve(targetDirectory, "bundled.json");
  const stateInfo = await optionalInfo(statePath);
  if (stateInfo && !stateInfo.isFile()) throw new Error("内置文件扩展安装记录无效");
  const state = bundledExts.parse(stateInfo ? JSON.parse(await readFile(statePath, "utf8")) : {});
  const names = new Set(files.filter(file => file.isFile()).map(file => extNameFromFile(file.name)).filter((name): name is string => !!name));
  for (const name of names) {
    const path = resolve(targetDirectory, extFileName(name));
    const release = lockWorkspaceFiles(extPaths(name, targetDirectory));
    try {
      if (await optionalInfo(resolve(targetDirectory, `${name}.removed`))) continue;
      const sourcePath = await resolveExtPath(name, sourceDirectory);
      if (!(await lstat(sourcePath)).isFile()) throw new Error("内置文件扩展必须是普通文件");
      const source = await readFile(sourcePath, "utf8");
      const current = await optionalInfo(path);
      if (current && !current.isFile()) continue;
      const installedPath = await resolveExtPath(name, targetDirectory);
      const installed = await optionalInfo(installedPath);
      if (installed && !installed.isFile()) continue;
      const previous = installed ? await readFile(installedPath, "utf8") : undefined;
      const bundled = state[name];
      // 开发构建也会同步两份文件。内容相同且本次构建已校验过，才跳过语法树解析。
      const validatedHash = createHash("sha256").update(`${name}\0${revision ?? ""}\0`).update(source).digest("hex");
      if (previous === source && bundled?.validatedHash === validatedHash) continue;
      const incoming = validateExtSource(source, name);
      if (previous !== undefined && previous !== source) {
        let version: string;
        try { version = parseExt(previous, name).version; }
        catch { continue; }
        let newer = false;
        try { requireNewerVersion(version, incoming.version, name); newer = true; }
        catch (error) { if ((error as { status?: number }).status !== 409) throw error; }
        // 同版本只更新仍与上次内置包一致的文件，市场安装或本地修改的包保留。
        if (!newer && !(version === incoming.version && bundled?.hash === Bun.hash(previous).toString(16) && bundled.revision !== revision)) continue;
      }
      if (previous === source) {
        // 校验记录不授予覆盖权限，保留原有的内置安装标记。
        state[name] = { ...bundled, validatedHash };
      } else {
        await writeWorkspaceFile(path, source, !current);
        state[name] = { hash: Bun.hash(source).toString(16), revision, validatedHash };
      }
      await writeAtomic(statePath, JSON.stringify(state), { mode: 0o600 });
    } finally { release(); }
  }
}
