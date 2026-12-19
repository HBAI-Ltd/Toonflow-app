import type { ServiceNode } from "./driverStep.vue";

export type Deployment = {
  target: "here" | "other" | "server";
  system: "windows" | "mac" | "linux";
  environment: "direct" | "docker";
  network: "lan" | "internet";
};
export type LaunchOptions = Deployment & { database: ServiceNode; storage: ServiceNode };

const releases = "https://github.com/HBAI-Ltd/Toonflow-app/releases";
const prefixes = { github: "", ghFast: "https://ghfast.top/", ghProxyNet: "https://ghproxy.net/" };
export type SiteSource = keyof typeof prefixes | "local";

function linuxTools(docker: boolean, lan: boolean, local: boolean) {
  const engine = docker ? `
if ! command -v docker >/dev/null; then
  if command -v apt-get >/dev/null; then missing+=(docker.io); else missing+=(moby-engine); fi
fi` : "";
  const address = docker && lan ? `
if ! command -v ip >/dev/null; then
  if command -v apt-get >/dev/null; then missing+=(iproute2); else missing+=(iproute); fi
fi` : "";
  return `admin() {
  if [ "$(id -u)" = 0 ]; then "$@"; else sudo "$@"; fi
}
missing=()
for tool in ${local ? "" : "curl "}tar gzip; do
  command -v "$tool" >/dev/null || missing+=("$tool")
done
command -v sha256sum >/dev/null || missing+=(coreutils)${engine}${address}
if [ "\${#missing[@]}" -gt 0 ]; then
  echo "正在安装缺少的工具：\${missing[*]}，系统可能要求授权"
  if command -v apt-get >/dev/null; then
    admin apt-get update
    admin apt-get install -y "\${missing[@]}" ca-certificates
  elif command -v dnf >/dev/null; then
    admin dnf install -y "\${missing[@]}" ca-certificates
  else
    echo "当前系统无法自动安装以上工具"; exit 1
  fi
fi`;
}

function dockerScript(args: string, lan: boolean, external: boolean, source: SiteSource, baseImage: string) {
  const address = lan ? `iface=$(ip -4 route show default | awk 'NR==1 {print $5}')
siteIp=$(ip -o -4 addr show dev "$iface" | awk 'NR==1 {split($4,a,"/"); print a[1]}')
echo "$siteIp" | grep -Eq '^(10[.]|192[.]168[.]|172[.](1[6-9]|2[0-9]|3[01])[.])' || { echo "未找到局域网 IPv4 地址"; exit 1; }` : "siteIp=127.0.0.1";
  return `${address}
engine() { docker "$@"; }
if ! docker info >/dev/null 2>&1; then
  admin docker info >/dev/null 2>&1 || admin systemctl start docker
  if [ "$(id -u)" != 0 ]; then engine() { sudo ${external ? "--preserve-env=TOONFLOW_MULTI_TENANT_SECRET " : ""}docker "$@"; }; fi
fi
[ -x "$build/whisper/whisper-cli" ] || { echo "站点包缺少语音转字幕运行库，请使用新版 Linux 站点包"; exit 1; }
recipe=$(printf '%s\\n' 'FROM ${baseImage}' 'WORKDIR /app' 'RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates ffmpeg fonts-noto-cjk && mkdir data && chown 1000:1000 data' 'COPY --chown=1000:1000 . ./build' 'ENV PATH="/app/build/whisper:$PATH"' 'USER 1000:1000')
key=$(printf '%s\\n' "$expected" "$recipe" | sha256sum)
image="toonflow-site:\${key%% *}"
if ! engine image inspect "$image" >/dev/null 2>&1; then
  printf '%s\\n' "$recipe" | engine build -t "$image" -f - "$build"
fi
container=$(engine create --init --rm -it --name toonflowSite -v toonflowSiteData:/app/data -p "\${siteIp}:10888:10888" -e TOONFLOW_SITE_SOURCE=${source}${external ? " -e TOONFLOW_MULTI_TENANT_SECRET" : ""} "$image" ./build/bun --no-env-file build/server/startSite.js ${args} "$siteIp")
saveLogin() {
  for attempt in {1..30}; do
    status=$(engine inspect -f '{{.State.Status}}' "$container") || return
    [ "$status" = created ] || break
    sleep 1
  done
  [ "$status" = running ] || { echo "未能取出登录文件，请检查容器运行状态"; return; }
  login=$(mktemp "$site/infoXXXXXXXX.txt")
  if ! engine exec "$container" sh -ec 'cd /app/data; until [ -s teamSite/startup.json ]; do sleep 1; done; cat teamSite/info.txt' > "$login" || [ ! -s "$login" ]; then
    rm -f -- "$login"
    echo "未能取出登录文件，请检查容器内的 /app/data/teamSite/info.txt"
    return
  fi
  if ln -T "$login" "$site/info.txt" 2>/dev/null || { [ -f "$site/info.txt" ] && [ ! -L "$site/info.txt" ] && cmp -s "$login" "$site/info.txt"; }; then
    rm -f -- "$login"
    login="$site/info.txt"
  fi
  echo "管理员登录文件保存在 $login"
}
saveLogin &
engine start -ai "$container"`;
}

function selectPackage(source: SiteSource) {
  if (source === "local") return `shopt -s nullglob
archives=("$site"/toonflow-*-site-linux-"$arch".tar.gz)
[ "\${#archives[@]}" = 1 ] || { echo "请在 $site 放入一个适用于 Linux $arch 的站点包和同名 .sha256 文件"; exit 1; }
archive=\${archives[0]}
name=\${archive##*/}
[[ "$name" =~ ^toonflow-[0-9]+[.][0-9]+[.][0-9]+-site-linux-$arch[.]tar[.]gz$ ]] || { echo "站点包文件名无效，请保留官方下载的原名"; exit 1; }
checksum="$archive.sha256"
[ -f "$checksum" ] || { echo "缺少校验文件 $checksum"; exit 1; }`;

  // 先解析一次 latest，后续两个文件锁定同一个发布标签。镜像的校验值从独立线路获取。
  const mirrors = source === "github" ? [""] : [source === "ghFast" ? prefixes.ghProxyNet : prefixes.ghFast, "https://gh-proxy.org/", ""];
  const urls = mirrors.map(prefix => `"${prefix}${releases}"`).join(" ");
  return `echo "正在获取 Toonflow 最新正式版…"
sources=(${urls})
version=""
tag=$(curl --proto '=https' -fsS --connect-timeout 5 --max-time 10 -o /dev/null -w '%{redirect_url}' "${releases}/latest") || tag=""
if [[ "$tag" =~ /releases/tag/v([0-9]+[.][0-9]+[.][0-9]+)$ ]]; then
  version=\${BASH_REMATCH[1]}
else
  pattern='"version"[[:space:]]*:[[:space:]]*"([0-9]+[.][0-9]+[.][0-9]+)"'
  for url in "\${sources[@]}"; do
    if manifest=$(curl --proto '=https' -fsSL --connect-timeout 6 --max-time 15 --max-filesize 65536 "$url/latest/download/stable-linux-$arch-update.json") &&
       [[ "$manifest" =~ $pattern ]]; then
      version=\${BASH_REMATCH[1]}
      break
    fi
  done
fi
[ -n "$version" ] || { echo "无法获取最新正式版，请检查网络或选择提前上传站点包"; exit 1; }
echo "最新正式版 v$version，Linux $arch"
name="toonflow-$version-site-linux-$arch.tar.gz"
archive="$site/$name"
checksum="$archive.sha256"
if [ ! -f "$checksum" ]; then
  for url in "\${sources[@]}"; do
    if curl --proto '=https' -fsSL --connect-timeout 8 --max-time 20 --max-filesize 1024 "$url/download/v$version/$name.sha256" -o "$temp/checksum" &&
       [[ $(tr -d '\\r\\n' < "$temp/checksum") =~ ^[0-9a-f]{64}$ ]]; then
      checksum="$temp/checksum"
      break
    fi
  done
  [ -f "$checksum" ] || { echo "无法取得 v$version 的 $name.sha256，请确认该版本已发布独立站点包，或选择提前上传"; exit 1; }
fi`;
}

function verifyPackage(source: SiteSource) {
  const download = source === "local" ? "" : `if [ ! -f "$archive" ] && [ ! -d "$build" ]; then
  archive="$temp/package"
  curl --proto '=https' -fL --connect-timeout 15 --retry 2 "${prefixes[source]}${releases}/download/v$version/$name" -o "$archive" || {
    echo "无法下载 $name，请切换下载源或选择提前上传"; exit 1
  }
fi
`;
  return `expected=$(tr -d '\\r\\n' < "$checksum")
[[ "$expected" =~ ^[0-9a-f]{64}$ ]] || { echo "站点包校验文件无效"; exit 1; }
build="$site/releases/$expected/build"
${download}if [ ! -d "$build" ] || [ -e "$archive" ]; then
  [ -f "$archive" ] || { echo "站点包无效，请检查 $archive"; exit 1; }
  hash=$(sha256sum "$archive")
  [ "\${hash%% *}" = "$expected" ] || { echo "站点包校验失败，请检查包和校验文件是否匹配"; exit 1; }
fi
complete() {
  [ -x "$1/bun" ] && [ -f "$1/server/startSite.js" ] && [ -f "$1/web/index.html" ] && [ -f "$1/multiTenant/installed.json" ]
}
if [ ! -d "$build" ]; then
  mkdir "$temp/build"
  tar -xzf "$archive" -C "$temp/build"
  complete "$temp/build" || { echo "站点包不完整，请检查 $name"; exit 1; }
  mkdir -p "$site/releases/$expected"
  mv -T "$temp/build" "$build"
elif ! complete "$build"; then
  echo "站点程序不完整，请检查 $build"; exit 1
fi`;
}

function dockerBaseImage(registry: string) {
  if (!registry.trim()) return "debian:trixie-slim";
  // 只接受镜像仓库地址和路径前缀，不把任意输入拼进 Shell 或 Dockerfile。
  const prefix = registry.trim().replace(/^https:\/\//, "").replace(/\/$/, "");
  const match = /^([a-z0-9.-]+)(?::([1-9]\d{0,4}))?(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*$/.exec(prefix);
  if (!match || Number(match[2]) > 65535) return;
  const labels = match[1]!.split(".");
  if (labels.length === 1 && !match[2]) return;
  if (labels.some(label => !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) return;
  return prefix + "/library/debian:trixie-slim";
}

export function launchScript(options: LaunchOptions, source: SiteSource, registry: string) {
  const { database, storage, system, target, network, environment } = options;
  if (system !== "linux" || (target !== "server" && !(target === "here" && environment === "docker"))) throw new Error("请在目标电脑上打开 Toonflow");
  if (source !== "local" && !Object.hasOwn(prefixes, source)) throw new Error("下载源无效");
  if (![database.name, storage.name].every(name => /^[a-z][a-zA-Z0-9]{0,95}$/.test(name))) throw new Error("驱动名称无效");
  const docker = environment === "docker";
  const baseImage = dockerBaseImage(docker ? registry : "");
  if (!baseImage) return;
  const lan = network === "lan";
  const args = `${lan ? "lan" : "internet"} ${database.name} ${storage.name}`;
  const script = `set -eu
umask 077
[ "$(uname -s)" = "Linux" ] || { echo "请在 Linux 主机上运行"; exit 1; }
case "$(uname -m)" in
  x86_64) arch=x64 ;;
  arm64|aarch64) arch=arm64 ;;
  *) echo "仅支持 x64 和 ARM64"; exit 1 ;;
esac
${linuxTools(docker, lan, source === "local")}
site="$HOME/toonflowSite"
mkdir -p "$site"
temp=$(mktemp -d "$site/installXXXXXXXX")
cleanup() {
  rm -f -- "$temp/checksum" "$temp/package"
  rmdir "$temp" 2>/dev/null || true
}
trap cleanup EXIT
${selectPackage(source)}
${verifyPackage(source)}
cleanup
trap - EXIT
${docker ? dockerScript(args, lan, database.external, source, baseImage) : `TOONFLOW_DATA_DIR="$site/data" TOONFLOW_SITE_SOURCE=${source} exec "$build/bun" --no-env-file "$build/server/startSite.js" ${args}`}`;
  // 保持标准输入连到终端，外部数据库和存储仍可逐项填写。
  return { file: "#!/usr/bin/env bash\n" + script + "\n", command: "bash -c '" + script.replaceAll("'", "'\\''") + "'" };
}
