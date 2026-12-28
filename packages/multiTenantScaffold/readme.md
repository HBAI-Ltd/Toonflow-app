# 多租户模块脚手架

`packages/multiTenantScaffold` 和 `packages/multiTenant` 是同级目录。前者提供生成器、构建工具和公共运行时，后者只放独立业务模块。公共包名为 `@toonflow/multi-tenant-scaffold`。

在仓库根目录用 Bun 创建独立工作区。下例的 `tenantSample` 是模块名。

```sh
bun run create:multiTenant tenantSample full
bun install
bun run --cwd packages/multiTenant/tenantSample typecheck
bun run build:multiTenant tenantSample
bun run package:multiTenant tenantSample
```

进入模块目录也可以直接执行 `bun run dev`、`bun run typecheck`、`bun run build` 和 `bun run package`。开发时用 `bun run dev:multiTenant tenantSample` 持续监听，按 Ctrl+C 停止。文件修改触发本地重建，不改站点配置。

## 选模板

| 第二个参数 | 生成的入口 | 示例行为 |
| --- | --- | --- |
| `full`（默认） | Admin、成员端、服务端 | 成员查看版本，管理员还能刷新项目创建计数 |
| `admin` | Admin | 运营管理菜单和模块信息页 |
| `member` | 成员端 | 首页操作和设置面板 |
| `server` | 服务端 | 受角色限制的状态接口和一个事件订阅 |

生成位置为 `packages/multiTenant/<name>/`。模块名用小驼峰，最长 64 个字母或数字。生成器拒绝覆盖同名目录和使用系统保留名。新建企业模块无需编辑宿主清单或其他模块源码。模板内的项目计数只是订阅示例，只统计当前服务实例收到的 `project.create` 成功事件，卸载或重启后归零。它不导入项目管理包，也不读取项目表。

## 轻量扩展入口

- `multiTenantConfig.ts` 用 `@toonflow/multi-tenant-scaffold/build` 的 `createMultiTenantConfig(config, import.meta.url)` 声明模块名、包名、入口、角色、接口、总线事件和成员端权限。新功能默认用目录名作为 `name`，替换已有功能时可以保持原槽位名，入口可使用独立的 `version`，省略时使用 `package.json` 中的版本。独立包默认使用 `custom.<name>`。
- `src/server/index.ts` 从 `@toonflow/multi-tenant-scaffold/runtime` 导入 `defineTenantServer`，默认导出工厂。状态留在工厂内。按需返回 `handle`、`onEvent`、`prepare`、`probe`、`beforeUnload` 和 `dispose`。服务端构建为自包含 CommonJS，宿主不提供 `require`。不要引用 Node 内置模块、宿主源码、数据库入口或兄弟模块。
- `src/admin/index.ts` 默认导出 `AdminModule`。路由、菜单与组件在包内登记，默认路径使用 `tenantExt` 前缀，避免与已有后台页面重名。
- `src/member/index.ts` 默认导出 `UserModule`。在 `memberUi.points` 与 `memberUi.actions` 声明需要的挂载点和操作检查，公开枚举为 `memberPoints` 与 `memberActions`。可通过 `entries.activate` 提供 `TenantActivate` 入口，使用 `signal` 和 `onDispose` 释放资源。
- 页面复用宿主的 Vue、Vue Router 与 Element Plus。页面和样式合在一个 UMD 中，请使用作用域样式并内联额外资源。可选插件字典放在模块自己的 `i18n/`，按需在仓库根目录执行 `bun packages/i18n/src/extract.ts packages/multiTenant/tenantSample`，构建不会自行抽取或翻译文案。

## 轻量扩展的权限与事件

`roles` 指定允许登录访问的 `admin`、`user`。GET 路径放入 `paths`，POST 放入 `posts` 并明确字段类型。声明使用全小写的 `/api/multitenant/<模块名小写>/extensions/<操作>`，只有当前模块的路径可用。请求方的身份由宿主提供，敏感返回字段还要在 `handle` 里按角色判断。

```ts
paths: ["/api/multitenant/tenantsample/extensions/status"],
posts: [{
  path: "/api/multitenant/tenantsample/extensions/update",
  fields: { enabled: "boolean" },
}],
events: [{ name: "project.create", mode: "observe", order: 100 }],
memberUi: { points: ["home.menu", "settings.panel"], actions: [] },
```

上面展示了声明格式。只声明已实现处理函数的接口和事件。事件属于站点服务级订阅。观察者接收 `committed` 或 `failed`。前置检查使用 `guard`，收到 `before` 时必须返回 `{ allow: true }` 或 `{ allow: false, message }`。已经完成的扣费、回调等只读事件不允许加前置检查。模块停用后撤回它的处理器，业务规则留在模块里。

## 完整业务入口

预装包和企业包使用同一个生成器、构建器、版本格式及加载器。由包声明接入方式，不根据作者或包名前缀区分权限。

- `api: "extension"` 是生成模板的默认值，适合增加界面、扩展接口或订阅事件。接口授权见上节。
- `api: "module"` 适合完整实现或替换一个业务服务。`entries.server` 必填，默认导出 `HostModule`，在其中声明 `access`、`events`、`prepare` 等，按需提供 `probe`、`beforeUnload`、`dispose`。`name` 必须和配置的槽位一致。此模式不填轻量扩展的 `paths`、`posts`、`events`。
- `routes: [{ directory: "server/routes", prefix: "example" }]` 把包内默认导出的 Express 路由编入该版本的 Router。`index.ts` 挂在当前目录，`[id].ts` 对应 `:id`，上例统一挂在 `/api/multiTenant/example` 下。权限和兼容路径随当前包维护。
- `provides` 列出能力名。提供者通过服务端具名导出实现能力，调用方通过 `getCapability` 或 `requireCapability` 按当前请求的版本查找。同一能力只能有一个活动提供者。成员端若需定位服务，可由服务适配器声明 `memberBase`。菜单分组由 Admin 入口的 `groups` 提供。可用 `shortTitle()` 指定侧栏收起时的简称。相同 `group` 的可见菜单合并展示，只有一项时点击分组直接进入。分组信息和排序由各包声明。
- 一个页面有多个分区时，在菜单项的 `searchLinks()` 返回 `{ label, query, keywords? }` 列表。搜索命中后，后台打开该菜单的命名路由并传入 `query`。由模块读取查询参数并切换分区，隐藏或停用后入口会随菜单消失。
- 可从 `@toonflow/multi-tenant-scaffold/admin/routes` 引入 `useAdminSection`。例如 `const { section, selectSection } = useAdminSection(["list", "settings"])`，首项是默认分区。按钮放在 `.adminPage .adminTabs` 内，选中状态用 `aria-pressed` 表示。需要保留未保存输入的面板可用 `v-show` 切换，写操作仍由模块独立处理。
- 新站点首次登录后的设置在 `setupPrompt` 声明 `afterLogin: true` 和 `order`，多步模块用 `steps` 列出步骤名。可见菜单的 `setupGuide()` 返回本菜单负责的步骤数组，每项提供 `title`、`description` 和 `component`，多步时另填对应的 `key`。Hello 按清单顺序显示页面，传入与后台相同的参数和 `setupStep`（单步为 `default`）。模块自行读写配置并通过 `defineExpose` 暴露 `setupStatus`。操作中设 `busy`，编辑未保存设 `dirty`，两者都阻止切换。缺少必要配置时用 `message` 说明如何补齐，仍可跳过或结束引导。
- 总览数字可用 `OverviewStat.to` 指向本模块当前可见的命名路由。账号列表可通过 `#summary="{ account }"` 提供窄屏摘要，沿用 `#actions`，省略摘要则保留原表格。
- SDK 类型通过 `@toonflow/multi-tenant-scaffold/host/*` 引入，运行时由宿主提供相同的数据库连接、请求上下文和总线。不要导入 `apps` 源码或其他业务工作区。完整模块有宿主权限，不能将 SDK 当作沙箱。
- `multiTenantConfig.ts` 可以默认导出一个配置或一个配置数组。`name` 是运行时槽位，`packageId` 和版本标识一种实现，目录名是构建时选中的工作区。`bundle: true` 表示纳入可信的默认部署，同一槽位只允许一个默认实现。`required: true` 在默认清单中禁止停用，仍可换到已批版本。`priority` 控制准备顺序。`displayName`、`description`、`disableNotice` 随包下发到 Admin。
- `bun run build:multiTenant` 构建基础服务、两个页面壳并发现所有包。默认安装清单写入 `build/multiTenant/installed.json`，所引用的各版本位于 `bundled/<清单摘要>/`。请用 `bun run stage:multiTenant` 生成独立交付目录，禁止将整个开发目录直接打包。旧版平铺的业务 UMD 不能替代新清单。请只从可信工作区生成默认清单。
- 使用 `bun run build:multiTenant "projects:*"` 构建工作区所有入口，或用 `bun run build:multiTenant projects:team` 精确构建。开发监听、构建和打包采用相同的选择规则。短名称须能唯一确定工作区或槽位，打包一次选一个入口。

## 交付与运行约束

- 通版执行 `bun run build:multiTenant` 后运行 `bun run stage:multiTenant`，输出 `build/distributions/<随机目录>/multiTenant`。桌面和容器同样使用这个清单。通版不会读取站点审批变量。交付目录只含引导文件、安装清单及其引用的核验文件。开发包、草案和旧摘要请留在构建机。
- 站点候选目录与上线目录分开。使用 `--site` 时只复制同一站点已批准的版本，不沿目录扫描。`modules.json` 属于部署者，需另行配置。手工封装的原始文件进入 `build/multiTenantManual`，不能自动上线。
- 入口的 `dataVersion` 声明写入版本及可读范围，例如 `{ writeVersion: 1, readRange: "1-2" }`。范围需包含自身版本。与部署基线或当前版本不互读时拒绝切换。它不执行数据降级，迁移仍由模块负责。
- 受信任的默认配置可用 `contract` 声明具名方法、同步无参工厂返回的方法、成员接口和授权路径。工厂须无副作用。启动前先检查角色、提供能力和协议，准备后再检查工厂结果与 `probe`。`required` 声明的槽位常驻，允许兼容实现接管。
- 只有独立管理页面可在默认配置显式声明 `allowPageOverride: true`。安装并启用同槽位、仅管理员可见的可信页面后，沿用受信任的后台访问声明。完整替换时服务器与页面来自所选包。需要共用单机编辑器的页面可以使用 `admin/sharedPanel`，仅能加载 Web 主动公开的面板。
- 模块复用公共译文，自己的 `i18n` 字典优先。会员页面可用 `policies` 对已发布的成员能力提供会话策略，卸载时关联信号会取消。应将脚本执行权限和业务访问权限分开检查。
- 请求首次使用路由、能力或事件时固定版本。切换遇到相关事务会返回 409，请在操作完成后刷新并重试。文件写入许可保持到 `finish` 结束。后台任务需要由模块在 `beforeUnload` 自行协调。长期无关请求可以继续运行。

## 从管理后台手动安装

每个业务入口生成一个 `<name>.mt.js` 安装包，纯前端、纯服务端和前后端组合模块都使用同一种格式。文件名取运行槽位 `name`，例如 `projects:team` 生成 `team.mt.js`。官方模块和企业模块共用这套流程。

1. 开发时运行 `bun run build:multiTenant <name>`。安装包位于 `build/multiTenantDev/<工作区>/`，当工作区名与槽位名不同时，再分一层 `<槽位>/`。
2. 交付时运行 `bun run package:multiTenant <name>`。命令打印安装包路径 `build/multiTenantReleases/<packageId>/<version>/<name>.mt.js`。每个版本只发布一次，更新前请递增版本号。
3. 超管进入 **扩展管理 → 模块管理 → 手动安装**，选择或拖入一个 `.mt.js` 文件。单个文件上限为 32 MiB。
4. 核对模块标识、包名、版本、访问角色和是否包含服务端代码。只安装可信来源的包，服务端代码启用后以服务进程的权限执行。确认安装后仍保留原运行状态，可立即启用，也可稍后再从列表启用。已有实现可以在详情里切换版本。
5. 该流程无需预登记版本、设置环境变量或重启。脚手架将角色、接口、事件和成员端入口写入清单。站点只登记超管确认的版本，保留安装人、时间和摘要。本机存储的安装文件在数据目录的 `multiTenant/modulePackages/` 下，共享存储的安装文件在存储根的 `modulePackages/` 下。备份时请与数据库一并保留。

多进程共用同一 MySQL、文件存储、站点标识和主密钥。只需上传一次。各进程按数据库修订更新可选版本，启用前校验清单与入口摘要。单独打开的页面可能要等下一次刷新。首次从旧版升级时，先启动保有全部手装文件的实例，由它将已登记且校验通过的旧包补到共享存储，再启动其余实例。旧包分散在多台机器时，先按站点和摘要归集到该实例，遇到文件冲突先核对安装记录。

安装包首行是 `toonflowTenantPackage` 注释，包含清单、摘要和可选的服务端代码。正文为前端 UMD，纯服务端模块的正文为空。Admin 预览和服务端安装分别校验文件，启用时才加载。服务端按清单拆分保存，只向浏览器发送页面入口。请勿将完整安装包放在公开静态资源目录。旧版组合模块的页面文件缺少服务端代码，需要用新版脚手架重新打包。已安装版本仍按原有运行格式加载。

若需在构建阶段预置指定站点的版本，仍可使用 `--scope <site>` 和 `stage:multiTenant --site`。这种部署方式使用 `TOONFLOW_MODULES_SCOPE` 与 `TOONFLOW_MODULES_APPROVALS`。部署清单 `modules.json` 显式锁定的槽位继续由部署方维护。

## 发布修复包

已发布的模块出现问题时，在当前版本上修复，保持 `name` 和 `packageId` 不变，递增版本号，例如从 `1.1.0` 升到 `1.1.1`。按上面的步骤重新打包，在后台安装并切换到修复版。无需卸载当前模块、覆盖原包或预装回退包。

- 只改页面或业务逻辑时，保留完整迁移历史，无需新增迁移。要修正已生效的表结构时，追加迁移，保留已发布的迁移和原有数据。
- 数据契约互读且数据库迁移历史兼容，才能在线切换。涉及不兼容的表结构变更时按整站升级步骤处理。仅在应急时考虑切回兼容版本。切换不会撤销已执行的迁移，缺少这些迁移的旧包无法启用。
- 搬库前启用保有数据的模块，若发现未复制的非空表，迁移会中止，原库继续使用，重试需另选空库。

## 停用、卸载和重装

在 **扩展管理 → 模块管理 → 功能模块** 中，超管可以在模块行或详情里选择 **卸载**。确认框会显示影响范围和模块自己的停用提示。

- **停用** 保留该模块的已安装版本，可直接再次启用。
- **卸载** 作用于本站的一个模块标识，包含该标识下的所有已安装版本。同一工作区中的其他模块标识不受影响。运行中的模块会先通过卸载检查，再撤下菜单、页面、接口和事件监听。如果仍有相关请求或任务占用，先等待任务完成，再刷新重试。
- **重装** 预装模块在列表中显示为「未安装」，可点「重新安装」。手动上传的版本需重新选择对应的 .mt.js 安装包。安装完成后可选择立即启用或稍后启用。
- 站点保留模块设置、业务数据和历史登记。卸载提交后只清理本机存储中本站上传的模块文件，保留共享存储中的对象和只读发行包。若遇到无法清理的本地文件，后台显示提示，重启也不会自动恢复该模块。
- 站点明确锁定的入口、标记为必需的模块和宿主基础服务不提供此操作。画布节点继续由插件管理维护。

## 替换某家企业的空间管理

1. 将 `packages/multiTenant/space` 源码复制为同级的 `customerSpace`，跳过 `node_modules` 和构建产物。把 `package.json` 的工作区包名换成唯一名称，修改版本号，并把 `dev`、`build`、`package` 脚本最后的工作区参数改为 `customerSpace:space`。
2. `multiTenantConfig.ts` 保留 `name: "space"`、接口前缀、能力契约与兼容的数据迁移。把 `packageId` 改成 `custom.customerSpace`，设置 `bundle: false`，按需修改显示名、前端和服务端实现。
3. 在根目录执行以下命令。

```sh
bun install
bun run --cwd packages/multiTenant/customerSpace typecheck
bun run package:multiTenant customerSpace:space
```

4. 在目标站点按上节手动安装并启用版本。Admin 可在该槽位切换默认版本与企业版本，也可停用。每次只加载选定实现，不会在后台继续运行默认包。需要随企业部署预装时，改由可信构建流程仅为该实现开启 `bundle`。
5. 切换保留数据库和文件。后续修复沿用该企业模块的包名和槽位，按「发布修复包」递增版本并交付。
