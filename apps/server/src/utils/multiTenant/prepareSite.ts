import { isIPv4 } from "node:net";
import { resolve } from "node:path";
import { getToolStatus, installFfmpeg, target, type SourceId } from "@toonflow/ffmpeg";
import { lstat, mkdir, writeAtomic } from "@toonflow/file";
import { assertDatabaseSecret, testDatabase, useAccounts } from "@toonflow/multi-tenant-scaffold";
import { createSetupPassword } from "@toonflow/multi-tenant-scaffold/extension";
import { defaultDatabase } from "@/utils/database";
import { readDeployConfig } from "./deployConfig";
import { readSetupPrompts } from "./inventory";
import { assertPortFree, createAdminPath, lanAddresses, probePort, readStartupFile, startupSchema, updateStartupFile } from "./startup";

const defaultPort = 10888;
function privateAddress(ip: string) {
  return isIPv4(ip) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
}

async function prepareMedia(directory: string) {
  const siteSource = process.env.TOONFLOW_SITE_SOURCE;
  delete process.env.TOONFLOW_SITE_SOURCE;
  const bin = resolve(directory, "ffmpeg", target);
  const tools = await getToolStatus(bin, "auto");
  if (tools.ffmpeg.version && tools.ffprobe.version) return;

  console.log("正在下载并校验媒体工具，首次运行需要一点时间…");
  const sources: SourceId[] = ["npmmirror"];
  if (siteSource !== "local") sources.push(siteSource === "ghFast" || siteSource === "ghProxyNet" ? siteSource : "github");
  for (const source of sources) {
    try {
      await installFfmpeg(bin, source, new AbortController().signal, () => {});
      return;
    } catch (cause) {
      console.warn("媒体工具安装失败", source, cause instanceof Error ? cause.message : "");
    }
  }
  console.warn("站点将继续启动，部分媒体功能暂不可用。网络恢复后重新运行同一条启动命令即可重试。");
}

export async function prepareSite(root: string, webRoot: string, args: string[]) {
  const [network, databaseName, storageName, published, ...extra] = args;
  if (!databaseName || !storageName || extra.length || (network !== "lan" && network !== "internet")) {
    throw new Error("请从多租户向导重新生成启动命令");
  }
  const conflict = Object.keys(process.env).find(key => /^TOONFLOW_(ADMIN_|MODULES_|SERVER_|MODE$|CLUSTER$|DATABASE$|STORAGE$|PROJECTS_|ADVERTISE_)/.test(key));
  if (conflict) throw new Error("请在没有设置 " + conflict + " 的终端中运行，避免覆盖站点配置");
  if (databaseName !== defaultDatabase.driver) assertDatabaseSecret();
  const address = network === "internet" ? "127.0.0.1" : published ?? lanAddresses(defaultPort).map(url => new URL(url).hostname).find(privateAddress);
  if (!address || (network === "lan" && !privateAddress(address)) || (published !== undefined && published !== address)) {
    throw new Error("请检查主机网络，局域网部署需要有效的内网 IPv4 地址");
  }

  const directory = resolve(root, "teamSite");
  let port = defaultPort;
  const existing = await lstat(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (existing) {
    if (!existing.isDirectory() || existing.isSymbolicLink()) throw new Error("站点数据目录无效");
    const saved = await readStartupFile(directory);
    if (saved?.mode !== "multiTenant" || !saved.adminPath || !saved.port || (published && saved.port !== defaultPort) ||
      saved.database?.driver !== databaseName || (saved.storage?.driver ?? "local") !== storageName) {
      throw new Error("已有站点与本次选择不符或初始化未完成，请检查 " + directory + " 下的启动配置。原数据已保留。");
    }
    port = saved.port;
  }
  try {
    await assertPortFree(port);
  } catch (cause) {
    if ((cause as { status?: number }).status !== 409) throw cause;
    if (existing || published) {
      if ((cause as NodeJS.ErrnoException).code === "EACCES") throw cause;
      throw new Error(`端口 ${port} 已被占用，请确认站点是否已在运行，或释放该端口后重试。`);
    }
    port = await probePort();
    console.log(`端口 ${defaultPort} 不可用，新站将使用 ${port}。以后启动会沿用这个端口。`);
  }
  const url = `http://${address}:${port}`;
  if (!existing) {
    const { database, storage, target } = await readDeployConfig(databaseName, storageName);
    const adminPath = createAdminPath();
    const { afterLogin } = await readSetupPrompts(webRoot);
    const startup = startupSchema.parse({ mode: "multiTenant", port, adminPath, database, storage, setupSteps: afterLogin.length ? afterLogin : undefined });
    if (target.engine === "mysql" && !(await testDatabase(directory, target)).empty) throw new Error("新站需要空数据库，请检查目标库");
    await mkdir(root, { recursive: true });
    // 只有独占创建新目录的进程可以创建首个管理员。密码先单独保存，重启不再生成或重置。
    await mkdir(directory, { mode: 0o700 });
    const password = createSetupPassword();
    const info = [
      "Toonflow 多租户登录信息", "管理员账号   admin", "初始密码   " + password,
      "后台入口   " + url + adminPath, "创作入口   " + url,
      "请妥善保存并尽快修改初始密码。只向小伙伴分享创作入口。",
      network === "internet" ? "配置 HTTPS 反向代理后，将以上地址中的主机和端口替换为公网域名，保留后台路径。" : "",
    ];
    await writeAtomic(resolve(directory, "info.txt"), "\uFEFF" + info.join("\r\n"), { exclusive: true, mode: 0o600 });
    await useAccounts(directory).setup("admin", password, target);
    await updateStartupFile(directory, () => startup);
    console.log("首次登录信息已保存到", resolve(directory, "info.txt"));
  }

  // 初始化成功后再创建媒体目录，下载中断时可沿用原账号和配置重试。
  await prepareMedia(directory);
  // 容器只在宿主机的指定 IP 发布端口，容器内部须能接收端口转发。
  return { directory, host: published ? undefined : address, url };
}
