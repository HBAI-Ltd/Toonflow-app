import { $ } from "bun";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync } from "@toonflow/file";
import { file, write } from "@toonflow/file/bun";
import { dirname, join, resolve } from "node:path";
import desktopConfig from "../../../electrobun.config";
import signWindows from "./signWindows";
import { writeInstallerLanguages } from "./installerLanguages";

if (process.platform !== "win32" || !["x64", "arm64"].includes(process.arch)) {
  throw new Error("NSIS 打包需要 Windows x64/arm64 环境。");
}

const projectDir = realpathSync(resolve(import.meta.dirname, "../../.."));
process.chdir(projectDir);
const nsisDir = resolve("build/desktop/nsis");
const artifactDir = resolve(desktopConfig.build.artifactFolder);
const installerName = `toonflow-${desktopConfig.app.version}${process.arch === "arm64" ? "-win-arm64" : ""}-Setup.exe`;
const outputFile = join(artifactDir, installerName);
const installerDir = resolve("apps/desktop/installer");
const appIcon = resolve("packages/assets/logo.ico");
const makensis = process.env.NSIS_PATH ?? "C:/Program Files (x86)/NSIS/makensis.exe";
const csc = join(process.env.WINDIR!, "Microsoft.NET/Framework64/v4.0.30319/csc.exe");
const helperPlatform = `/platform:${process.arch === "arm64" ? "anycpu" : "x64"}`;
const webViewDir = join(nsisDir, "webview2");
const bootstrapper = join(webViewDir, "MicrosoftEdgeWebview2Setup.exe");
const webViewChecker = join(webViewDir, "checkWebView2.exe");
const webViewSdkVersion = "1.0.4191.47";
// ACT: 静态库无法做 Authenticode 校验，改为固定 NuGet 包 SHA-256；升级 SDK 版本时必须同步更新。
const webViewSdkHash = "f492bbf547d0da329553b6727435b677579b1e9f91cc9e4a1ad029366d5f23d0";
const webViewSdkDir = join(nsisDir, `webViewSdk${webViewSdkVersion}`);
const runningChecker = join(nsisDir, "checkRunning.exe");
const assemblyInfo = resolve("build/desktop/protocol/assemblyInfo.cs");
const initializeInstallScript = join(nsisDir, "initializeInstall.js");
const quotePowerShell = (value: string) => `'${value.replaceAll("'", "''")}'`;
const manifest = await file(join(artifactDir, `stable-win-${process.arch}-update.json`)).json();
if (manifest.version !== desktopConfig.app.version || manifest.platform !== "win" || manifest.arch !== process.arch) {
  throw new Error("构建产物版本或架构不一致，请重新构建。");
}
const assemblySource = await file(assemblyInfo).text();
if (!["AssemblyVersion", "AssemblyFileVersion"].every(name => assemblySource.includes(`[assembly: ${name}("${manifest.version}.0")]`))
    || !assemblySource.includes(`[assembly: AssemblyInformationalVersion("${manifest.version}")]`)) {
  throw new Error("Windows 版本信息与更新归档不一致，请重新运行 package:desktop。");
}

mkdirSync(webViewDir, { recursive: true });
const stagingDir = mkdtempSync(join(nsisDir, "payload"));
const cacheDir = join(stagingDir, "self-extraction");
const tarFile = join(cacheDir, "app.tar");
const appDir = join(stagingDir, "app");
const helperDir = join(appDir, "Resources/app");
const runtimeDownloader = join(helperDir, "runtimeDownloader.exe");
const languagePicker = join(stagingDir, "languagePicker.exe");
const stagedOutputFile = join(stagingDir, installerName);
try {
  const { installerLanguages, pickerSource } = writeInstallerLanguages(stagingDir, makensis);
  // 在构建机上用本地编译的更新助手校验路径、成员类型及 UTF-8 文件名，安装时不再中转 TAR。
  const checksum = await file(join(artifactDir, `stable-win-${process.arch}-checksum.json`)).json();
  const archive = await file(join(artifactDir, manifest.artifact.file)).arrayBuffer();
  const tar = Bun.zstdDecompressSync(archive);
  if (checksum.hash !== manifest.hash || checksum.tarSize !== tar.byteLength
    || checksum.tarSha256 !== new Bun.CryptoHasher("sha256").update(tar).digest("hex")) {
    throw new Error("Windows 更新归档校验失败，请重新运行 package:desktop。");
  }
  mkdirSync(cacheDir);
  await write(tarFile, tar);
  await $`${resolve("build/desktop/protocol/updateHelper.exe")} --extract-install ${stagingDir} ${tarFile} --quiet`;
  const version = await file(join(appDir, "Resources/version.json")).json();
  if (version.hash !== manifest.hash || version.version !== manifest.version || version.identifier !== desktopConfig.app.identifier) {
    throw new Error("应用安装信息与更新归档不一致，请重新运行 package:desktop。");
  }
  // 完整更新归档保留 Bun。仅从 NSIS 的独立暂存目录移除这一份，安装时由下载器校验并复用缓存。
  const bin = join(appDir, "bin");
  const runtimes = readdirSync(appDir, { recursive: true, encoding: "utf8" }).filter(name => /(?:^|[\\/])bun\.exe$/i.test(name));
  if (runtimes.length !== 1 || runtimes[0] !== join("bin", "bun.exe")) {
    throw new Error("SDK 更新归档必须包含且仅包含一份目标 Bun，请重新运行 package:desktop。");
  }
  rmSync(join(bin, "bun.exe"));
  const vcRuntimeFiles = ["msvcp140.dll", "msvcp140_1.dll", "vcruntime140.dll", "vcruntime140_1.dll"];
  if (!vcRuntimeFiles.every(name => existsSync(join(bin, name)))) {
    throw new Error("更新归档缺少 VC++ 运行库，请安装 Visual Studio C++ 生成工具后重新运行 package:desktop。");
  }
  const helpers = ["startupLauncher.exe", "protocolLauncher.exe", "saveFileDialog.exe", "updateHelper.exe", "runtimeDownloader.exe"];
  await $`powershell.exe -NoProfile -NonInteractive -Command ${`
$ErrorActionPreference = 'Stop'
Import-Module "$PSHOME/Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1"
foreach ($path in @(${helpers.map(name => quotePowerShell(join(helperDir, name))).join(", ")})) {
  $info = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($path)
  if ($info.ProductVersion -ne ${quotePowerShell(manifest.version)} -or [Version]$info.FileVersion -ne [Version]${quotePowerShell(`${manifest.version}.0`)}) {
    throw "Archived helper version mismatch; rebuild with package:desktop: $path"
  }
  if (${process.env.windowsSigningThumbprint === undefined ? "$false" : "$true"}) {
    $signature = Get-AuthenticodeSignature -LiteralPath $path
    if ($signature.Status -ne 'Valid' -or !$signature.TimeStamperCertificate -or $signature.SignerCertificate.Thumbprint -ne ${quotePowerShell(process.env.windowsSigningThumbprint?.trim() ?? "")}) {
      throw "Archived helper signature mismatch; rebuild with package:desktop: $path"
    }
  }
}`}`;
  // ACT: 安装脚本在临时目录执行，先打包文件层依赖，避免依赖开发目录的 node_modules。
  const initializeInstallBuild = await Bun.build({
    entrypoints: [join(installerDir, "initializeInstall.ts")],
    outdir: nsisDir,
    target: "bun",
    minify: true,
  });
  if (!initializeInstallBuild.success) throw new AggregateError(initializeInstallBuild.logs, "安装初始化脚本构建失败。");

  // 实际启动检测按目标架构原生编译，静态链接微软 SDK 的 Loader，不依赖 .NET 运行时。
  const sdkInclude = join(webViewSdkDir, "build/native/include");
  const sdkLoader = join(webViewSdkDir, `build/native/${process.arch}/WebView2LoaderStatic.lib`);
  const sdkLicense = join(webViewSdkDir, "LICENSE.txt");
  const sdkNotice = join(webViewSdkDir, "NOTICE.txt");
  if (![join(sdkInclude, "WebView2.h"), sdkLoader, sdkLicense, sdkNotice].every(existsSync)) {
    mkdirSync(webViewSdkDir, { recursive: true });
    const sdkArchive = join(webViewSdkDir, "webViewSdk.nupkg");
    try {
      await $`curl.exe --fail --location --max-time 120 --output ${sdkArchive} https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/${webViewSdkVersion}/microsoft.web.webview2.${webViewSdkVersion}.nupkg`;
      const sdkHash = new Bun.CryptoHasher("sha256").update(await file(sdkArchive).arrayBuffer()).digest("hex");
      if (sdkHash !== webViewSdkHash) throw new Error(`WebView2 SDK 包哈希不一致，已拒绝使用：${sdkHash}`);
      await $`tar.exe -xf ${sdkArchive} -C ${webViewSdkDir} build/native/include/WebView2.h build/native/x64/WebView2LoaderStatic.lib build/native/arm64/WebView2LoaderStatic.lib LICENSE.txt NOTICE.txt`;
    } catch (error) {
      rmSync(sdkLoader, { force: true });
      throw error;
    } finally {
      rmSync(sdkArchive, { force: true });
    }
  }
  copyFileSync(sdkLicense, join(webViewDir, "webView2SdkLicense.txt"));
  copyFileSync(sdkNotice, join(webViewDir, "webView2SdkNotice.txt"));
  const vswhere = join(process.env["ProgramFiles(x86)"]!, "Microsoft Visual Studio/Installer/vswhere.exe");
  const vcComponent = `Microsoft.VisualStudio.Component.VC.Tools.${process.arch === "arm64" ? "ARM64" : "x86.x64"}`;
  const vsPath = existsSync(vswhere)
    ? (await $`${vswhere} -latest -products ${"*"} -requires ${vcComponent} -property installationPath`.quiet()).stdout.toString().trim()
    : "";
  const vcvars = join(vsPath, "VC/Auxiliary/Build/vcvarsall.bat");
  if (!vsPath || !existsSync(vcvars)) throw new Error(`缺少 Visual Studio C++ 生成工具（${vcComponent}），无法编译 WebView2 检测程序。`);
  // ACT: 经 .cmd 文件调用 vcvarsall 取得编译环境，避免命令行引号被 cmd 与进程参数规则二次解析。
  const vcvarsScript = join(stagingDir, "vcvars.cmd");
  await write(vcvarsScript, `@call "${vcvars}" ${process.arch} >nul || exit /b 1\r\n@set\r\n`);
  const { stdout: vcvarsOutput } = await $`cmd.exe /d /c ${vcvarsScript}`.quiet();
  const msvcEnv = Object.fromEntries(vcvarsOutput.toString().split(/\r?\n/).flatMap(line => {
    const match = /^([^=]+)=(.*)$/.exec(line);
    return match ? [[match[1], match[2]]] : [];
  }));
  const cl = Bun.which("cl.exe", { PATH: msvcEnv.Path ?? msvcEnv.PATH ?? "" });
  if (!cl) throw new Error("vcvarsall 未提供 cl.exe，无法编译 WebView2 检测程序。");
  await $`${cl} /nologo /std:c++17 /EHsc /O1 /MT /W4 /utf-8 /DUNICODE /D_UNICODE /I${sdkInclude} /Fe${webViewChecker} ${join(installerDir, "checkWebView2.cpp")} /link /MANIFEST:EMBED ${sdkLoader} version.lib ole32.lib user32.lib advapi32.lib shell32.lib shlwapi.lib wintrust.lib crypt32.lib`
    .env(msvcEnv)
    .cwd(stagingDir);
  await $`${csc} /nologo /target:exe ${helperPlatform} /optimize+ /out:${runningChecker} ${assemblyInfo} ${join(installerDir, "checkRunning.cs")}`;
  // 语言选择先于架构提示，使用 AnyCPU 以便不匹配的系统也能读到提示。
  await $`${csc} /nologo /codepage:65001 /target:winexe /platform:anycpu /optimize+ /win32icon:${appIcon} /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /out:${languagePicker} ${assemblyInfo} ${pickerSource} ${join(installerDir, "languagePicker.cs")}`;
  await signWindows([webViewChecker, runningChecker, languagePicker]);
  // ACT: 每次打包刷新微软引导器，验签通过后才替换旧文件，避免长期沿用旧版组件。
  // ACT: 官方短链不可达时，可显式传入它当前重定向的微软 CDN 地址；不关闭 TLS 或复用旧缓存。
  let bootstrapperUrl = new URL(process.env.webView2BootstrapperUrl || "https://go.microsoft.com/fwlink/p/?LinkId=2124703");
  const temporary = `${bootstrapper}.tmp.exe`;
  try {
    const signal = AbortSignal.timeout(120000);
    for (let redirects = 0; ; redirects++) {
      if (bootstrapperUrl.protocol !== "https:" || bootstrapperUrl.username || bootstrapperUrl.password ||
        !["go.microsoft.com", "msedge.sf.dl.delivery.mp.microsoft.com"].includes(bootstrapperUrl.hostname)) {
        throw new Error("WebView2 引导器下载地址必须是微软官方 HTTPS 短链或 CDN 地址。");
      }
      const response = await fetch(bootstrapperUrl, { signal, redirect: "manual" });
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel();
        const location = response.headers.get("location");
        if (!location || redirects >= 5) throw new Error("WebView2 引导器下载重定向无效或次数过多。");
        bootstrapperUrl = new URL(location, bootstrapperUrl);
        continue;
      }
      if (!response.ok) throw new Error(`WebView2 引导器下载失败：HTTP ${response.status}`);
      if (!response.body) throw new Error("WebView2 引导器下载内容为空。");
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.byteLength;
        if (size > 16 * 1024 * 1024) throw new Error("WebView2 引导器超过 16 MiB 下载上限。");
        chunks.push(chunk);
      }
      if (!size) throw new Error("WebView2 引导器下载内容为空。");
      await write(temporary, Buffer.concat(chunks, size));
      break;
    }
    await $`powershell.exe -NoProfile -NonInteractive -Command ${`
  $ErrorActionPreference = 'Stop'
  Import-Module "$PSHOME/Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1"
  $signature = Get-AuthenticodeSignature -LiteralPath ${quotePowerShell(temporary)}
  if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') {
    throw "Microsoft signature verification failed: WebView2 bootstrapper"
  }`}`;
    renameSync(temporary, bootstrapper);
  } finally {
    rmSync(temporary, { force: true });
  }

  const signingArgs = process.env.windowsSigningThumbprint?.trim()
    ? [`/DwindowsSignCommand="${process.execPath}" "${join(import.meta.dirname, "signWindows.ts")}"`]
    : [];
  await $`${makensis} /INPUTCHARSET UTF8 ${signingArgs} /DinstallerLanguages=${installerLanguages} /DlanguagePicker=${languagePicker} /DruntimeVersion=${desktopConfig.build.bun.version} /DwebView2Dir=${webViewDir} /DrunningChecker=${runningChecker} /DruntimeDownloader=${runtimeDownloader} /DappIcon=${appIcon} /DappVersion=${
    desktopConfig.app.version
  } /DappArch=${process.arch} /DappIdentifier=${desktopConfig.app.identifier} /DappDir=${appDir} /DappHash=${manifest.hash} /DoutputFile=${stagedOutputFile} /DinitializeInstallScript=${initializeInstallScript} ${join(installerDir, "installer.nsi")}`;
  await signWindows([stagedOutputFile]);
  renameSync(stagedOutputFile, outputFile);
  console.log(`NSIS 安装包：${outputFile}`);
} finally {
  if (dirname(realpathSync(stagingDir)) !== realpathSync(nsisDir)) throw new Error("拒绝清理暂存目录以外的路径。");
  rmSync(stagingDir, { recursive: true });
}
