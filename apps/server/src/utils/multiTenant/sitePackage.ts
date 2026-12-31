import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { promisify } from "node:util";
import { chmod, constants, isStoragePath, lstat, mkdir, open, readdir, unlink } from "@toonflow/file";

export type SitePackage = { version: string; sha256: string; source?: string; localDirectory?: string };

const releases = "https://github.com/HBAI-Ltd/Toonflow-app/releases";
const platform = process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : process.platform;
const suffix = `-site-${platform}-${process.arch}.tar.gz`;
const versionPattern = /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/;
const maxBytes = 512 * 1024 * 1024;
const execFileAsync = promisify(execFile);

function checksum(value: string) {
  const hash = value.trim();
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error("站点包校验文件无效");
  return hash;
}

async function fetchAsset(path: string, limit: number, source?: string, stop?: AbortSignal) {
  const prefix = source === "ghFast" ? "https://ghfast.top/" : source === "ghProxyNet" ? "https://ghproxy.net/" : "";
  let url = new URL(prefix + releases + path);
  const hosts = [url.hostname, "github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"];
  const timeout = AbortSignal.timeout(limit === maxBytes ? 15 * 60_000 : 20_000);
  const signal = stop ? AbortSignal.any([timeout, stop]) : timeout;
  for (let hop = 0; hop <= 5; hop++) {
    if (url.protocol !== "https:" || url.username || url.password || url.port || !hosts.includes(url.hostname)) break;
    const response = await fetch(url, { signal, redirect: "manual", credentials: "omit" }).catch(() => {
      throw new Error(signal.aborted ? "下载站点更新文件超时" : "无法连接站点更新源，请检查服务器网络");
    });
    const location = response.headers.get("location");
    if (location && [301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      url = new URL(location, url);
      continue;
    }
    const total = Number(response.headers.get("content-length")) || undefined;
    if (response.status === 200 && response.body && (!total || total <= limit)) return { stream: response.body, total };
    await response.body?.cancel();
    throw new Error(total && total > limit ? "站点更新文件过大" : `获取站点更新文件失败（HTTP ${response.status}）`);
  }
  throw new Error("站点更新文件下载地址无效");
}

async function officialText(path: string, limit: number) {
  const { stream } = await fetchAsset(path, limit);
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of stream) {
    if ((length += chunk.length) > limit) throw new Error("站点更新文件过大");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function latestVersion(): Promise<string> {
  const response = await fetch(releases + "/latest", { redirect: "manual", credentials: "omit", signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
  await response?.body?.cancel();
  const tag = response?.headers.get("location") ?? "";
  const prefix = releases + "/tag/v";
  if (tag.startsWith(prefix) && versionPattern.test(tag.slice(prefix.length))) return tag.slice(prefix.length);
  // 与部署向导一致，取不到标签时只用官方稳定版清单确定版本，站点文件仍锁定在同一标签下。
  const name = platform === "windows" ? "win" : platform;
  const manifest = JSON.parse(await officialText(`/latest/download/stable-${name}-${process.arch}-update.json`, 65536));
  if (manifest?.identifier !== "local.toonflow.desktop" || manifest.channel !== "stable" || manifest.platform !== name ||
      manifest.arch !== process.arch || typeof manifest.version !== "string" || !versionPattern.test(manifest.version)) {
    throw new Error("站点更新清单无效");
  }
  return manifest.version;
}

async function localFile(path: string, limit: number) {
  if (isStoragePath(path)) throw new Error("站点包和校验文件必须在主机本地");
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || !info.size || info.size > limit) throw new Error("提前上传的站点包或校验文件无效");
  return open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
}

export async function checkSitePackage(current: string, source?: string, localDirectory?: string): Promise<SitePackage | undefined> {
  if (!["windows", "macos", "linux"].includes(platform) || !["arm64", "x64"].includes(process.arch)) throw new Error("当前平台不支持站点更新");
  if (source === "local" && localDirectory) {
    if (isStoragePath(localDirectory)) throw new Error("站点包目录必须在主机本地");
    const info = await lstat(localDirectory).catch((cause: NodeJS.ErrnoException) => {
      if (cause.code !== "ENOENT") throw cause;
    });
    if (info && !info.isDirectory()) throw new Error("站点包目录无效");
    const files = info ? await readdir(localDirectory) : [];
    const versions = files.filter(name => name.startsWith("toonflow-") && name.endsWith(suffix))
      .map(name => name.slice("toonflow-".length, -suffix.length)).filter(v => versionPattern.test(v) && Bun.semver.order(v, current) > 0);
    if (versions.length > 1) throw new Error("请只放入一份适用于当前架构的新版站点包和同名校验文件");
    if (versions.length) {
      const version = versions[0];
      const path = join(localDirectory, "toonflow-" + version + suffix);
      await (await localFile(path, maxBytes)).close();
      const file = await localFile(path + ".sha256", 1024).catch(() => { throw new Error("请检查同名的 .sha256 校验文件是否存在且有效"); });
      try { return { version, sha256: checksum(await file.readFile("utf8")), localDirectory }; }
      finally { await file.close(); }
    }
    return;
  }
  const version = await latestVersion().catch(() => { throw new Error("无法获取最新正式版，请检查服务器与 GitHub 的连接"); });
  if (Bun.semver.order(version, current) <= 0) return;
  const path = `/download/v${version}/toonflow-${version}${suffix}.sha256`;
  const digest = await officialText(path, 1024).catch(() => { throw new Error(`无法取得 v${version} 站点包的官方校验文件，请确认已发布当前架构的站点包`); });
  return { version, sha256: checksum(digest), source };
}

async function unpack(directory: string, signal: AbortSignal) {
  const tar = process.platform === "win32" ? join(process.env.SystemRoot!, "System32/tar.exe") : "tar";
  const options = { cwd: directory, signal, windowsHide: true, timeout: 120_000, maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, LC_ALL: "C", TAR_OPTIONS: "", COPYFILE_DISABLE: "1" } };
  const { stdout } = await execFileAsync(tar, ["--numeric-owner", "-tvzf", "site.tar.gz"], options);
  const binary = process.platform === "win32" ? "bun.exe" : "bun";
  const required = new Set([binary, "server/index.js", "server/startSite.js", "web/index.html", "multiTenant/installed.json"]);
  if (platform === "linux") required.add("whisper/whisper-cli");
  const entries = new Set<string>();
  let size = 0;
  for (const line of stdout.trimEnd().split(/\r?\n/)) {
    // GNU tar 和系统 bsdtar 的属主、日期列不同。只接受普通文件和目录，拒绝链接、设备和特殊权限。
    const entry = /^([-d])[rwx-]{9}\s+(?:\d+\/\d+|\d+\s+\d+\s+\d+)\s+(\d+)\s+(?:\d{4}-\d\d-\d\d\s+\d\d:\d\d|\S+\s+\d+\s+[\d:]+)\s+(.+)$/.exec(line);
    if (!entry) throw new Error("站点包包含不支持的条目");
    const path = entry[3].replace(/\/$/, "");
    const parts = path.split("/");
    if (![binary, "server", "web", "nodes", "tools", "ext", "panel", "skills", "mcp", "multiTenant", "whisper"].includes(parts[0]) ||
        parts.some(part => !part || /[\\:\x00-\x1f]|[. ]$/.test(part) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part)) || entries.has(path)) {
      throw new Error("站点包文件路径无效或重复");
    }
    entries.add(path);
    if (entries.size > 50000 || (size += Number(entry[2])) > 3 * maxBytes) throw new Error("站点包解压后过大");
    if (entry[1] === "-" && Number(entry[2])) required.delete(path);
  }
  if (required.size) throw new Error("站点包不完整，请检查发布文件");
  const build = join(directory, "build");
  await mkdir(build, { mode: 0o700 });
  await execFileAsync(tar, ["-xkzf", "site.tar.gz", "--no-same-owner", "--no-same-permissions", "-C", "build"], options);
  if (process.platform !== "win32") await chmod(join(build, binary), 0o755);
  if (platform === "linux") await chmod(join(build, "whisper/whisper-cli"), 0o755);
}

export async function downloadSitePackage(pkg: SitePackage, directory: string, signal: AbortSignal, progress: (received: number, total?: number) => void): Promise<void> {
  signal.throwIfAborted();
  if (!versionPattern.test(pkg.version) || isStoragePath(directory) || !(await lstat(directory)).isDirectory()) throw new Error("站点更新参数无效");
  const name = "toonflow-" + pkg.version + suffix;
  const archive = join(directory, "site.tar.gz");
  const output = await open(archive, "wx", 0o600);
  const hash = createHash("sha256");
  async function write(stream: AsyncIterable<Uint8Array>, total?: number) {
    let received = 0;
    for await (const chunk of stream) {
      signal.throwIfAborted();
      if ((received += chunk.length) > maxBytes) throw new Error("站点包超过 512 MB");
      hash.update(chunk);
      await output.writeFile(chunk);
      progress(received, total);
    }
  }
  try {
    try {
      if (pkg.localDirectory) {
        const input = await localFile(join(pkg.localDirectory, name), maxBytes);
        try { await write(input.createReadStream({ autoClose: false }), (await input.stat()).size); }
        finally { await input.close(); }
      } else {
        const { stream, total } = await fetchAsset(`/download/v${pkg.version}/${name}`, maxBytes, pkg.source, signal);
        await write(stream, total);
      }
    } finally { await output.close(); }
    if (hash.digest("hex") !== pkg.sha256) throw new Error("站点包 SHA-256 校验失败，已停止更新");
    await unpack(directory, signal);
  } finally { await unlink(archive); }
}
