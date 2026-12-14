import { copyFile, cp, mkdir, readFile, readdir, rename, unlink, writeAtomic, writeFile } from "@toonflow/file";
import type { Dirent } from "@toonflow/file";
import { createHash } from "node:crypto";
import { resolve } from "node:path";

type PluginFiles = {
  test: (fileName: string) => boolean;
  install: (fileName: string, sourcePath: string) => Promise<void>;
};

export default async function initializePlugins(targetDirectory: string, sourceDirectory: string, fileFilter?: RegExp | readonly string[] | PluginFiles, revision?: string, compareContent = false) {
  const marker = resolve(targetDirectory, "initialized");
  const initialized = await readFile(marker, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  const expected = (file: Dirent) => fileFilter
    ? file.isFile() && ("test" in fileFilter ? fileFilter.test(file.name) : fileFilter.includes(file.name))
    : file.isDirectory();
  // 版本或摘要命中时，仅当目标目录一个匹配文件都没有（备份恢复、误删）才重新同步；部分丢失不恢复，需手动删除 initialized 标记。
  const recoverIfEmpty = async () => {
    // 面板走安装器且支持主动卸载，卸载后目录同样没有匹配文件，不能据此恢复。
    if (!fileFilter || "install" in fileFilter) return false;
    const existing = await readdir(targetDirectory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    // ACT: 仅在目标目录一个匹配文件都没有时重新同步（备份恢复、误删等场景）；部分丢失不恢复，需手动删除 initialized 标记。
    if (existing?.some(expected)) return false;
    // 恢复前清掉标记：中途失败时下次启动可按首次同步重试，成功后在末尾写回。
    await unlink(marker);
    return true;
  };
  if (initialized !== null && (revision === undefined || (!compareContent && initialized === revision))) {
    // 无 revision 的技能与团队只补首次安装，用户卸载后不再装回。
    if (revision === undefined) return;
    if (!await recoverIfEmpty()) return;
  }

  const entries = await readdir(sourceDirectory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!entries) return;
  await mkdir(targetDirectory, { recursive: true });
  const files = entries.filter(expected);
  if (!files.length) return;
  if (compareContent && revision !== undefined) {
    const hash = createHash("sha256");
    for (const name of files.map(file => file.name).sort()) {
      const content = await readFile(resolve(sourceDirectory, name));
      hash.update(`${name}:${content.length}:`).update(content);
    }
    revision += ":" + hash.digest("hex");
    if (initialized === revision && !await recoverIfEmpty()) return;
  }
  for (const file of files) {
    const source = resolve(sourceDirectory, file.name);
    if (fileFilter && "install" in fileFilter) {
      await fileFilter.install(file.name, source);
      continue;
    }
    const target = resolve(targetDirectory, file.name);
    if (revision === undefined) {
      await cp(source, target, { recursive: true, force: false });
      continue;
    }
    // ACT: 版本同步仅覆盖匹配的内置单文件；同目录 rename 保留失败时的旧文件。
    const temporary = resolve(targetDirectory, `.pluginSync${crypto.randomUUID()}`);
    try {
      await copyFile(source, temporary);
      await rename(temporary, target);
    } catch (error) {
      await unlink(temporary).catch((cleanupError: NodeJS.ErrnoException) => {
        if (cleanupError.code !== "ENOENT") console.warn(`插件同步临时文件清理失败：${temporary}`, cleanupError);
      });
      throw error;
    }
  }
  // 同一构建只同步一次；安装器移除标记以支持同版本重装，构建变化支持升级和降级。
  await (revision === undefined ? writeFile(marker, "", { flag: "wx" }) : writeAtomic(marker, revision, { mode: 0o666 })).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error;
  });
}
