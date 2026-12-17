import { $ } from "bun";
import { dirname, relative, resolve } from "node:path";
import { chmod, copyFile, mkdir, rm, writeAtomic } from "@toonflow/file";
import { file } from "@toonflow/file/bun";
import { appVersion } from "../../../appVersion";
import runtimeInfo from "../../desktop/runtimeInfo.json";
import { stageModules } from "./stageModules";

async function sha256(path: string) {
  const hash = new Bun.CryptoHasher("sha256");
  for await (const chunk of file(path).stream()) hash.update(chunk);
  return hash.digest("hex");
}

const [folder, ...extra] = process.argv.slice(2);
if (!folder || extra.length) throw new Error("用法：bun apps/server/scripts/packageSite.ts <发布目录>");
if (!/^\d+\.\d+\.\d+$/.test(appVersion)) throw new Error("发布版本号必须为 X.Y.Z");

const platform = process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : process.platform;
const target = `${platform}-${process.arch}`;
const runtime = runtimeInfo.platforms[target as keyof typeof runtimeInfo.platforms];
if (!runtime || Bun.version !== runtimeInfo.version || file(process.execPath).size !== runtime.executableSize ||
  await sha256(process.execPath) !== runtime.executableSha256) {
  throw new Error(`请使用校验清单中的 Bun ${runtimeInfo.version}（${target}）打包站点`);
}

const build = resolve(import.meta.dirname, "../../../build");
const archive = resolve(folder, `toonflow-${appVersion}-site-${target}.tar.gz`);
const executable = platform === "windows" ? "bun.exe" : "bun";
// ACT: Windows 的 Git Bash 自带 GNU tar，会把盘符当作远程主机。
const tar = platform === "windows" ? resolve(process.env.SystemRoot!, "System32/tar.exe") : "tar";
const staged = dirname(await stageModules());
try {
  const binary = resolve(staged, executable);
  await copyFile(process.execPath, binary);
  if (platform !== "windows") await chmod(binary, 0o755);
  await mkdir(dirname(archive), { recursive: true });
  // 只交付通用模块和运行所需的目录，不读取企业审批、站点数据和其他构建产物。
  await $`${tar} -czf ${archive} server web mcp nodes tools ext skills -C ${relative(build, staged)} multiTenant ${executable}`.cwd(build);
  await writeAtomic(archive + ".sha256", await sha256(archive) + "\n");
  console.log("独立站点已打包", archive);
} finally {
  await rm(staged, { recursive: true, force: true });
}
