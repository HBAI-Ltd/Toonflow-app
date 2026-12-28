# Toonflow OHOS

鸿蒙 HAP 通过 ArkTS、NAPI 和 `libtoonflowBunHost.so` 在应用进程内加载 `libbun.so`。与 Android、iOS 共用 `apps/mobile/src/server.ts` 和 Express，网页由 ArkWeb 打开。图片读写和缩放直接使用 `Bun.Image`。

## 运行时

使用 [springmin/bun 的 bun-v1.5.0-ohos](https://github.com/springmin/bun/releases/tag/bun-v1.5.0-ohos)，对应源码提交 `8b1ea36d799922a02ed4e5a8ee5f5abab35c1420`。在该源码目录应用 [springminEmbed.patch](springminEmbed.patch)。补丁将 OHOS ARM64 目标改为共享库，使用 `bunEmbedVersion()` 检查接口版本 1，`bunRun(argc, argv)` 只接受主线程以外的专用 pthread。普通脚本结束和 `process.exit` 只退出 Bun 线程，保留宿主的标准流、异常处理器和信号处置。JSC 禁用 JIT 和 WebAssembly 故障信号处理，并要求 GC 使用的 SIGPWR 空闲。

本机在 WSL Ubuntu 26.04 交叉编译，使用 OpenHarmony Native SDK 26.0.0.38、LLVM/LLD 23.1.8、Rust nightly-2026-11-14、Bun 1.5.0。按该标签指定的 WebKit 提交 `98ba5155977261a0fdb17431816ab17b7fff031b` 准备 JavaScriptCore、WTF、bmalloc 和源码自带的五个 WebKit 补丁，交叉编译 ICU4C 79.1 PIC 静态库。主机和目标编译器、头文件路径分开设置。

本次 SDK 缺少 `std::expected`，交叉编译使用 LLVM 23 libc++ 头文件和鸿蒙 `__n1` ABI、musl 配置。SDK 静态库中缺失的 `std::__n1::__hash_memory` 从 LLVM 23.1.8 的 `libcxx/src/functional.cpp` 编译为 ARM64 PIC 对象，归档为 `$base/cross/libcxx/lib/libcxxExtra.a`。启动对象、compiler-rt 及动态库取自 SDK。

在 springmin 源码目录执行以下命令。先设置 `base` 为交叉构建目录、`repo` 为 Toonflow 根目录，并准备好上面列出的依赖及 `BUN_TOOLCHAIN_LLVM`、`BUN_TOOLCHAIN_RUST`。

```sh
git apply "$repo/compat/ohos/springminEmbed.patch"
export GIT_SHA=8b1ea36d799922a02ed4e5a8ee5f5abab35c1420
export BUN_WEBKIT_PATH="$base/webkit" BUN_SYSTEM_ICU=1 BUN_ICU_ROOT="$base/icuBuild/target"
bun scripts/build.ts --os=ohos --arch=aarch64 --profile=release --lto=off --rust-lto=off --trimmable=off --debug-info=none --canary=off --webkit=local --ohos-sdk-root="$base/sdk" --ohos-sysroot="$base/sdk/native/sysroot" --ohos-cross-libs="$base/cross" --ohos-icu-dir="$base/icuBuild/target" --cache-dir="$base/cache" --build-dir="$base/out" --target=libbun.so -j10
mkdir -p "$repo/build/ohos/runtime"
llvm-strip --strip-debug --strip-unneeded -o "$repo/build/ohos/runtime/libbun.so" "$base/out/libbun.so"
```

## 构建 HAP

在 Windows 使用 DevEco Studio 26。生成工程最低 API 为 12、目标 API 为 26，支持 phone/tablet。仓库已安装依赖且准备好上述共享库后，在仓库根目录执行下列命令。

```powershell
$env:DEVECO_HOME = 'C:\Program Files\Huawei\DevEco Studio'
bun run --cwd compat/ohos setup
bun run --cwd compat/ohos typecheck
bun run --cwd compat/ohos build
```

`setup` 生成 Hvigor 工程，用 OHPM 链接 NAPI 类型。`build` 构建前后端和插件，通过 `apps/mobile/scripts/build.ts --ohos` 生成 `build/ohos/payload` 并打包。SDK 工程位于 `build/ohos/bunProject`，与旧工程分开。默认产物为 `build/ohos/toonflow-2.0.0-ohos-arm64-v8a-unsigned.hap`，文件名随版本变化。

| 变量 | 用途 |
| --- | --- |
| `DEVECO_HOME` | 包含 tools、sdk、jbr 的 DevEco Studio 目录 |
| `DEVECO_SDK_HOME` | SDK 根目录，默认 `DEVECO_HOME/sdk` |
| `ohosBunPath` | 覆盖默认的 `build/ohos/runtime/libbun.so` |
| `ohosArch` | 默认 `arm64-v8a`，补丁只针对 ARM64，x86_64 模拟器需另行移植 |
| `ohosSigningConfig` | 一个完整 DevEco signingConfigs 配置对象的 JSON 文件路径 |

构建时检查 ELF 架构、共享库类型、SONAME 和两个导出函数。直接改名的命令行程序无法通过检查。

## 签名和安装

真机安装需要覆盖目标设备的 HarmonyOS 签名证书与 profile。可先在 DevEco 打开生成工程，连接设备并使用 IDE 的签名配置。命令行构建时，将 DevEco `build-profile.json5` 中 `app.signingConfigs` 数组里的对应对象单独保存为 JSON，使用绝对证书/profile/keystore 路径。文件放在仓库忽略的 `build/ohos/signingConfig.json`，不要提交证书、密码或 profile。

```powershell
$env:ohosSigningConfig = (Resolve-Path build/ohos/signingConfig.json).Path
bun run --cwd compat/ohos build

$hdc = Join-Path $env:DEVECO_HOME 'sdk\default\openharmony\toolchains\hdc.exe'
& $hdc tconn 127.0.0.1:5557
& $hdc list targets
& $hdc -t 127.0.0.1:5557 shell param get const.product.cpu.abilist
& $hdc -t 127.0.0.1:5557 install -r (Resolve-Path build/ohos/toonflow-2.0.0-ohos-arm64-v8a-signed.hap).Path
& $hdc -t 127.0.0.1:5557 shell aa start -b com.toonflow.mobile -a entryAbility
& $hdc -t 127.0.0.1:5557 shell hilog -T ToonflowRuntime
```

设备地址、版本文件名按实际情况替换。Windows HDC 的本地文件参数使用 `Resolve-Path` 返回的绝对反斜杠路径。配置签名后输出 `-signed.hap`。未配置时仍可编译，但 `-unsigned.hap` 不代表可安装包。重新执行命令行 `build` 会重新生成工程配置，IDE 中的签名应按上述方式保存并传入。

## 行为与验证边界

- 程序更新使用 `filesDir/appNext → app` 与 `appPrevious` 回滚，数据单独存于 `filesDir/data`。覆盖安装替换程序资源，不覆盖设置和工作区。卸载会清除应用数据。
- 沿用移动端随机端口、一次启动令牌及 HttpOnly Cookie 鉴权。原生桥仅接受本机同源 `toonflow://save` 和重启请求，外部网页在系统浏览器打开。
- 每个本机页面的脚本执行前按需补齐 `Map.groupBy`、`URL.canParse`、`Promise.withResolvers`、`AbortSignal.any`，只注入当前随机端口的本机来源。首次进入网页仍执行原有浏览器能力预检。其余 ArkWeb 能力不满足要求时显示错误。OHOS 不含 Android GeckoView。
- 保留横屏、全屏、文件上传和系统文件保存。设备互联可手输配对码。相机授权和拍摄扫码尚未接入。
- 本地服务随 Ability 生命周期运行，没有后台长任务保证。`TOONFLOW_PLATFORM=ohos` 用于区分鸿蒙与 Linux 功能支持。外部 CLI、FFmpeg 和 MCP stdio 仍受手机应用执行权限限制。
- `host.js` 在专用线程保持一个 Bun 虚拟机。每次启动新建 Worker，通过进程内 socketpair 回传本机地址。退出时通知 Worker 停止任务和 HTTP 服务，最多等待 10 秒再请求终止 Worker。只有上一个 Worker 退出后才能重新启动。主虚拟机意外退出时需重新打开应用。
- 本机用户态 QEMU 可运行 ARM64 原生宿主和打包的服务。ArkTS 生命周期、ArkWeb、应用签名和实际设备文件权限仍需在鸿蒙系统上验证。
