# Task 11：生产环境部署与上线准备

- **Status**: `completed`（上线准备与本地生产构建验证完成；2027-01-02 补充本机便携 FFmpeg 成片合成验证；发布候选与文档提交已推送 fork 并创建 PR #2–#12，均已 Squash 合并（PR #5 合并提交 `cf684d89`、PR #6 合并提交 `3c409cde`、PR #7 合并提交 `8a8a259f`、PR #8 合并提交 `c511de78`、PR #9 合并提交 `7d9dc2d0`、PR #10 合并提交 `ae3f6ec7`、PR #11 合并提交 `94cc6cb8`、PR #12 合并提交 `eed63631`、PR #13 合并提交 `e9643dcc`）；2027-01-02 补充发布包卫生检查、备份/恢复启动演练（见 1.5）、三浏览器恢复副本 UI 验证（见 1.6）、F-8 WebKit 工作区加载修复回归（见 1.7）、WebKit 真实会话消息态三浏览器回归（见 1.8）与发布候选文档/PR 收口（见 1.9）；Docker 镜像构建仍受宿主机固件虚拟化未启用阻塞；未执行上游推送、外部生产部署或 Docker 镜像构建）
- **执行日期**: 2027-01-01
- **适用版本**: 当前工作区代码与 `build/server` 独立构建产物

## 1. 本轮已完成并验证

### 1.1 独立生产构建

- 命令：`bun run build:server`（根目录），退出码 **0**。
- 产物目录：`build/`，总大小约 288 MB，包含：
  - `build/nodes/*.umd.js`（10 个内置节点）
  - `build/tools/*.tool.js`（默认工具）
  - `build/ext/*.ext.js`（扩展）
  - `build/web/index.html` 与前端静态资源
  - `build/server/index.js`、`ffmpegWorker.js`、`sandboxProcess.js`
  - `build/mcp/`、`build/skills/`
- 固定版本重建（2027-01-02）：通过 npm registry 下载 `@oven/bun-windows-x64@1.4.3` 解压到独立临时目录（`bun --version` 输出 `1.4.3`），将其置于 `PATH` 最前覆盖本机全局 Bun `1.4.5`，使根脚本及子构建脚本（`bun scripts/build.ts`、`bun -e`、`bun --bun vite build` 等）全部由 `1.4.3` 执行；执行 `bun run build:server` 退出码 **0**，构建时间约 2027-01-02 00:58–01:08（本地时间）。
- 发布候选构建标识：基于提交 `1b18baeb8765687cd48059face9aa037de5949dd` 加未提交工作区改动；产物约 288 MB，`build/nodes` 10 个、`build/tools` 12 个、`build/ext` 5 个、`build/skills` 34 个文件、`build/mcp`（`index.js`、`stdio.js`）、`build/web/index.html`、`build/server/index.js`（33,267,812 字节）均于本次重建生成。
- 发布候选提交与 PR（2027-01-02）：本次产物与 `deployment.md`、`tasks.md` 记录提交为 `02d4bb415cd62e9928efda4f993887f8bea6a294`（`build: 固定 Bun 1.4.3 重建发布候选产物并记录`，1876 个文件，含 `build/nodes`、`tools`、`ext`、`web`、`server`、`mcp`、`skills`，不含 `build/web.prev-20261201`、`build/verify_web` 及前序未提交改动）；已推送至 fork `https://github.com/Qq765819273/MDMJ-app.git` 分支 `rc/bun-1.4.3-20270102`，并推送 `rc-base`（指向 `1b18bae`）作为 PR base；PR #2：`https://github.com/Qq765819273/MDMJ-app/pull/2`（状态 Merged，2027-01-02T01:04:23Z 以 Squash and merge 合并，合并提交 `32a0bfdc770091e803312b180334741d92765abc`，原 2 个提交 / 1876 个文件，方向 `rc/bun-1.4.3-20270102` → `rc-base`；`rc-base` 已指向合并提交 `32a0bfdc`），已在 Chromium 打开并验证页面显示（Open 与合并后 `#2 Merged`）。后续 `81a710e0`（docs 同步）及拆分提交 `5ecbaf47`（docs）、`c2da0f7f`（test）、`29a8b2be`（feat）推送至同一 fork 分支并创建 PR #3：`https://github.com/Qq765819273/MDMJ-app/pull/3`（`rc/bun-1.4.3-20270102` → `rc-base`，状态 Merged，2027-01-02T03:46:22Z 以 Squash and merge 合并，合并提交 `3094f0ba214c29cc60deaededb52f1f1d912cbe2`，7 个提交 / 352 个文件，+28,990/-2,127；初次检查因 `deployment.md`、`tasks.md` add/add 冲突为 `mergeable dirty`，本地合并 `rc-base`（`32a0bfdc`）并保留本地最新文档版本（merge 提交 `b1a68514`）后推送，复查 `mergeable clean`；Chromium 验证页面显示 `#3 Open` 与合并后 `#3 Merged`，无 `pageerror`；无 CI 检查与审阅记录）。后续 `49ef0f1b`（PR #3 记录文档）推送同一分支并创建 PR #4：`https://github.com/Qq765819273/MDMJ-app/pull/4`（`rc/bun-1.4.3-20270102` → `rc-base`，标题 `docs: 补充 PR #3 合并状态记录`，状态 Merged，2027-01-02T05:17:23Z 以 Squash and merge 合并，合并提交 `e1adefdc00e1fb3c905dfbc0f347d704f26382cc`，9 个提交 / 2 个文件，+5/-4；初次检查因 `deployment.md`、`tasks.md` content 冲突为 `mergeable dirty`，本地合并 `rc-base`（`3094f0ba`）并保留本地最新文档版本（merge 提交 `feccbe99`）后推送，复查 `mergeable clean`；Chromium 验证页面显示 `#4 Open` 与合并后 `#4 Merged`，无 `pageerror`；无 CI 检查与审阅记录）。后续 `0770fceb`（docs: 记录 WSL 更新、便携 FFmpeg 成片合成验证与 Docker 阻塞根因）在本地提交（2 文件，+20/-9）；因 `github.com:443` 直连超时（DNS 解析 `20.205.243.166`，连接失败），改用 `api.github.com` 推送至 fork 分支 `rc/bun-1.4.3-20270102`：两个 blob 与本地一致、tree `9b37f714b0e72e535b008f4db7dd85608a05d44a` 与本地一致，远程提交 `a414f63de1165a8f9c8fefb21057c727cd07bb1d`；创建 PR #5：`https://github.com/Qq765819273/MDMJ-app/pull/5`（`rc/bun-1.4.3-20270102` → `rc-base`，标题 `docs: 记录 WSL 更新、便携 FFmpeg 成片合成验证与 Docker 阻塞根因`），初次检查因与 `rc-base`（`e1adefdc`）的 `deployment.md`、`tasks.md` content 冲突为 `mergeable dirty`；比对文件树（4642 个文件，仅两个文档不同）后创建合并提交 `c1887ba3b7714d681b8681e1a8557f729522efcb`（父提交 `a414f63d` 与 `e1adefdc`，保留本地最新文档版本）并更新分支 ref，复查 `mergeable clean`（12 提交 / 2 文件 / +23 -11）；2027-01-02T06:11:23Z 以 Squash and merge 合并，合并提交 `cf684d89c2cfc99dcf1801530e837e2cf63664f3`，`rc-base` 已指向该合并提交，分支 `rc/bun-1.4.3-20270102` 指向 `c1887ba3`；本地 master 为 `0770fceb`，与远程分支内容树一致；无 CI 检查与审阅记录，因 `github.com` 直连不可用未做 Chromium 页面验证。后续 `0221efc8`（docs: 补充 PR #5 合并状态记录，2 文件，+7/-6）rebase 至 fork 分支 head `c1887ba3` 后为 `ca4a25be` 并推送（`c1887ba3..ca4a25be`，`github.com` 已恢复可达）；创建 PR #6：`https://github.com/Qq765819273/MDMJ-app/pull/6`（`rc/bun-1.4.3-20270102` → `rc-base`，标题 `docs: 补充 PR #5 合并状态记录`），初次检查因与 `rc-base`（`cf684d89`）的 `deployment.md`、`tasks.md` content 冲突为 `mergeable dirty`；核对 `rc-base` 与分支 `c1887ba3` 的 tree 完全一致（`9b37f714`）后创建合并提交 `2b3a070b1239e5f31b88327ee2f6b3ede5dd5fca`（`git merge --no-ff -s ours`，保留最新文档版本，父提交 `ca4a25be` 与 `cf684d89`）并推送（`ca4a25be..2b3a070b`），复查 `mergeable clean`（14 提交 / 2 文件 / +7 -6）；2027-01-02T06:15:16Z 以 Squash and merge 合并，合并提交 `3c409cde94ac84a394bd5531a43a1c07869d4235`，`rc-base` 已指向该合并提交，分支 `rc/bun-1.4.3-20270102` 指向 `2b3a070b`；本地 master 为 `2b3a070b`，与远程分支一致；无 CI 检查与审阅记录。后续 `58d22b7a`（docs: 补充 PR #6 合并状态记录，2 文件，+7/-6）推送至 fork 分支 `rc/bun-1.4.3-20270102`（`2b3a070b..58d22b7a`）并创建 PR #7：`https://github.com/Qq765819273/MDMJ-app/pull/7`（`rc/bun-1.4.3-20270102` → `rc-base`，标题 `docs: 补充 PR #6 合并状态记录`），初次检查因与 `rc-base`（`3c409cde`）的 `deployment.md`、`tasks.md` content 冲突为 `mergeable dirty`；核对 tree 后以 `git merge --no-ff -s ours` 创建合并提交 `82b559fb45c89a85a9273f42483745894df83cc4`（父提交 `58d22b7a` 与 `3c409cde`，保留本地最新文档版本）并推送（`58d22b7a..82b559fb`），复查 `mergeable clean`（16 提交 / 2 文件 / +7 -6）；2027-01-02T06:19:23Z 以 Squash and merge 合并，合并提交 `8a8a259f19f280b62da31fa30e16491fa70c2a56`，`rc-base` 已指向该合并提交，分支 `rc/bun-1.4.3-20270102` 指向 `82b559fb`；本地 master 为 `82b559fb`，与远程分支一致；无 CI 检查与审阅记录。后续 `45536361`（docs: 补充 PR #7 合并状态记录，2 文件，+7/-6）推送至 fork 分支 `rc/bun-1.4.3-20270102`（`82b559fb..45536361`）并创建 PR #8：`https://github.com/Qq765819273/MDMJ-app/pull/8`（`rc/bun-1.4.3-20270102` → `rc-base`，标题 `docs: 补充 PR #7 合并状态记录`），初次检查因与 `rc-base`（`8a8a259f`）的 `deployment.md`、`tasks.md` content 冲突为 `mergeable dirty`；核对 `rc-base` tree（`174a3445`）与 `82b559fb` tree 一致后以 `git merge --no-ff -s ours` 创建合并提交 `dfca2eb88e3dbe9f3886d9679c70486601719aaf`（父提交 `45536361` 与 `8a8a259f`，保留本地最新文档版本）并推送（`45536361..dfca2eb8`），复查 `mergeable clean`（18 提交 / 2 文件 / +7 -6）；2027-01-02T06:25:47Z 以 Squash and merge 合并，合并提交 `c511de78e49724b075dcdbf41d06486a382484d4`，`rc-base` 已指向该合并提交，分支 `rc/bun-1.4.3-20270102` 指向 `dfca2eb8`；本地 master 为 `dfca2eb8`，与远程分支一致；无 CI 检查与审阅记录。后续 `704e6bfd`（docs: 收口上线前本地检查并补充 PR #8 合并记录，2 文件，+45/-13）推送至 fork 分支 `rc/bun-1.4.3-20270102`（`dfca2eb8..704e6bfd`）并创建 PR #9：`https://github.com/Qq765819273/MDMJ-app/pull/9`（`rc/bun-1.4.3-20270102` → `rc-base`，标题 `docs: 收口上线前本地检查并补充 PR #8 合并记录`），初次检查因与 `rc-base`（`c511de78`）的 `deployment.md`、`tasks.md` content 冲突为 `mergeable dirty`；核对 `rc-base` tree（`78d64673`）与 `45536361`/`dfca2eb8` tree 一致后以 `git merge --no-ff -s ours` 创建合并提交 `c74e910e1c2b97f157d280ae4e1fb883e1b50af9`（父提交 `704e6bfd` 与 `c511de78`，保留本地最新文档版本）并推送（`704e6bfd..c74e910e`），复查 `mergeable clean`（20 提交 / 2 文件 / +45 -13）；2027-01-02T06:40:10Z 以 Squash and merge 合并，合并提交 `7d9dc2d03d609606617247221abeafa91b388d74`，`rc-base` 已指向该合并提交，分支 `rc/bun-1.4.3-20270102` 指向 `c74e910e`；本地 master 为 `c74e910e`，与远程分支一致；无 CI 检查与审阅记录。后续 `cd9194b2`（docs: 记录多浏览器恢复副本验证并补充 PR #9 合并状态，3 文件，+57/-9）推送至 fork 分支 `rc/bun-1.4.3-20270102`（`c74e910e..cd9194b2`）并创建 PR #10：`https://github.com/Qq765819273/MDMJ-app/pull/10`（`rc/bun-1.4.3-20270102` → `rc-base`，标题 `docs: 记录多浏览器恢复副本验证并补充 PR #9 合并状态`），初次检查因与 `rc-base`（`7d9dc2d0`）的 `deployment.md`、`tasks.md`、`review.md` content 冲突为 `mergeable dirty`；核对 `rc-base` tree（`fbc12292`）与 `c74e910e` tree 一致后以 `git merge --no-ff -s ours` 创建合并提交 `7910102d27225f191783ad8777ed886a5b6550e1`（父提交 `cd9194b2` 与 `7d9dc2d0`，保留本地最新文档版本）并推送（`cd9194b2..7910102d`），复查 `mergeable clean`（22 提交 / 3 文件 / +57 -9）；2027-01-02T07:03:31Z 以 Squash and merge 合并，合并提交 `ae3f6ec70f08043886790bf9ab93cf97d60812ea`，`rc-base` 已指向该合并提交，分支 `rc/bun-1.4.3-20270102` 指向 `7910102d`；本地 master 为 `7910102d`，与远程分支一致；无 CI 检查与审阅记录。后续 `8c177efc`（perf: F-8 WebKit 工作区加载修复）、`01004246`（build: 重建发布候选前端产物）、`1f9a03f0`（docs: 记录 F-8 修复与三浏览器回归并补充 PR #10 合并状态）推送至 fork 分支 `rc/bun-1.4.3-20270102` 并创建 PR #11：`https://github.com/Qq765819273/MDMJ-app/pull/11`（`rc/bun-1.4.3-20270102` → `rc-base`，标题 `perf: 修复 F-8 WebKit 工作区面板持续加载并重建产物`），初次检查与 `rc-base`（`ae3f6ec7`）的文档 content 冲突为 `mergeable dirty`；核对 `rc-base` tree 后以 `git merge --no-ff -s ours` 创建合并提交 `abf5d49d4e5a712b1df968c1e41c821192c9ac0c`（父提交 `1f9a03f0` 与 `ae3f6ec7`，保留本地最新文档版本）并推送，复查 `mergeable clean`（26 提交 / 251 文件 / +726 -26273）；2027-01-02T07:36:39Z 以 Squash and merge 合并，合并提交 `94cc6cb81ed84013f9ba3c94a097dd15bf3f20dc`，`rc-base` 已指向该合并提交，本地 master 为 `abf5d49d`，与远程分支一致；无 CI 检查与审阅记录。后续 `cb3040ba`（docs: 记录 WebKit 真实会话消息态回归并补充 PR #11 合并状态）推送至 fork 分支 `rc/bun-1.4.3-20270102` 并创建 PR #12：`https://github.com/Qq765819273/MDMJ-app/pull/12`（`rc/bun-1.4.3-20270102` → `rc-base`，标题 `docs: 记录 WebKit 真实会话消息态回归并补充 PR #11 合并状态`），初次检查与 `rc-base`（`94cc6cb8`）的 `deployment.md`、`review.md`、`tasks.md` content 冲突为 `mergeable dirty`；核对 `rc-base` tree（`8a6a602c`）与 `abf5d49d` tree 一致后以 `git merge --no-ff -s ours` 创建合并提交 `0ce7083e`（父提交 `cb3040ba` 与 `94cc6cb8`，保留本地最新文档版本）并推送，复查 `mergeable clean`（28 提交 / 3 文件 / +56 -6）；2027-01-02T08:16:25Z 以 Squash and merge 合并，合并提交 `eed63631f91052841f1849972d43a5b5a2916be2`，`rc-base` 已指向该合并提交，本地 master 为 `0ce7083e`，与远程分支一致；无 CI 检查与审阅记录。后续 `38da016c`（docs: 补充 PR #12 合并状态记录）推送至 fork 分支 `rc/bun-1.4.3-20270102` 并创建 PR #13：`https://github.com/Qq765819273/MDMJ-app/pull/13`（`rc/bun-1.4.3-20270102` → `rc-base`，标题 `docs: 补充 PR #12 合并状态记录`），初次检查与 `rc-base`（`eed63631`）的 `deployment.md`、`review.md`、`tasks.md` content 冲突为 `mergeable dirty`；核对 `rc-base` tree（`cba54cc7`）与 `eed63631` tree 一致后以 `git merge --no-ff -s ours` 创建合并提交 `34c1d4ae`（父提交 `38da016c` 与 `eed63631`，保留本地最新文档版本）并推送，复查 `mergeable clean`（30 提交 / 3 文件 / +7 -6）；2027-01-02T09:30:11Z 以 Squash and merge 合并，合并提交 `e9643dcc13a413e3ec95f6e07fa7f4412bed6140`，`rc-base` 已指向该合并提交，本地 master 为 `34c1d4ae`，与远程分支一致；无 CI 检查与审阅记录。未推送上游 `HBAI-Ltd/Toonflow-app`（当前凭据账号无写权限，403）。
- 环境说明：本机全局 Bun 仍为 `1.4.5`；发布运行请使用与构建一致的 Bun `1.4.3`（Docker 镜像 `oven/bun:1.4.3`），避免运行时版本差异。

### 1.2 独立服务隔离冒烟

- 命令：`NODE_ENV=production TOONFLOW_SERVER_PORT=3210 TOONFLOW_DATA_DIR=<临时隔离目录> bun build/server/index.js`。
- 结果：
  - 启动成功，日志显示生产单端口访问入口；启动耗时约 2.8 秒。
  - `GET /` 返回 200，HTML 大小 2341 字节，包含前端入口。
  - `GET /api/settings/get`（带 `x-toonflow-workspace: 1` 与同源 `origin`）返回 200，读取到隔离项目配置。
  - 浏览器冒烟：首页项目页显示 1 个隔离项目，可进入工作区并打开资产库面板，整页横向溢出 0，无 `pageerror`。
- 真实 `3000` 服务全程保持运行（HTTP 200），未被停止或替换；隔离服务验证后已停止，临时目录已清理。
- 固定 `1.4.3` 重建后复验（2027-01-02）：使用 Bun `1.4.3` 运行重建后的 `build/server/index.js`（隔离端口 `3210`、临时数据目录及 `data/workspaces/rc143Smoke` 空项目种子），启动耗时约 1.5–2.4 秒；`GET /` 返回 200（2341 字节，含前端入口与标题）；`GET /api/settings/get` 返回 200 且读取到隔离项目 `rc143Smoke`、`multiTenantEnabled: false`；Chromium 1280×800 走通首页 → 稍后配置 → 打开 `rc143Smoke` → 工作区 → 资产库面板（显示“登记资产”），整页横向溢出 0，无 `pageerror`；空项目下 `business` 列表与 `worldState.json` 404 属种子项目无产物，外部资源请求超时与本地构建无关；验证后隔离服务停止、临时目录清理，真实 `3000` 服务保持 HTTP 200。

### 1.3 部署配置静态检查

- `Dockerfile`：基于 `oven/bun:1.4.3`，安装 `ca-certificates` 与 `ffmpeg`，执行 `bun install --frozen-lockfile` 与 `bun run build:server`，设置 `NODE_ENV=production`、`TOONFLOW_DATA_DIR=/app/data`，以 `bun` 用户运行并暴露 `3000`。
- `compose.yaml`：仅将 `127.0.0.1:3000:3000` 映射到宿主机回环地址，数据持久化到 `toonflowData:/app/data`，`restart: unless-stopped`、`init: true`。
- `.dockerignore`：本轮补充忽略 `.git`，避免把版本历史带入生产镜像；既有规则已忽略 `node_modules`、`dist`、`build`、`data`、`work`、`backup`、`.env*`、日志与证书私钥文件。
- **Docker 配置解析通过**：`docker compose config` 退出码 0，解析结果确认服务 `toonflow` 仅绑定 `127.0.0.1:3000`、挂载 `toonflowData:/app/data`、`restart: unless-stopped`、`init: true`，构建上下文与 Dockerfile 指向正确。
- **Docker 镜像构建/容器运行阻塞（未执行）**：
  - Docker CLI 29.8.2 与 Docker Desktop 4.95.0 已安装，但 `com.docker.service` 为 Stopped/Manual；当前终端无权限启动服务（无法打开服务句柄）。
  - 启动 Docker Desktop 后后端日志显示 `wsl.exe --version failed`、`engine linux/wsl failed to start: checking preconditions: WSL update required`，引擎不可用；`docker buildx build --call=check .` 因无法连接 `npipe:////./pipe/dockerDesktopLinuxEngine` 失败。
  - 已关闭本次尝试启动的 Docker Desktop 相关进程，未修改系统服务/WSL 配置。
  - 2027-01-02 复查：执行 `wsl --update` 成功（WSL 3.0.1.0、内核 6.18.40.1-1、默认版本 2）；再次启动 Docker Desktop 后，WSL2 创建发行版报 `Wsl/Service/RegisterDistro/CreateVm/HCS/HCS_E_HYPERV_NOT_INSTALLED`；系统状态为 `VirtualMachinePlatform`、`Microsoft-Hyper-V-All` 已启用，`HypervisorPlatform` 未启用，`VirtualizationFirmwareEnabled=False`、`HypervisorPresent=False`，即 CPU 硬件虚拟化在固件（BIOS/UEFI）未启用。解除条件：在 BIOS/UEFI 启用 VT-x/AMD-V 等虚拟化选项并重启（或改用已运行 Docker Linux 引擎的主机），确认 `docker info` 返回 ServerVersion 后执行：
    ```sh
    docker build -t toonflow:verify .
    docker run --rm -d --name toonflow-smoke -p 127.0.0.1:3210:3000 toonflow:verify
    curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3210/
    docker rm -f toonflow-smoke
    ```
  - 容器冒烟需额外验证 `GET /`、`GET /api/settings/get`、`data` 卷写入持久化，以及容器内 `ffmpeg -version`；验证后只删除本次创建的测试容器/镜像，不删除任何生产数据或卷。

### 1.4 本机便携 FFmpeg 成片合成验证（2027-01-02）

- 便携程序：从 gyan.dev 下载 `ffmpeg-release-essentials.zip`（119,467,219 字节）解压到临时目录，`ffmpeg -version` 为 `ffmpeg version 9.1-essentials_build-www.gyan.dev`，具备 `libx264`、`aac` 编码器与 `drawtext`、`subtitles`（libass）、`concat`、`overlay` 滤镜。
- 隔离环境：临时数据目录 + 端口 `3210` + 固定 Bun `1.4.3` 运行 `build/server/index.js`；将便携 `ffmpeg.exe`、`ffprobe.exe` 复制到 `<TOONFLOW_DATA_DIR>/ffmpeg/win32-x64/`；测试工作区 `ffmpegSmoke` 含 2 个 2 秒测试镜头（`testsrc`/`testsrc2`，320×240 30fps）与 2 秒 `aac` BGM，`worldState.json` 为 v2 最小结构。
- 工具检测：`GET /api/ffmpeg/status` 返回 `ffmpeg`、`ffprobe` 均为 `origin: "download"`、版本 `9.1-essentials_build-www.gyan.dev`、`error: null`，`supported: true`。
- 成片合成：`POST /api/pipeline/export`（`format: "video"`、`bgmPath: "assets/bgm.m4a"`、`bgmVolume: 0.3`，不启用 TTS）返回 HTTP 200，耗时 26.68 秒；结果 `videoPath: output/成片-1798869560636.mp4`、`durationMs: 4000`、`width: 1080`、`height: 1920`、`fps: 30`、`shotCount: 2`、`subtitlePath: output/subtitles-1798869560636.srt`、`subtitleCount: 2`、`aigcLabel: true`、`bgmPath: assets/bgm.m4a`、`ttsCount: 0`、`narrationTtsCount: 0`、`warnings: []`。
- 产物校验：`ffprobe` 显示输出为 `h264` 1080×1920 30fps 4.0 秒 + `aac` 44.1kHz 4.0 秒，624,768 字节；SRT 两条字幕时间轴正确（`00:00:00,000 --> 00:00:02,000` 你好，世界；`00:00:02,000 --> 00:00:04,000` 旁白测试）；ASS 临时字幕已清理，`output/` 仅保留成片与 SRT；抽帧 0.5s 与 2.5s 确认画面顶部“AI生成 · Toonflow”标识与两条字幕烧录可见，两镜头画面正确拼接。
- 验证边界：本验证未调用真实模型/TTS，使用便携 FFmpeg（gyan.dev 9.1 essentials），与 `Dockerfile` 中 Debian 包 `ffmpeg` 版本不同；Docker 镜像与生产服务器上的 FFmpeg 仍需在对应环境确认。验证后隔离服务已停止、临时目录已清理，真实 `3000` 服务保持 HTTP 200。

### 1.5 上线前本地可验证项收口与备份/恢复演练（2027-01-02）

- 发布包卫生检查：
  - 已提交的 `build/` 共 1874 个文件，顶层仅 `ext`（5）、`mcp`（6）、`nodes`（10）、`server`（489）、`skills`（34）、`tools`（12）、`web`（1318）；对 `build/` 与 `git ls-files build` 扫描 `.env*`、`*.log`、`*.key`/`*.pem`/`*.p12`/`*.pfx`/`*.p8`、`id_rsa`、`settings.json` 与 `data/` 目录均 0 命中。
  - 本机 `build/` 目录存在未提交的历史残留 `build/web.prev-20261201`（2498 个文件）与空目录 `build/verify_web`，不在发布候选提交中；分发本机 `build/` 时需排除这两个目录。
  - `.dockerignore` 已排除 `.git`、`build`、`data`、`work`、`backup`、`.env*`、`*.log`、`*.p12`/`*.pfx`/`*.p8`/`*.key`/`*.pem`/`*.keychain*` 等，`Dockerfile` 使用 `COPY . .` 时不会带入上述内容。
  - `Dockerfile` 基于 `oven/bun:1.4.3`，设置 `ENV TOONFLOW_DATA_DIR=/app/data`、`USER bun`，构建时 `chown -R bun:bun data`；`compose.yaml` 仅绑定 `127.0.0.1:3000`、卷 `toonflowData:/app/data`。
- 备份/恢复与回滚演练（隔离副本，只读真实 `data/`）：
  - 演练环境：临时目录 `C:\Users\76581\AppData\Local\Temp\toonflow-drill-20270102`（验证后已清理）；固定 Bun `1.4.3`（`C:\Users\76581\AppData\Local\Temp\bun-1.4.3\package\bin\bun.exe`）；隔离端口 HTTP `3211`、HTTPS `3444`；真实 `3000` 服务全程保持运行（HTTP 200）。
  - 备份副本：`cp -a data/. <临时目录>/backup-data/` 将真实 `data/`（405 MB、616 个文件）复制到临时目录，耗时约 30 秒（2027-01-02T14:34:32–14:35:02）；副本与原目录文件清单/大小 0 差异，`settings.json` 与 `workspaces/worldState.json` SHA-256 一致。
  - 凭据脱敏：仅在临时副本 `settings.json` 中将 8 个凭据字段（`toonflowProvider.token`、`toonflowAccount.token`、3 个 `customProviders[].apiKey`、`mediaProviderConfigs.weimetaai/metaso.apiKey`、`mcp.token`）置空，避免隔离实例使用真实密钥访问外部服务；真实 `data/` 未修改。
  - 回滚/恢复启动：将 `build/` 复制到 `<临时目录>/rollback-app/build/`（4372 个文件，含未提交残留），以 Bun `1.4.3` 执行 `NODE_ENV=production TOONFLOW_SERVER_PORT=3211 TOONFLOW_HTTPS_PORT=3444 TOONFLOW_DATA_DIR=<临时目录>/backup-data bun <临时目录>/rollback-app/build/server/index.js`；启动成功耗时约 11.35 秒，日志显示生产单端口入口与数据目录指向备份副本。
  - 接口验证：`GET /` 200（2341 字节，含前端入口）；`GET /api/settings/get` 200（`code: 200`，返回 3 个项目 `myProject`、`新建文件夹realGenerateVerify`、`workspaces`，与真实配置一致；`toonflowProvider.token/apiKey` 为空，确认读取的是脱敏副本）；`GET /api/workspaces/files/list?directory=<备份副本>/workspaces/myProject` 200（4 个条目，含 `worldState.json`、`画布1.json`），验证恢复后的项目文件可读。
  - 已知非致命现象：与真实 `3000` 实例同机运行时，设备互联固定端口 `43123` 被占用，日志出现“设备互联启动失败”（错误已捕获，不影响主端口 `3211` 与核心接口）；生产单实例部署不受影响，同机多实例需另行处理该固定端口冲突。
  - 边界：本轮验证本机备份副本可恢复启动与接口可用，未验证容器卷备份/恢复、生产服务器备份、上一版本历史构建产物回滚；浏览器 UI 打开恢复项目已由 1.6 补充验证（Chromium/Firefox 通过，WebKit 工作区面板加载问题见 1.6）。

### 1.6 多浏览器与恢复副本 UI 验证（2027-01-02）

- 环境：Playwright 浏览器 Chromium `160.0.8195.19`、Firefox `162.0`、WebKit `27.2`（本机 `C:\Users\76581\AppData\Local\ms-playwright` 已安装，无头模式，1280×800，`zh-CN`）；隔离副本恢复服务使用固定 Bun `1.4.3`、端口 `3211`/HTTPS `3444`、临时数据目录 `C:\Users\76581\AppData\Local\Temp\toonflow-uicheck-20270102\backup-data`（验证后已清理）；真实 `data/` 未修改，真实 `3000` 保持 HTTP 200。
- 恢复副本处理：复制真实 `data/` 与 `build/` 到临时目录；临时 `settings.json` 脱敏 8 个凭据字段并将 `toonflowProvider` 置空、`toonflowAccount.token` 置空（避免使用真实账号/模型凭据）；将 4 处项目目录路径从真实 `data` 重映射到恢复副本路径（等价于恢复到新数据目录）；修复了首次仅置空 `toonflowProvider.token` 触发保存校验 400 的演练夹具问题后重跑通过。
- Chromium：首页显示 3 个恢复项目 `myProject`、`新建文件夹realGenerateVerify`、`workspaces`，整页横向溢出 0；点击 `myProject` 进入 `#/workspace`，`.workspacePage` 可见，向导面板与 AI 对话正常渲染，横向溢出 0；无 `pageerror`、无本地请求失败、无 4xx/5xx（favicon 404 除外）。截图 `.screenshots/multibrowser-20270102/chromium-home.png`、`chromium-workspace.png`。
- Firefox：同一流程通过：首页 3 个项目可见、横向溢出 0；进入 `#/workspace`、`.workspacePage` 可见、横向溢出 0；无 `pageerror`、无本地请求失败、无 4xx/5xx。截图 `firefox-home.png`、`firefox-workspace.png`。
- WebKit（未通过）：首页 3 个项目可见、横向溢出 0；进入 `#/workspace` 后 `.workspacePage` 可见、横向溢出 0、187 个 JS chunk 均 200、无 `pageerror`/HTTP 错误，但等待 10 秒后仍显示“正在加载面板…”与“正在加载 AI 对话…”，向导面板未渲染；同环境同服务 Chromium 对照正常。截图 `webkit-home.png`、`webkit-workspace.png`、`webkit-workspace-10s.png`。已登记为 `review.md` F-8 / P2 兼容性问题（该问题已于 1.7 修复并回归通过）。
- 边界：仅在 Windows 无头 Playwright 浏览器验证；未覆盖真实 Safari/iOS/Android、屏幕阅读器、桌面安装包；不因 Chromium/Firefox 通过推断 WebKit/Safari 通过。

### 1.7 F-8 WebKit 工作区加载修复与三浏览器回归（2027-01-02）

- 根因：`messageList.vue` 直接导入 `@tdesign-vue-next/chat/es/chat-item`，该组件静态引入 `chat-content`（`highlight.js` 全量语言包、`marked`、`marked-highlight`）与 `@tdesign/web-components-chat/chat-message`（omi/Prism/CodeMirror 等），使 `agent` 异步 chunk 体积达 4,151,575 字节；打开工作区时 `floatingAgent` 加载该 chunk，WebKit 主线程模块求值耗时约 17 秒（Chromium 约 3.9 秒、Firefox 约 11.4 秒），期间向导面板与 AI 对话停在加载态；等待 60 秒可完成，属于主线程阻塞而非死锁。
- 修复：新增自有轻量组件 `apps/web/src/components/agent/conversation/chatItem.vue`，复刻消息列表使用的 `.t-chat__inner` / `.t-chat__content` / `.t-chat__detail` 结构与 `textLoading` 三点加载动画（支持 `prefers-reduced-motion`）；`messageList.vue` 改用该组件并移除对 TDesign `chat-item` 的静态导入，保留 `chat-reasoning` 与 TDesign 样式引用。
- 构建与校验：`apps/web` 重新构建（4 分 23 秒），`agent` chunk 4,151,575 → 200,196 字节（约 -95.2%，hljs/Prism/CodeMirror/katex 标记均为 0）；`bun run typecheck` 通过；`bun test` 42 pass / 0 fail。
- 三浏览器回归（同一隔离恢复副本与 Bun `1.4.3`、端口 `3211`/HTTPS `3444`，真实 `3000` 保持 HTTP 200）：
  - Chromium `160.0.8195.19`：首页 3 个项目、横向溢出 0；点击 `myProject` 进入 `#/workspace`，向导面板与 AI 欢迎语渲染完成约 3.42 秒，`.t-chat__inner.assistant.t-chat__text--variant--text > .t-chat__content.t-chat__content--base > .t-chat__detail` 结构存在；无 `pageerror`/本地请求失败/4xx5xx（favicon 404 除外）。
  - Firefox `162.0`：同一流程通过，渲染完成约 4.59 秒。
  - WebKit `27.2`：同一流程通过，渲染完成约 4.16 秒（修复前等待 10 秒仍停留在加载态）；向导面板与 AI 欢迎语均渲染，无 `pageerror`/本地请求失败/4xx5xx。
  - 截图保存在 `.screenshots/multibrowser-20270102-fixed/`（未提交）。
- 边界：未在真实 Safari/macOS/iOS/Android 验证；WebKit 回归仅覆盖首页与空会话欢迎态，未在 WebKit 中触发真实模型对话流、工具消息与思考折叠的运行时交互；未验证桌面安装包、屏幕阅读器与大画布性能。

### 1.8 WebKit 真实会话消息态三浏览器回归（2027-01-02）

- 目的：补齐 1.7 未覆盖的消息态验证，确认自有 `chatItem.vue` 及思考折叠、工具消息、加载态在 WebKit 与 Chromium/Firefox 下渲染一致。
- 环境：复制 `data` 与 `build` 到临时目录 `C:\Users\76581\AppData\Local\Temp\toonflow-agent-regression-20270102`，脱敏 `settings.json`（apiKey/token/password/secret 置空、`toonflowProvider` 置 null、`toonflowAccount.token` 置空）并将路径重映射到临时 `backup-data`；使用 Bun `1.4.3`、`NODE_ENV=production`、端口 `3211`/HTTPS `3444`、`TOONFLOW_DATA_DIR=<临时>/backup-data` 启动；真实 `3000` 全程 HTTP 200。
- 会话来源：真实项目 `workspaces` 的 `.agent/sessions/` 4 个真实会话（350B 空会话、21KB、8.8KB、1.1MB 含 307 条消息 / 235 工具调用 / 43 思考 / 18 正文）；通过 UI 历史菜单切换，不写入真实 `data/`。
- 加载态验证方式：在隔离浏览器上下文将 `/api/ai/models` 固定返回与会话历史一致的假模型，并挂起 `POST /api/agent`，由前端乐观插入用户消息与流式回复触发 `textLoading`；未请求真实模型、未产生费用。
- 结果（三浏览器一致 PASS）：欢迎态；历史列表 4 项；21KB 与 8.8KB 会话用户气泡、思考折叠（点击展开）、正文渲染；1.1MB 会话虚拟列表 12 行（6 用户 + 6 助手）、唯一思考 43 / Markdown 18 / 工具 235、工具状态含“已完成/调用失败”、工具渲染失败 0、展开工具详情可见（448 字符）；`textLoading` 三点（3 个 `.chatLoadingDot`、`role="status"`、`aria-label="正在生成"`）与停止按钮、实时行正常；`pageerror` 0；整页/面板/消息列表横向溢出均为 0。Chromium/Firefox 控制台仅有外部封面/遥测请求超时与关闭页面时挂起请求中止；WebKit 控制台错误 0。
- 截图保存在 `.screenshots/multibrowser-20270102-agent/`（未提交）；验证后隔离服务停止、临时目录清理，真实 `3000` 保持 HTTP 200。
- 边界：未在真实 Safari/macOS/iOS/Android 验证；未触发真实模型流式输出、工具执行与计费链路；加载态由挂起请求触发。

### 1.9 发布候选文档与 PR 收口（2027-01-02）

- PR #13：`38da016c`（docs: 补充 PR #12 合并状态记录）推送 fork 分支并创建 PR #13（`https://github.com/Qq765819273/MDMJ-app/pull/13`）；初次检查与 `rc-base`（`eed63631`）的文档 content 冲突为 `mergeable dirty`，核对 `rc-base` tree（`cba54cc7`）与 `eed63631` tree 一致后以 `git merge --no-ff -s ours` 创建合并提交 `34c1d4ae`（父提交 `38da016c` 与 `eed63631`，保留本地最新文档版本）并推送，复查 `mergeable clean`（30 提交 / 3 文件 / +7 -6）；2027-01-02T09:30:11Z 以 Squash and merge 合并，合并提交 `e9643dcc13a413e3ec95f6e07fa7f4412bed6140`，`rc-base` 已指向该合并提交，本地 master 为 `34c1d4ae`，与远程分支一致；无 CI 检查与审阅记录。
- 收口状态：截至 PR #13 合并仓库无开放 PR；`master` 与 fork 分支 `rc/bun-1.4.3-20270102` 一致；专项 Task 1–11 与 Follow-up 1–6 均已 `completed`；当前没有可在本地隔离环境继续执行的代码修复或验证待办，后续需要外部条件或新的明确需求（真实模型/付费授权、Docker 虚拟化、上游仓库写权限、真机/真实 Safari、大画布性能等）。
- 边界不变：未执行真实模型/TTS/付费调用、未推送上游（403）、未做外部生产部署、未构建 Docker 镜像；任何线上 OSS/数据库删除均未执行且需单独确认。

## 2. 上线前检查清单

### 2.1 构建与版本

- [x] 使用固定 Bun `1.4.3` 环境重新执行 `bun run build:server`，确认退出码 0（2027-01-02 完成）。
- [x] 确认 `build/server/index.js`、`build/web/index.html`、`build/nodes`、`build/tools`、`build/ext`、`build/skills` 均存在。
- [x] 记录本次发布版本、构建时间与提交标识（提交 `1b18bae`，构建时间 2027-01-02 00:58–01:08，含未提交工作区改动）；已提交为 `02d4bb4` 并推送 fork 分支 `rc/bun-1.4.3-20270102`、创建并 Squash 合并 PR #2（`https://github.com/Qq765819273/MDMJ-app/pull/2`，Merged，合并提交 `32a0bfdc`）；后续 `81a710e0` 与 `docs`/`test`/`feat` 提交（`5ecbaf47`、`c2da0f7f`、`29a8b2be`）推送同一分支并创建 PR #3（`https://github.com/Qq765819273/MDMJ-app/pull/3`，Merged，合并提交 `3094f0ba`，7 提交 / 352 文件，已解决 add/add 冲突后合并）；后续 `49ef0f1b`（PR #3 记录文档）推送同一分支并创建 PR #4（`https://github.com/Qq765819273/MDMJ-app/pull/4`，Merged，合并提交 `e1adefdc`，9 提交 / 2 文件，已解决 content 冲突后合并）；后续 `0770fceb`（WSL/FFmpeg 验证记录）经 `api.github.com` 推送同一分支并创建 PR #5（`https://github.com/Qq765819273/MDMJ-app/pull/5`，Merged，合并提交 `cf684d89`，12 提交 / 2 文件，已解决 content 冲突后合并）；后续 `ca4a25be`（PR #5 合并记录）推送同一分支并创建 PR #6（`https://github.com/Qq765819273/MDMJ-app/pull/6`，Merged，合并提交 `3c409cde`，14 提交 / 2 文件，已解决 content 冲突后合并）；后续 `58d22b7a`（PR #6 合并记录）推送同一分支并创建 PR #7（`https://github.com/Qq765819273/MDMJ-app/pull/7`，Merged，合并提交 `8a8a259f`，16 提交 / 2 文件，已解决 content 冲突后合并）；后续 `45536361`（PR #7 合并记录）推送同一分支并创建 PR #8（`https://github.com/Qq765819273/MDMJ-app/pull/8`，Merged，合并提交 `c511de78`，18 提交 / 2 文件，已解决 content 冲突后合并）；后续 `704e6bfd`（上线前本地检查收口与 PR #8 记录）推送同一分支并创建 PR #9（`https://github.com/Qq765819273/MDMJ-app/pull/9`，Merged，合并提交 `7d9dc2d0`，20 提交 / 2 文件，已解决 content 冲突后合并）；后续 `cd9194b2`（多浏览器恢复副本验证记录）推送同一分支并创建 PR #10（`https://github.com/Qq765819273/MDMJ-app/pull/10`，Merged，合并提交 `ae3f6ec7`，22 提交 / 3 文件，已解决 content 冲突后合并）；后续 `8c177efc`（perf）、`01004246`（build）、`1f9a03f0`（docs）推送同一分支并创建 PR #11（`https://github.com/Qq765819273/MDMJ-app/pull/11`，Merged，合并提交 `94cc6cb8`，26 提交 / 251 文件，已解决 content 冲突后合并）；后续 `cb3040ba`（docs）推送同一分支并创建 PR #12（`https://github.com/Qq765819273/MDMJ-app/pull/12`，Merged，合并提交 `eed63631`，28 提交 / 3 文件，已解决 content 冲突后合并）；后续 `38da016c`（docs）推送同一分支并创建 PR #13（`https://github.com/Qq765819273/MDMJ-app/pull/13`，Merged，合并提交 `e9643dcc`，30 提交 / 3 文件，已解决 content 冲突后合并）；上游推送因当前凭据 403 未执行。
- [x] 确认没有把 `build/`、`data/`、`.env*`、日志或证书私钥打进发布包；`.dockerignore` 已排除 `.git`（2027-01-02 已检查：已提交 `build/` 1874 个文件仅含 `ext`/`mcp`/`nodes`/`server`/`skills`/`tools`/`web`，敏感文件名扫描 0 命中；本机 `build/` 残留 `web.prev-20261201`、`verify_web` 不在发布提交中，分发时需排除；Docker 镜像内打包待 Docker 环境验证，见 1.5）。

### 2.2 安全与访问控制

- [ ] 服务默认无独立登录鉴权，禁止直接把 `3000` 暴露到公网。
- [ ] 生产使用带认证的反向代理（TLS + 登录/访问控制），或在安全组/防火墙仅放行内网/本机来源。
- [ ] `compose.yaml` 默认绑定 `127.0.0.1:3000`，如需外部访问，仅通过反向代理转发。
- [ ] 保护 `data/`（或 Docker 卷 `toonflowData`）权限，其中 `settings.json` 可能包含模型服务 API Key；不要提交或外传。
- [ ] 使用非 root 用户运行（Dockerfile 已使用 `bun` 用户）；限制数据目录与日志目录权限。
- [ ] 检查宿主机/容器时间同步、日志轮转与磁盘空间告警。

### 2.3 运行环境与依赖

- [x] 本机便携 FFmpeg 9.1（gyan.dev essentials）已通过隔离服务真实成片合成验证（2027-01-02，见 1.4）；生产服务器/Docker 镜像内 FFmpeg 仍需在对应环境确认 `ffmpeg -version` 与合成可用（Docker 镜像已安装）。
- [x] 确认 Bun 版本与发布构建一致（`1.4.3`）（2027-01-02 构建与隔离恢复演练均使用固定 Bun `1.4.3`；本机全局仍为 `1.4.5`，发布运行请使用 `1.4.3` 或 Docker 镜像 `oven/bun:1.4.3`）。
- [ ] 确认 `TOONFLOW_DATA_DIR` 指向持久化目录（Docker 为 `/app/data`），且服务用户可读写（`Dockerfile` 已设置 `ENV TOONFLOW_DATA_DIR=/app/data` 并 `chown -R bun:bun data`；隔离演练已验证环境变量生效，见 1.5；容器内 `bun` 用户读写待 Docker 环境验证）。
- [ ] 确认模型 API Key 在页面设置中配置完成；真实模型/付费调用需另行验证，本轮未调用。
- [ ] 如需多实例/MySQL，先确认当前文件型工作区与进程内单例限制，不直接水平扩容共享同一数据目录。

### 2.4 数据备份与恢复

- [ ] 上线前完整备份 `data/`（Docker 为卷 `toonflowData`），包含配置、插件、工作区与资产（本地隔离备份副本演练已完成，见 1.5；生产正式备份待上线执行）。
- [ ] 记录备份路径、时间与恢复命令；不要删除任何线上 OSS 文件、数据库记录或用户工作区（演练临时路径、时间与恢复命令已记录于 1.5；生产备份记录待上线执行）。
- [x] 恢复演练：在隔离目录/临时端口启动构建产物并验证 `GET /`、`GET /api/settings/get` 与项目打开（2027-01-02 完成，见 1.5：端口 `3211`/HTTPS `3444`，`GET /` 200、`GET /api/settings/get` 200 返回 3 个真实项目、`GET /api/workspaces/files/list` 200 含 `worldState.json`/`画布1.json`；Chromium、Firefox 与 WebKit（F-8 修复后）均已通过浏览器 UI 打开恢复项目，见 1.6/1.7）。
- [x] 更新发布前确认旧版本构建产物与数据备份可用于回滚（2027-01-02 隔离演练验证 `build/` 副本与 `data/` 副本可独立启动恢复，见 1.5；真实上一版本产物与生产数据备份仍需发布时保留）。

### 2.5 上线后冒烟

- [ ] `GET /` 返回 200 且页面可打开。
- [ ] `GET /api/settings/get` 返回配置；项目列表、工作区打开正常。
- [ ] 至少验证首页项目页、工作区、资产库/流水线面板可打开且无整页横向溢出、无 `pageerror`。
- [ ] 检查服务日志无启动异常、无持续 5xx；确认真实 `3000` 或反向代理端口正常响应。
- [ ] 不把“构建通过”或“隔离冒烟通过”写成真实模型、生产域名或多实例验证通过；FFmpeg 成片合成已在本机便携 FFmpeg + 隔离服务下验证，但不代表真实模型/TTS、Docker 镜像或生产环境已验证。

## 3. 回滚方案

1. 停止当前服务（Docker：`docker compose stop`；直接部署：停止对应进程）。
2. 保留现场日志与当前数据副本，禁止覆盖或删除唯一备份。
3. 恢复上一版本构建产物（`build/server`、`build/web` 等）与对应的 `data/` 备份。
4. 以隔离端口/隔离数据目录先验证恢复版本，再恢复生产端口。
5. 验证首页、设置接口与核心工作区可用后，记录回滚时间与原因。

## 4. 本轮未执行 / 外部验证边界

- 未执行实际生产服务器/云平台部署、域名/TLS/反向代理配置、Docker 镜像构建与容器运行（WSL 已更新至 3.0.1.0，但宿主机 CPU 固件虚拟化未启用导致 WSL2/Docker 引擎无法启动）。
- 未执行发布标签或任何线上 OSS/数据库/用户数据删除；Git 提交、推送与 PR #2–#10 记录见 1.1。
- 2027-01-02 发布包卫生检查、备份/恢复启动演练（见 1.5）、三浏览器恢复副本 UI 验证（见 1.6）及 F-8 修复回归（见 1.7）仅在本地隔离副本完成，不代表 Docker 镜像、容器卷备份恢复或生产服务器备份通过；F-8 已在 Playwright WebKit 27.2 回归通过，仍未在真实 Safari/macOS/iOS/Android 验证；1.8 的真实会话消息态回归同样仅在 Playwright 三浏览器完成，加载态由挂起请求触发，未触发真实模型流式输出。
- 真实 FFmpeg 成片合成链路已在本机便携 FFmpeg 9.1 + 隔离服务下验证（镜头拼接、字幕与 AIGC 标识烧录、BGM 混音，见 1.4）；真实模型与付费调用/TTS、Docker 镜像内 FFmpeg、磁盘写满、多浏览器/真机/桌面安装包、MySQL/多实例/真实多租户账号切换仍未验证。
- 上述外部项需在具备对应环境、域名、账号与授权后另行执行，不得由本轮本地构建与隔离冒烟推断通过。
