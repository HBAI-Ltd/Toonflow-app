# Toonflow iOS

iOS 专属启动逻辑位于 [host.ts](host.ts)，[build.ts](build.ts) 为 One 准备单文件入口和随包资源。Android、鸿蒙和 iOS 共用 [Express 入口](../../apps/mobile/src/server.ts)和[资源构建逻辑](../../apps/mobile/scripts/payload.ts)。

## 构建

在仓库根目录执行以下命令。首次构建或网页、插件、技能有更新时，先运行 `bun run build:server`。

```sh
bun run --cwd compat/ios typecheck
bun run --cwd compat/ios build
```

每次构建只重建 `build/ios/one/`，其中包含 `main.jsbundle` 和 `payload/`。应用数据应放在该目录之外。

## 接入 One

- `main.jsbundle` 是 AOT 编译输入。将它和同级的 `payload/` 放进应用资源目录，在 Xcode 构建阶段使用 [One v0.1.4](https://github.com/onejs/bun-engine/releases/tag/v0.1.4) 配套的 macOS ARM64 编译器、框架及[对应的 embed.sh](https://github.com/onejs/one/blob/8ab8b4693fcf672598eeb44c0ea7c75aa9394e7e/packages/vxrn/ios/OneBunEngine/embed.sh)。脚本将编译结果链接到 `BunCompat.framework`。Windows 编译的可执行文件仅用于本机运行。
- iOS 宿主启动前设置 `TOONFLOW_PLATFORM=ios`、`TOONFLOW_MOBILE_RESOURCES`（随包的 `payload/` 绝对路径）和 `TOONFLOW_MOBILE_DATA_DIR`（沙箱内可写的绝对路径）。在专用后台线程调用 `bun_embed_create` 和 `bun_embed_run_entry`，通过宿主私有管道异步接收 `TOONFLOW_MOBILE_URL=`，不要记录含令牌的地址。入口会等待 HTTP 服务关闭，不能在主线程等入口返回后再打开页面。
- 该构建命令只准备入口和资源，不生成 IPA。One 真机配置关闭 JIT 和 WASM，当前范围为主进程中的 HTTP 与图片处理。依赖独立进程、动态加载外部模块或 WASM 的功能需要单独适配。
