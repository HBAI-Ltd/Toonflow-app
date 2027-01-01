# Toonflow 仓库开发规范

本规范适用于整个仓库。回答、分析说明和交付说明统一使用中文。除非用户明确指定其他语言，默认使用 TypeScript。

## 兼容性要求

**每次开发功能或修复 bug，都必须评估不同平台、处理器架构、运行模式和运行环境的兼容性，不能只考虑当前开发环境。**

| 维度 | 需要考虑的范围 |
| --- | --- |
| 桌面平台 | Windows（x64、x86）、macOS（Intel、ARM）、Linux（x64、x86） |
| 移动平台 | iOS、鸿蒙（ARM）、Android（ARM） |
| 运行模式 | 单机版、多租户、单网页版 |
| 运行环境 | 开发运行（`dev`）、编译运行（构建后启动）、客户端运行（通过安装包安装后启动）、Docker 容器运行 |

多租户主要采用编译运行或 Docker 部署。上表列出兼容性评估范围。发布前按实际构建入口核对目标架构，例如 Windows 和 Linux 的 x86 仍需考虑，但[桌面构建脚本](apps/desktop/scripts/build.ts)目前只接受 x64 和 arm64 构建环境。

**移动端统一使用横屏。移动端的界面设计、布局适配和回归测试均以横屏为准。**

**iOS 和鸿蒙目前处于实验阶段。开发时仍要考虑兼容性，未经用户明确要求，不得主动测试或编译这两个平台的版本。**

- 动手前先沿调用链找出受影响的组合。界面改动要考虑鼠标、键盘、触屏和窗口差异。涉及文件或原生能力时，检查路径、权限、架构和依赖。涉及部署时，检查构建产物、资源位置及可写目录。
- 优先在现有公共实现中解决共性问题。差异留在对应平台或宿主的适配入口，不把本机路径、开发代理、原生接口或本地服务当作所有环境的前提。
- 前端复用 [平台判断](apps/web/src/lib/platform.ts)。平台模拟只影响界面分支，宿主握手、原生调用和远程连接判断使用 `actualPlatform`。服务端通过 [`getRuntimePlatform()`](apps/server/src/lib/platform.ts) 判断宿主能力，仍须独立校验请求权限。
- 单网页版在浏览器内处理请求，复用 [`packages/webHook`](packages/webHook/src/features.ts) 的 `browserOnly` 和 `disabledReason`。普通浏览器也能访问单机或多租户服务，不能仅凭浏览器环境判断运行模式。

## 线上 OSS 与数据库保护

**未经用户针对具体操作明确确认，禁止删除任何线上 OSS 文件、目录、对象或版本，禁止删除数据库、表或记录。** 软删除、级联删除、`DELETE`、`TRUNCATE`、`DROP` 均在限制范围内。

- 修复、检查、构建和发布的授权不包含删除。不得通过上传失败回滚、素材替换、定时任务、迁移、脚本或业务接口间接删除。临时文件和无引用数据也不例外。
- 确需删除时，先说明目标环境、具体对象或数据范围、原因和影响，等待用户明确确认。环境无法确定时禁止删除。
- 启动服务、执行脚本或调用接口前，先检查数据源、存储位置、隐式写入、自动清理和后台任务。验证优先选择不连接线上资源的方式。

## 任务范围与实现原则

- 只完成用户明确要求的当前阶段。默认给出最小可运行实现，用户要求完整实现时按要求交付。需求有多种理解且会影响范围时，先确认关键差异。完成必要验证后停止，不提前开发下一阶段。
- 未经用户明确要求，不得在任何位置创建仅用于演示、说明格式或手动验证的文件，如示例主题、配置样例或模拟数据。此规则适用于仓库根目录、所有子目录及仓库外的任何目录（含临时目录）。需要展示示例时，直接在对话中提供，不写入磁盘。
- 新建或清空组件、弹窗、面板时，只保留指定结构和交互。未要求的内容留空，不自行添加占位文案、空状态、控件、示例数据、模拟回复或后端逻辑。
- 先读需求和相关代码，走通实际调用链。修复 bug 时搜索所改函数的全部调用方，定位根因。多个入口共用同一逻辑时，在公共实现中修复，核对其他调用方的行为。
- 先确认需求是否必须写代码，再依次考虑仓库已有工具和 Store、标准库、平台能力、已安装依赖。避免新增依赖、重复封装、无用抽象和样板代码。
- 保持函数短小、职责明确，减少嵌套和冗余分支。仅在复用或可读性有明确收益时抽取逻辑。实现体量相近时优先选择边界处理正确的方案。
- 有意简化用 `ACT:` 注释说明取舍，有已知上限时写清限制和改进方向。不得省略输入校验、权限检查、防止数据丢失的错误处理、安全、无障碍、必要的真机校准或用户明确要求的行为。

### 数据格式与多租户

- 跨平台兼容与旧数据兼容分别处理。除多租户数据库外，用户未明确要求兼容旧数据时，表结构、配置、存档、接口和回调直接采用新结构。不要保留旧格式读写、字段转换、旧值映射或回退分支，也不要为避免迁移沿用旧值。
- 旧数据由用户处理。不得编写自动删表、清空或清理旧记录的代码。交付时说明哪些旧数据或调用方式将无法继续使用。
- 涉及多租户设计、开发、修复或迁移时，先核对已有需求共识与交接记录，再阅读并遵守[多租户开发规范](.agent/multiTenant.md)中的产品与部署边界及相关章节。历史交接材料缺失时，依据用户明确要求和现行规范核对实现，不把旧方案或计划当成现状，不凭局部任务重新解释产品目标。
- 多租户按账号、角色和项目校验访问权限，隔离单机数据与多租户数据。业务模块按[多租户脚手架约定](packages/multiTenantScaffold/readme.md)组织，使用公开契约，不直接依赖宿主源码或兄弟模块。
- **多租户数据库必须在原库上升级。** 按[数据源与 ORM](.agent/multiTenant.md#数据源与-orm)在所属模块追加迁移，不改、不删、不重命名已有迁移。迁移同样遵守线上资源保护规则。

## 命名与 Vue 规范

- 所有新建文件和目录一律使用小驼峰（lowerCamelCase），包括组件文件。禁止短横线、下划线、大驼峰和全大写命名，已有例外不能照搬。
- 自有变量、常量、函数、方法、事件处理函数、计算属性、ref、DOM 类名和对应样式选择器统一小驼峰。SCSS 按 DOM 结构嵌套。类型名遵循 TypeScript 惯例。
- 第三方导入保留原始导出名，脚本和模板表达式直接使用原名。仅在名称冲突等确有必要时使用别名，不为转换大小写添加 `as`。不手改自动生成的声明。
- `.vue` 文件按 `<template>` → `<script>` 或 `<script setup>` → `<style>` 排列，不需要的区块可以省略。
- 自有组件的文件名、本地绑定名和模板标签都用小驼峰，例如 `import showBox from "./showBox.vue"` 和 `<showBox />`。第三方组件标签优先用短横线，也可用小驼峰，例如导入 `ElButton`，模板写 `<el-button />`。所有组件标签禁止大驼峰。
- 自有及第三方组件的 props 声明、静态属性、动态绑定和具名 `v-model` 参数都用小驼峰，如 `showArrow`、`:nodeTypes`、`v-model:snapEnabled`。仅 Vue 语法、HTML 标准或第三方接口强制要求的名称保留原写法，如 `v-if`、`aria-label`、`data-*`。

## 插件与界面

### 插件和脚手架

- **新增或修改插件、共享代码或脚手架后，必须重建所有受影响的插件，将最新产物同步到仓库根目录 `build/` 下的对应子目录。** 优先使用对应插件的开发构建命令。全量同步节点、工具、文件扩展和面板时，在仓库根目录执行 `bun run dev:plugins`。交付前确认 `build/` 和宿主使用的开发数据目录（默认 `data/`）中的产物均已更新，确保前端能加载最新版本。
- 跨工作区通过包名和公开的 `exports` 引用，禁止穿透其他包的 `src/`。插件专属组件、交互、提示词、预设和业务逻辑留在所属插件。打光、图片编辑、视频播放器等通过所属插件的公开子路径复用。
- 节点间共享组件和业务逻辑放在 `packages/nodeShared`，通过 `@toonflow/node-shared` 的公开子路径导入。`packages/nodeScaffold` 只提供节点基础能力、构建配置与宿主接口，详见[节点插件复用规则](packages/nodeScaffold/readme.md#插件侧业务复用)。
- 节点通过 `useNode().files` 访问工作区，工具使用 `context.files`。插件不直接引用宿主组件或宿主内部文件实现。

### 文案与翻译

- **翻译由用户主动触发。** 新增或修改文案只写中文源文案。用户未明确要求翻译时，不补词条、不改各语言字典、不运行抽取、不同步 `messageSources.json`。
- 节点和工具可选接入[插件多语言](packages/i18n/readme.md#插件多语言)。插件字典放在自身 `i18n/` 下，由脚手架构建时并入产物，不参加宿主抽取与翻译。插件名称、元数据、提示词和预设保留原值。宿主中的插件管理、安装操作和配置校验提示沿用宿主多语言机制。

### 视频播放

- 用户可操作的视频预览、详情、结果和编辑器统一用播放器。禁止直接使用带 `controls` 的 `<video>`。无控件的静音缩略图、隐藏的时长读取或截帧元素、摄像头和播放器或编辑器驱动的画面层可使用原生 `<video>`。
- Web 宿主从 `@/components/videoPlayer.vue` 导入 `videoPlayer`，使用 `<videoPlayer :src="url" :label="name" />`。传原始地址，兼容预览、错误提示、多语言和快捷键由播放器处理。调用处不再套 `useMediaPreview`。弹窗用 `v-if` 或 `destroyOnClose` 卸载播放器，保留挂载但不可见时传 `:active="false"`。
- 节点用 `@toonflow/node-video/videoPlayer`。弹窗和编辑器预览传 `readOnly`，用 `--nodeMediaHeight` 控制高度，通过 `ready` 获取可播放状态，通过 `loadedmetadata` 事件的 `target` 获取视频元素。
- 节点全屏复用宿主注入的 `hostVideoPlayer`，在全屏容器内挂载并交接播放位置。宿主未提供时不开启全屏。`nodeShared` 不依赖节点插件，通过 `inject("videoPlayer")` 使用视频类节点入口提供的播放器，未提供时只显示画面。

## 文件与存储

### 磁盘和挂载存储

- 自有代码统一通过 [`@toonflow/file`](packages/file/readme.md) 操作磁盘。Bun 文件对象与写入使用 `@toonflow/file/bun`。原生 `fs`、`fs/promises`、`Bun.file`、`Bun.write` 仅限 `packages/file` 内部实现。CI 中尚未安装依赖的准备步骤、没有源码和依赖的发布步骤可用运行器原语，已安装工作区依赖的脚本仍走统一入口。
- 覆盖保存 JSON、画布和配置记录等完整快照用 `writeAtomic`，必须同步保存时用 `writeAtomicSync`。仅新建用 `exclusive: true` 或保留原有 `flag: "wx"`，禁止先检查存在再覆盖。
- `packages/file` 负责文件原语、原子写入、按路径排队、挂载及存储后端。全局文件和工作区文件各走所属业务入口。路径授权、工作区边界、业务冲突锁、HTTP 适配、SDK 持久化、安装备份和回滚留在所属模块。不全局修改原生 `fs` 或重写第三方 SDK 的磁盘协议。
- `mountStorage(root, backend)` 按路径分派读写。业务代码使用同一套文件接口，不直接调用后端或自行判断本机与云端。挂载路径禁用同步接口、软硬链接、`opendir`、递归 `readdir`、可写文件句柄、流式写入和 `@toonflow/file/bun`。
- 外部程序需要本机路径时，由所属子包（如 FFmpeg）统一取本机副本、写回结果并释放副本。可复用 `localCopy(path)`，用完调用 `release()`，不要在各调用处重复实现。
- 单机和多租户共用 [`StorageDriver` 机制](packages/file/readme.md#文件存储)。一家服务一个驱动，按官方文档实现接口、签名、地域和域名，声明并校验配置、创建后端。复用 `@toonflow/file/s3`、`@toonflow/file/webdav` 或基于 `@toonflow/file/objectStore` 实现原生接口，不引入 SDK，不让用户填写通用协议细节。
- 内置驱动放在 [`apps/server/src/utils/storage/drivers/`](apps/server/src/utils/storage/drivers/)。外部驱动是数据目录下的 `storageDrivers/<名称>.storage.ts` 单文件，只能引用运行环境自带模块。设置界面、启动配置和环境变量只处理驱动名称和驱动配置，不加入特定厂商的字段或分支。

### Web 工作区

- 组件和前端工具从 `@/lib/workspaceFiles` 默认导入 [`useWorkspaceFiles`](apps/web/src/lib/workspaceFiles.ts)。不重复封装 Axios，不自行拼接 `/api/workspaces/files/*`。具体方法、参数和返回值以该入口为准。
- `path` 和 `target` 始终使用工作区内相对路径。`directory` 使用当前模式提供的值，单机版为服务端认可的绝对目录，多租户为项目编号，单网页版为浏览器授权的虚拟目录。不得自行推算服务端磁盘路径。
- 无参调用在 Pinia 初始化后使用，每次操作读取当前选中项目。常驻工作区通过 [`useWorkspaceProject()`](apps/web/src/stores/workspace.ts) 获取所属项目并显式绑定，避免后台标签跟随前台切换。传字符串固定目录，传 ref 或 getter 每次读取最新值。目录未就绪时应报错，不得误用其他项目。
- 防抖、保存队列和跨 `await` 的多步操作，在安排任务时就固定目录字符串，后续复用 `useWorkspaceFiles(directory)`。自动保存和防抖由页面管理。新建项目尚未更新 Pinia 时显式传入所选目录，后续操作复用 `list()` 返回的规范目录。
- `write` 和 `writeJson` 默认允许覆盖，上级目录须已存在。只允许新建时第三个参数传 `true`，缺少的上级目录随写入创建，不必先调用 `mkdir`。
- 涉及文本编码和并发修改时使用 `readTextSnapshot` 与 `writeTextSnapshot`，保留编码和修订号。`readJson<T>` 只提供类型提示，调用方仍须校验 `toonflowCanvas`、`toonflowAgent` 等标记和业务结构。
- 请求和解析失败交给调用方处理，不吞掉写入错误，不无条件重试。保留成员写入的操作编号和有条件重试逻辑。自动编号只处理明确的同名冲突。
- 设置走设置接口，多租户项目登记走[项目接口](apps/web/src/lib/workspaceProjects.ts)。关闭标签、移出本地最近项目列表与删除项目文件是不同操作，不能互相替代。

## 服务端开发

以下规则适用于 `apps/server`。沿用 Bun、TypeScript、ES Modules 和 Express。

### 应用入口与配置

- [`src/index.ts`](apps/server/src/index.ts) 负责独立服务启动与监听。[`createApp`](apps/server/src/app.ts) 装配应用、中间件、路由、静态资源和统一错误处理并返回应用。监听和进程管理留在启动入口。桌面端和移动端启动内嵌服务时复用 `@toonflow/server/app`，不导入独立启动入口。
- 由宿主确定数据目录。`createApp` 在加载配置实例和路由前确定 `TOONFLOW_DATA_DIR` 与启动模式。独立服务和桌面端开发时默认使用仓库根目录的 `data/`，该目录必须由 Git 忽略。安装包、移动端和容器按各自入口选择可写位置。不依赖 `process.cwd()`，不把数据写入会被更新替换的程序资源。
- [主机启动配置](apps/server/src/utils/multiTenant/startup.ts)保存在数据目录的 `startup.json`。服务端进程启动时确定 `standalone` 或 `multiTenant`，运行期间不切换。路由通过 `u.multiTenant.isEnabled()` 判断。单网页版使用独立的浏览器构建入口。
- `conf` 仅在 [`src/utils/conf/index.ts`](apps/server/src/utils/conf/index.ts) 初始化，文件权限保持 `0o600`，路由使用 `u.conf`。单机使用 `settings.json`，多租户宿主使用 `multiTenantSettings.json`。多租户个人偏好按账号存储。单网页版设置由[浏览器适配层](packages/webHook/src/settings.ts)持久化。
- [`GET /api/settings/get`](apps/server/src/routes/settings/get.ts) 和 [`PUT /api/settings/save`](apps/server/src/routes/settings/save.ts) 通过响应头 `X-Toonflow-Settings-Revision` 返回修订号。单机串行保存完整 `settings` 快照，`expectedRevision` 可选。多租户只读写当前账号允许的偏好字段，保存必传 `expectedRevision`。修订冲突返回 `409`，前端重新读取并合并后再保存，禁止用旧快照强行覆盖。
- 进程内单例、队列和文件锁只协调本进程。多实例部署按多租户规范处理共享存储、并发写入和迁移。

### 代码组织与路由

- `@/` 指向 `apps/server/src/`，业务代码优先使用该别名。工具放在 `src/utils/` 对应业务目录，通过 `src/utils.ts` 暴露，路由统一 `import u from "@/utils"`。中间件和响应格式放在 `src/lib/`。简单接口直接在路由中实现，不额外堆叠分层。
- 第三方库按包名导入，新增 Node 内置模块用 `node:` 前缀，仅类型引用用 `import type`。使用双引号、分号和两空格缩进，按导入、必要声明、接口注册与导出组织文件。移除未使用的导入和变量，不添加无意义的异步包装。
- **一个接口一个文件。** `src/routes/` 下的 `.ts` 文件只放路由。按业务分目录，文件名不重复目录语义。每个文件只注册一个 HTTP 方法和路径，默认导出 Express Router。读取与保存拆开。
- [`src/core.ts`](apps/server/src/core.ts) 根据相对路径生成 `/api` 路由。URL 用 `/` 分隔，大小写与文件路径一致，`index.ts` 对应所在目录。文件内注册 `"/"`，HTTP 方法由注册语句决定。
- 改路径或方法前搜索并同步更新所有调用方，核对单网页版对应处理逻辑，避免误改配置和静态资源路径。增加、移动、重命名或删除路由文件后，在 `apps/server` 执行 `bun run routes`。**禁止手改生成的 `src/router.ts`**，不依赖启动、监听或构建来补齐路由。

### 校验、响应与错误

- 外部输入使用 [`validateFields`](apps/server/src/lib/middleware.ts) 和 Zod，规则放在所属接口。默认校验 `body`，查询和路径参数显式指定 `"query"`、`"params"`。中间件不回写解析结果，需要默认值、转换或裁剪时显式处理。
- JSON 响应复用 [`success` 和 `error`](apps/server/src/lib/responseFormat.ts)，保持 `{ code, data, message }`。两者只包装响应体，HTTP 状态通过 `res.status(...)` 设置。未匹配的 `/api/*` 返回统一 JSON 404。
- 普通异常交给统一错误中间件。请求解析、文件系统错误和按请求语言返回的说明集中由 `errorFromCause` 处理。自定义系统错误说明时新建带 `status` 的错误，按需保留 `cause` 和 `code`，不改原错误的 `message`。写入失败不得返回成功。
- NDJSON、SSE 等响应已发送头部时，沿用流内错误处理并释放资源。写入流的错误说明及多租户成员可见的内嵌错误统一使用 `errorFromCause(cause).message`，不得泄露服务端路径。
- 进入模型上下文和工具卡片的错误用 `toolErrorMessage(cause, cwd)`。多租户工作区路径转为相对路径，保留可用于纠正参数的校验信息。中断原样抛出。

## 验证与交付

- **软件测试由软测人员负责，仓库不新增测试或自检代码。** 包括 `.test.ts`、`.spec.ts`、`scripts/check.ts`、`check*.ts` 等。按用途判断，不通过改名、临时文件、mock、fixture、测试专用导出或封装绕过。业务源码和注释中不嵌入测试断言、自检脚本或 DevTools 自检代码。
- 不新增测试框架、测试依赖、测试或自检脚本和 CI 自动测试入口。不把检查、安装依赖或准备环境隐式绑定到开发、构建或其他命令。
- **运行时业务校验必须保留。** 入参、权限、路径边界、文件冲突保护、更新检查、安装环境检测和产品调试功能不因名称含 `check`、`assert` 或 `debug` 而移除。
- 按改动范围显式执行已有类型检查、构建和必要的手动验证。命令以对应 `package.json` 为准，执行前确认目标平台和副作用，遵守实验平台限制。配置与数据读写使用隔离的临时目录和数据源，避免覆盖真实用户配置。
- 服务端改动按需做 HTTP 验证。涉及设置读写时核对保存、读取和非法输入。
- 交付时如实说明实际验证过的平台、模式和环境，以及受影响但未验证的部分。类型检查或构建通过不能代替功能、接口、持久化或跨平台验证。

### 常用命令

| 用途 | 执行目录 | 命令 |
| --- | --- | --- |
| 开发运行 | [仓库根目录](package.json) | `bun run dev` |
| 独立服务编译运行 | 仓库根目录 | 先 `bun run build`，再 `bun run start:server` |
| 单网页版构建 | 仓库根目录 | 静态站点用 `bun run build:browser`，单个 HTML 文件用 `bun run build:html` |
| 服务端检查与构建 | [`apps/server`](apps/server/package.json) | 按需执行 `bun run typecheck`、`bun run build` |
