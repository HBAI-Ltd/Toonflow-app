import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { isStoragePath, lstat, mkdir, mkdtemp, readFile, rm, writeAtomic } from "@toonflow/file";
import { z } from "zod";
import { downloadSitePackage, type SitePackage } from "./sitePackage";

const installed = z.strictObject({ version: z.string().regex(/^\d+\.\d+\.\d+$/), folder: z.string().regex(/^release[a-zA-Z0-9]+$/) });
type Installed = z.infer<typeof installed>;

// 在 prepareSite 和 createApp 改写数据目录、启动参数前保存启动环境。
// 独立站点的程序放在 teamSite 之外，Docker 重建容器后也从同一数据卷接续。
export async function siteRuntime(root: string, version: string, appDirectory: string) {
  const directory = resolve(root, "siteUpdates");
  const pointer = join(directory, "active.json");
  const args = process.argv.slice(2);
  const env: NodeJS.ProcessEnv = { ...process.env, TOONFLOW_DATA_DIR: root };
  const source = process.env.TOONFLOW_SITE_SOURCE;
  const localDirectory = args[0] === "--deploy" && args.length === 4 ? dirname(root) : root;

  async function prepareLaunch(release: Installed) {
    const build = join(directory, release.folder, "build");
    const binary = join(build, process.platform === "win32" ? "bun.exe" : "bun");
    const entry = join(build, "server", "index.js");
    for (const path of [directory, join(directory, release.folder), build, join(build, "server")]) {
      if (!(await lstat(path)).isDirectory()) throw new Error("站点版本目录无效");
    }
    for (const path of [binary, entry]) {
      const stat = await lstat(path);
      if (!stat.isFile() || !stat.size) throw new Error("站点程序不完整");
    }
    const metadata = await readFile(join(build, "server", "siteInfo.json"), "utf8").catch(() => {
      throw new Error("该站点包缺少更新所需的版本信息，请使用支持后台更新的新版站点包");
    });
    const info = JSON.parse(metadata);
    if (info.version !== release.version || info.platform !== process.platform || info.arch !== process.arch) {
      throw new Error("站点包的版本或运行平台与更新目标不一致");
    }
    await promisify(execFile)(binary, ["--version"], { windowsHide: true, timeout: 15000 }).catch(() => {
      throw new Error("新版本运行时无法启动，请确认主机平台和数据卷执行权限");
    });
    const options = ["--no-env-file", entry, ...args];
    const variables = { ...env };
    if (process.platform === "linux") variables.PATH = join(build, "whisper") + delimiter + (env.PATH ?? "");
    return async () => {
      // 保留 Linux 容器的前台进程及信号处理，不需要 Docker 套接字。
      if (process.platform !== "win32") process.execve!(binary, [binary, ...options], variables);
      // Windows 不支持 execve，新站点须脱离旧进程的作业和终端句柄。
      const child = spawn(binary, options, { env: variables, detached: true, stdio: "ignore", windowsHide: true });
      await new Promise<void>((resolve, reject) => {
        child.once("error", reject);
        child.once("spawn", resolve);
      });
      child.unref();
      process.exit(0);
    };
  }

  const active = await readFile(pointer, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  const previous = active === undefined ? undefined : installed.parse(JSON.parse(active));
  if (previous && Bun.semver.order(previous.version, version) > 0) {
    await (await prepareLaunch(previous))();
  }

  return {
    source, localDirectory,
    async markStarted() {
      // 新程序完成站点初始化并监听成功后，才让下次从原入口启动时跟随它。
      if (dirname(appDirectory) !== directory || previous?.folder === basename(appDirectory)) return;
      const release = installed.parse({ version, folder: basename(appDirectory) });
      await writeAtomic(pointer, JSON.stringify(release), { mode: 0o600 });
    },
    async prepare(pkg: SitePackage, signal: AbortSignal, progress: (received: number, total?: number) => void) {
      if (isStoragePath(directory)) throw new Error("站点程序必须保存在主机本地目录");
      await mkdir(directory, { recursive: true, mode: 0o700 });
      if (!(await lstat(directory)).isDirectory()) throw new Error("站点更新目录无效");
      const path = await mkdtemp(join(directory, "release"));
      try {
        await downloadSitePackage(pkg, path, signal, progress);
        signal.throwIfAborted();
        const release = installed.parse({ version: pkg.version, folder: basename(path) });
        const launch = await prepareLaunch(release);
        return {
          discard: () => rm(path, { recursive: true, force: true }),
          launch,
        };
      } catch (error) {
        await rm(path, { recursive: true, force: true });
        throw error;
      }
    },
  };
}

export type SiteRuntime = NonNullable<Awaited<ReturnType<typeof siteRuntime>>>;
