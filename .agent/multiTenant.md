# 多租户开发规范

本规范适用于多租户相关的架构、数据源、身份、项目、设置、存储及迁移开发，与根目录 `AGENTS.md` 共同遵守。多租户模式下的分域设置、项目授权和部署边界按本规范执行；原有独立模式继续保持兼容。根规范中的线上资源保护、命名、文件操作入口、路由及测试边界继续适用。

本文件记录开发约束，不代表相关功能已经实现，也不授权一次性实现全部规划。按用户当前明确要求的阶段开发。

需求背景、用户明确要求、设计基线、待定事项及交接时的实现状态见 [multiTenantContext.md](multiTenantContext.md)。开始工作前一并阅读，区分需求共识、技术建议与实际完成内容。

模型网关、计费、供应商维护等章节写于旧方案时期，其中“公开创作入口”“私有管理接口”“超管”等表述统一按新入口理解：不再有私有端口与公开端口之分，管理接口只允许管理员角色，成员返回 `403`，未登录返回 `401`。

## 产品与部署边界

用户在 2026-12-02 重定方向：此前把多租户做成单机模式上的运行时开关、让超管等同本机用户的设计作废。本节及下面三节是当前有效的边界，背景见 [multiTenantContext.md](multiTenantContext.md) 的“2026-12-02 方向重定”。

- 使用者只有两类：小团队（没有公网和服务器，由一台电脑以多租户模式启动，其他成员经内网 IP 访问）与公司（有公网 IP 和 Linux 服务器，成员经公网 URL 访问）。两种场景结构相同，只有主机和网址不同，不为其中一种另写业务逻辑。
- 运行模式在进程启动时确定为单机或多租户，运行期间不切换。两种模式的数据互不读取：多租户模式不读写 `settings.json` 和用户自选的本机目录，单机模式不读写多租户数据区。
- 多租户共用同一站点和端口，成员访问根地址，管理员访问随机独立路径。两端都须用对应角色登录，不提供本机特权、私有端口或凭路径免登录。
- 数据必须聚合在主机的多租户数据区，例如项目文件；配置必须是公共的，由管理员统一维护，成员不能在自己的设备或账号下额外安装插件、供应商或模型。
- 租户是数据与权限边界，用户是登录身份，设备是接入方式。站点身份只有管理员与成员两种角色。团队在创作端侧栏独立管理，队长是负责统一付费的普通账号，可把本人指定的项目共享给本队成员。入队不开放其他个人项目。
- 沿用 Bun、TypeScript、ES Modules 和 Express。关系数据通过 Kysely 统一访问（2026-12-04 由 Drizzle 换成 Kysely，用户要求“一个抽象的 ORM”），同时支持 SQLite 与 MySQL 8.0：表定义、查询和迁移都只有一份，不因部署环境另写一套业务逻辑。
- 每个应用实例由一个 Bun 进程调用一次 `createApp`，管理员和成员共用该应用及会话机制。桌面与普通独立服务仍为单进程。多租户 Linux 部署可由 PM2 在同一台机器运行两个独立实例，机内 HAProxy 按实例保持连接归属，对外仍共用一个站点入口。启动程序位于 `apps/server/src/clusterWorker.ts`，部署配置位于 `deploy/multiTenant/`。
- 第一阶段允许单实例部署，但身份、项目归属、设置和任务状态的设计必须允许后续多实例、负载均衡及独立 Worker。按实际阶段引入共享会话、队列和事件设施，不提前搭建无需求的集群。

## 包结构与依赖边界

- `packages/multiTenant` 仅为独立包的分组目录，本身不是工作区包，不放总包 `package.json` 或聚合源码入口。其下每个目录均是独立工作区包，拥有自己的 `package.json`、公开导出、依赖及类型检查配置。结构与画布的节点一样：一个共同的基座，加上只依赖基座、互不相干的功能模块（2026-12-10 用户：“为什么不是和前端的画布一样有一个共同的基座”）：

```text
packages/
  multiTenantScaffold/  # @toonflow/multi-tenant-scaffold，提供脚手架与公共运行时
    build/              # 模板、创建、监听、构建与打包
    admin/              # 后台外壳、共用版式、账号列表骨架
    member/             # 登录页、成员账号页外壳与扩展接口
  multiTenant/          # 业务模块工作区
    auth/        # @toonflow/multi-tenant-auth：账号管理模块——后台新增成员账号、启用禁用、重置密码、开关注册（没有自己的表，能力来自基座的账号）
    projects/    # @toonflow/multi-tenant-projects：项目模块——项目登记、回收站、彻底删除
    space/       # @toonflow/multi-tenant-space：空间管理模块，负责空间上限与占用
    platform/    # @toonflow/multi-tenant-platform：平台设置模块——站点、创作端维护、操作日志
    market/      # @toonflow/multi-tenant-market：社区模块——数据来源（社区内容走云端还是本站）、本站作品投稿与审核、投稿文件，成员端的“我的投稿”（member/）
    models/      # @toonflow/multi-tenant-models：模型服务模块——供应商、显式模型路由、熔断，以及统一模型网关（分派、报价、计费编排）
    billing/     # @toonflow/multi-tenant-billing：账务模块——模型定价、钱包、流水、预占与结算、充值、支付驱动、兑换码
```

- 模块互不侵入（2026-12-10 用户：“你目前模块有交叉侵入的情况，要重新设计架构，不允许交叉入侵，而是单独模块抽象的，方便我后续新增，删”）。四条规则，新增或修改模块时都要守住：
  1. 模块自己的东西全在自己包里：表类型、查询和迁移（`tables.ts`），页面可引用的纯契约（`config.ts`），自己接口的访问规则（创建函数返回的 `access`），后台页面（`admin/`），成员端的界面（`member/`）。别的模块和基座里都不出现它的表名、页面和文案。功能也归所属的模块，不寄放在别的模块里：默认空间上限由空间管理模块维护。
  2. 业务工作区只依赖脚手架、公共契约和基础库，不引用兄弟模块和宿主源码。跨模块协作使用当前请求的能力注册表或总线。可选能力缺席时由调用方处理该功能的降级。
  3. 模块不往别的模块的页面里加内容，页面之间也没有“扩展点”。要按账号做事的模块（空间上限、余额）在自己的页面里用基座的账号列表骨架，自己加列和操作。2026-12-10 做过“用户管理页扩展点”（别的模块往用户管理页登记设置行、列和操作），用户指出“你的空间管理和账号管理不就交叉在一起了吗”，已整个删掉，不要再做回去。
  4. 业务模块通过自己的 `multiTenantConfig.ts` 声明入口、能力、版本标识、权限和显示信息。宿主和脚手架不按发布方分支，不维护业务包名、子槽位、路由和菜单名单。
- 基座的内容：
  - 数据基础（`database.ts`、`connection.ts`、`columns.ts`、`queries.ts`、`secret.ts`、`bunSqlite.ts`）：基座是唯一依赖 Kysely 的包。模块经 `openModule<表类型>(dataDirectory, { name, migrations })` 取得只带自己表类型的入口（`db`、`mysql`、`locked`），列类型、JSON／布尔取值、LIKE 转义、唯一冲突识别用基座导出的小工具（`columnTypes`、`engine`、`createIndex`、`toJson`、`fromJson`、`flag`、`numeric`、`like`、`isDuplicate`、`changed`、`count`），用到的 Kysely 导出（`sql` 与类型）也从基座转出；密钥类内容的加密用 `createSecret`（各模块用自己的用途名）。同一数据目录只打开一次，所有模块共用一个连接（SQLite 一个连接、MySQL 一个连接池），还没有数据源配置时不缓存。
- 账号（`accounts.ts`、`accountTables.ts`）：`useAccounts(dataDirectory)` 是同一数据目录唯一的账号服务，管账号表、密码、登录会话、注册开关、个人偏好。模块只用其中的账号目录 `useAccounts(dataDirectory).directory`（`find`、`names`、`activeUsers`、`search`，只读）。迁移记录表沿用建表时的名字 `multiTenantAuthMigration`（模块名 `auth`），已有的数据库不用重建。
  - 访问策略（`access.ts`）：`createAccessPolicy` 的判断逻辑、规则类型，以及模块在服务端的约定 `ModuleService`（`name`、`access`、`prepare`）。
  - 后台这一侧（`admin/`）：外壳 `index.vue`（登录、侧栏、页面标题、各页共用的版式 `.adminPage`、`.settingCard`、`.settingRow` 等，接收宿主交来的模块清单）、总览页 `overview.vue`、路由 `routes.ts`（`adminRoutes(模块清单)`）、模块约定 `types.ts`（`AdminModule`、`AdminRequest`、`adminShellKey`）、账号列表骨架 `accountList.vue`、页内跳转 `routeLink.vue`。
  - 后台页面里的跳转用 `@toonflow/multi-tenant-scaffold/admin/routeLink`（用法同 `router-link` 的 `to`），不用 `router-link`：它渲染成不带 `href` 的链接，桌面端的 WebView2 悬停带 `href` 的链接会在左下角显示整条地址，Electrobun 关不掉。
  - 成员这一侧（`member/`）：登录与注册页 `index.vue`、成员账号页外壳 `account.vue`（账号卡片、修改密码、退出登录，接收宿主交来的模块清单）、`passwordDialog.vue`、约定 `types.ts`（`UserModule`、`UserSession`、`UserRequest`、`AccountSectionProps`）。设置弹窗关掉时账号页只是隐藏、不卸载：`AccountSectionProps` 带 `visible`（账号页所在的弹窗是否打开），`account.vue` 接收 `visible` 并转给各区块，区块在重新可见时自己刷新（账务的钱包就是这样做的）。
  - 基座不得依赖 `apps/server` 的内部模块、路由或 `u.conf`，也不引用任何模块包。
- 账号列表骨架（`@toonflow/multi-tenant-scaffold/admin/accountList`，相当于画布的节点骨架）：成员账号的搜索、分页和“账号”一列由它提供，数据来自基座的 `/api/multiTenant/accounts/list`。模块在自己的页面里用它，经插槽加自己的内容：`filters`（工具栏里多出的筛选）、`columns`（`el-table-column`）、`actions`（行上的按钮，拿到 `account` 与 `disabled`）；每读到一页发 `loaded`，模块据此按这一页的账号编号批量读自己要显示的值（接口用 POST 提交账号编号，在模块的 `access.unaudited` 里声明不记操作日志）；保存后调骨架的 `reload()`，新增账号后调 `reset()`。用户管理、账号空间、账户余额和导入项目选人窗口共用此组件。导入时用 `status="enabled"` 和 `fixedStatus` 固定成员范围，重置时只清空搜索。
- 每个模块包的样子（以账务为例）：

```text
packages/multiTenant/billing/
  multiTenantConfig.ts  # 声明页面、服务、路由目录和发布信息
  server/index.ts       # 默认导出 HostModule，提供生命周期、事件和能力
  server/routes/        # 由脚手架编入该版本的 Express 路由
  index.ts              # 包内服务实现
  config.ts       # 页面可用的纯契约（schema、类型、单位），不引入数据库或服务端模块
  tables.ts       # 自己的表类型、迁移和查询
  admin/          # 后台页面与登记：index.ts 默认导出 AdminModule（路由、菜单、总览上的内容、操作名称），页面文件都在这里
  member/         # 成员端的界面与登记：index.ts 默认导出 UserModule（成员账号页上的区块）
  tsconfig.json / tsconfig.web.json   # 服务端文件与页面分开做类型检查（typecheck 脚本两个都跑）
```

- 各包按需提供纯契约、服务、后台与成员入口。宿主不依赖业务包的源码导出。页面不导入服务端、数据库驱动、连接凭据或其他模块。
- 跨模块取数的约定：列表里的账号名不连表，查完一页后用账号目录的 `names(这一页的账号编号)` 取；按账号名搜索时先 `search(关键字)` 得到账号编号，再按编号筛选（`ACT:` 最多取 500 个匹配的账号）。模型服务传递路由、请求、计费快照与可信用量，账务模块的 `modelBilling` 负责选价、报价、预占及结算。钱包只处理金额和 `details`。结算按预占时冻结的价格和实际用量计算，超过预占额由钱包封顶。价格与余额共用账务契约 `billingUnit`（Credits）。
- 服务端组装在 `apps/server/src/utils/multiTenant/`。`catalog.ts` 仅登记基础服务与外壳。`release.ts` 读取受信任的默认安装清单和站点审批，校验摘要，加载选定版本。`registry.ts` 将实例、能力、权限和事件总线绑定到同一请求快照。
  - `serverSdk.ts` 向完整模块注入 `@toonflow/multi-tenant-scaffold/host/*` 契约对应的共享实例。`control.ts` 提供身份检查和访问控制。业务模块在包内创建服务，自己维护适配器和生命周期。
  - `accounts.ts` 保留登录会话、本人密码和账号目录等基础身份能力。注册入口通过当前提供者处理开放注册策略。
  - `runtime.ts` 负责请求入口与授权。包内 `server/routes` 等路由目录由 `multiTenantConfig.ts` 指定，随版本装卸。`apps/server/src/routes/multiTenant` 只保留宿主公共接口，不为独立业务包增删文件。
  - 创作端通过能力契约或总线接入。项目归属与成员操作由工作区提供，后台项目管理可单独停用。空间限额检查随空间包的写入事件监听生效或退出。基础身份和个人偏好保留在宿主。
- 访问规则：模块在自己包里声明 `access`（`public` 不用登录、`shared` 管理员和成员都能用、`user` 只有成员能用、`unaudited` 不记操作日志），路径相对于自己的接口前缀，所以管不到别的模块的接口；模块里没有列出的接口只有管理员能调用。每条规则写成“路径”或“方法 路径”，方法可用逗号列出几个，路径以 `/*` 结尾表示它和它下面的全部路径。
- 前端按照服务端返回的版本清单和当前角色加载 UMD。Admin 的名称、说明、版本、停用提示、事件监听和菜单来自当前模块元数据与页面导出。成员端只加载获准的入口，按能力查找提供者。
- 成员端独立侧栏页面用 `home.page`，项目页操作区用 `project.actions`，由模块在 `memberUi.points` 声明并提供挂载。页面通过 `openProject` 事件请求宿主校验并打开项目，通过 `projectCover` 插槽显示封面。后台菜单可用 `contextKey` 声明可接收的查询参数，其他页面只从当前可见菜单生成对应链接。查询参数和前端刷新通知只用于定位和重读，服务端仍校验当前身份与访问范围。
- 后台模块通过 `AdminModule` 声明菜单分组、路由、总览区块、操作名称及可选的 `setup`。共用外壳提供布局、总览及 `adminShellKey`。独立业务页面归所属包，空间管理和项目管理分别维护。
- 新建模块使用 `bun run create:multiTenant <name> [full|admin|member|server]`。轻量扩展工厂和完整服务适配器使用相同的构建、发布和版本选择流程。详见[脚手架说明](../packages/multiTenantScaffold/readme.md)。
- 按站点发布使用 `bun run package:multiTenant <工作区或子槽位> --scope <站点>`，默认预装使用可信构建生成的 `installed.json`。同一槽位只运行一个版本。修改部署审批或默认清单须重启站点。Admin 手动安装的 .mt.js 可在线新增和切换兼容版本，共享存储的 modulePackages 分区随文件迁移，数据库保存登记和清单修订。停用时保留原有数据和迁移记录，搬库时未复制的非空业务表必须阻止切库。
- 官方和企业模块修复已发布版本时，默认保持模块标识与包名不变，递增版本号交付新包。无需预制回退包。保留已发布的迁移，修正已生效的表结构时追加迁移。兼容版本回退仅作应急处理。
- 页面通过已授权的服务端接口操作多租户能力，不直接连接数据库、不读取启动配置里的数据库连接，也不打包数据库驱动、服务端模块或连接凭据。
- 子包按功能模块划分（2026-12-07 用户：“不要为了抽离而抽离，要聚合成功能模块”，目的是“方便未来给有定制化的用户直接替换对应的子包实现”）：一个包是后台或产品里一块完整的功能，包内按需分几个文件，不为单个函数或几十行代码单独建包。原来单独成包的模型网关已并入模型服务模块，数据层、后台前端、成员端界面三个包已并入基座与各模块。定制时保持创建函数的参数与返回对象不变，整包替换即可。
- `packages/providerWeb` 为独立共享前端包 `@toonflow/provider-web`，通过公开 `formCreate`、模型编辑与供应商表单契约服务创作 Web 和超管后台；纯表单通过 props／events 及宿主注入的解析能力工作，不依赖宿主 Axios、Pinia、设置加载或路由，不将原有大设置面板整体搬入认证前后台。
- 多租户领域逻辑和管理后台专属界面集中在所属独立包，其他目录按实际业务职责逐步增加，不提前建立未要求的模块或空脚手架。
- `apps/server` 负责请求生命周期、服务 SDK、总线、审批和路由挂载。`apps/web` 按清单组装后台和成员界面。不在宿主或脚手架为个别业务包新增静态注册。
- `apps/web/src/main.ts` 只负责通用启动、挂载与错误恢复；多租户会话、登录根界面及后台根界面的接入集中在 `apps/web/src/bootstrap/multiTenant.ts`，原创作 App 初始化放在 `apps/web/src/bootstrap/creation.ts`。认证前不得加载业务设置、MCP 等有副作用的业务初始化，后续新增注册等策略继续放在对应入口，不在 `main.ts` 累积业务分支。
- 跨包调用使用包名及声明的公开导出，不穿透其他包源码，也不再使用原总包 `@toonflow/multi-tenant` 或其子路径。根 `workspaces` 必须包含 `packages/multiTenant/*`，新增包同步登记实际依赖与公开导出。
- `packages/multiTenant` 只保存源码和构建配置；运行时数据源配置、SQLite 数据库等仍放在实际数据目录的 `data/multiTenant/`，不得写入包目录或包的构建产物目录。

## 已有抽象复用

- `apps/server/src/utils/channel` 是已有的业务渠道入口。账号、钱包、子账号、插件市场、模型目录、供应商来源和社区等能力优先复用 `Channel` 契约、`getChannel()` 及现有 HTTP 适配，不为多租户重建平行的渠道抽象或绕过入口直接请求渠道服务；未要求的业务能力不提前实现。
- 渠道与数据库数据源分别管理：`TOONFLOW_CHANNEL` 选择部署使用的业务渠道，启动配置 `startup.json` 的 `database`（数据库驱动与它的配置）选择持久化数据源。宿主渠道通过公开导出接入 `packages/multiTenant` 的相应能力，包内不反向依赖宿主渠道源码。
- 多租户接入时，在已有请求入口按已认证用户与租户解析身份和渠道凭据，沿用请求级参数、令牌与取消信号；不能把全局 `settings.toonflowAccount.token` 当作所有租户的身份，也不能按请求修改部署级环境变量切换渠道。
- `packages/file` 是已有的统一文件基础入口，磁盘操作继续使用 `@toonflow/file` 与 `@toonflow/file/bun`，复用其原子写入、独占创建和路径队列；不在 `packages/multiTenant` 中复制原生文件封装或新增同职责的文件基础包。
- 租户授权、项目路径映射、对象存储适配及跨实例业务协调放在所属业务模块，按需扩展已有入口；不将租户身份、ORM、业务事务或分布式锁混入文件原语，也不因已有文件抽象就假定租户隔离和跨进程协调已经完成。

## 运行模式与本机启动配置

- 运行模式的来源按以下顺序取第一个有值的：`createApp` 的 `mode` 参数、环境变量 `TOONFLOW_MODE`（`standalone` 或 `multiTenant`）、实际数据目录下的 `startup.json`；都没有时为单机模式。
- `startup.json` 属于本机启动配置，每台主机一份，由部署者、开启流程、“文件存储”设置和后台“数据库”设置写入，结构为 `{ "mode": "multiTenant", "port": 10888, "projectsDirectory": "D:/toonflowProjects" }` 或 `{ "mode": "multiTenant", "port": 10888, "storage": { "driver": "s3", "config": { "endpoint": "…", "bucket": "…", "accessKeyId": "…", "secretAccessKey": "…" } } }`（`storage` 在单机模式下同样生效，`config` 的内容由驱动决定）；多租户的数据库另写在 `"database": { "driver": "mysql", "config": { … } }`，只在多租户模式下用，见“数据源与 ORM”。`adminPath`、`port`、`projectsDirectory`、`storage`、`database` 都可省略，`projectsDirectory` 与 `storage` 二选一。文件存在但内容无效时启动报错，不静默回退到单机模式。
- 多租户监听端口取 `TOONFLOW_SERVER_PORT`、`startup.json` 的 `port`、默认 `10888` 中第一个有值的。启动入口从 `createApp` 的返回结果读取模式和端口后监听，不各自重复判断。
- `apps/server/src/utils/multiTenant/mode.ts` 的 `isEnabled()` 是唯一的模式判断来源（`startup.json` 的结构、读写与解析规则在同目录的 `startup.ts`，属于宿主、单机模式也用，不在任何模块里；`mode.ts` 只转出并记下进程内不变的模式与项目根），运行期间结果不变。业务代码不得再读取 `settings.multiTenantEnabled`，也不得新增运行时切换模式的接口。前端只以会话 `/api/multiTenant/session` 的 `enabled`（`apps/web` 的 `publicWeb`）判断模式，各处直接引用 `@/stores/multiTenant` 的 `publicWeb`，`stores/settings.ts` 不再有 `multiTenantEnabled`；`/api/settings/get`、`/api/settings/save` 的返回不再带 `multiTenantEnabled`。
- 文件存储用本机磁盘时，项目存储位置可自定义：取 `TOONFLOW_PROJECTS_DIR`、`startup.json` 的 `projectsDirectory` 中第一个有值的，必须是绝对路径；都没有时为多租户数据区内的 `projects/`。位置不存在时启动自动创建，已有内容原样使用，不清理、不迁移；相对路径启动报错。不要指向会被更新替换的程序安装目录。首次开启向导和“文件存储”设置都能选择位置，使用同一套存储驱动与环境变量锁定规则。
- 多租户数据区位于实际数据目录的 `multiTenant/`，目标结构如下；`platform/` 在阶段三完成后才会出现，未实现前不提前创建空目录：

```text
data/
  startup.json               # 本机启动配置：运行模式、端口、文件存储（项目存储位置或云端存储）、多租户数据库
  databaseDrivers/           # 后台“数据库”页安装的外部数据库驱动 <名称>.database.ts
  settings.json              # 只属于单机模式
  multiTenant/
    multiTenant.sqlite       # 账号数据与平台配置（默认）
    modelSecret.key          # 加密主密钥
    platform/                # 平台公共配置里的文件部分（插件等），管理员维护
    model/                   # 当前服务器的内置媒体模型与运行库，管理员安装
    projects/<账号编号>/<项目名>/       # 聚合项目存储，可在启动配置里改位置
    projects/personalAssets/<账号编号>/ # 个人素材库，随项目存储一起迁移
    mediaTasks/<projectId>/  # 生成任务记录，始终在数据区内
```

- 上述 `data/` 指启动入口已经确定的实际数据目录，复用 `TOONFLOW_DATA_DIR` 与现有数据目录定位规则；不依赖 `process.cwd()`，不写入可被更新替换的程序资源目录。
- 单机模式启动不创建多租户目录、数据库，也不迁移任何数据。
- 数据库连接写在启动配置的 `database`，由数据库驱动解释（见“数据源与 ORM”）；没有这一项时是多租户数据区里的 `multiTenant.sqlite`。SQLite 的库文件名相对于 `multiTenant` 目录解析，解析后必须仍位于该目录内。2026-12-11 改成驱动后不再读取 `dataSource.json`，旧文件留着不用。
- 初始化失败应明确报错，保留已有配置、数据库和已创建内容；不得以回滚为由自动删除数据库、记录或线上对象，也不得回退到新的空库或单机模式。
- 首个管理员与找回密码：启动时提供 `TOONFLOW_ADMIN_USER` 与 `TOONFLOW_ADMIN_PASSWORD`。尚无管理员时按它们创建；已有这个管理员且密码不同时，把密码重置为参数里的值，同时解除登录锁定、让该管理员原有的登录全部失效（2026-12-04 用户要求，用于管理员忘记密码）；密码相同时不动；账号不是已有管理员时什么都不改，只在启动日志里提示。参数一直留在部署配置里时以参数为准，界面上改过的管理员密码会在下次启动被改回。两者缺失且尚无管理员时启动日志给出提示，登录接口返回尚未初始化。在主机本机的设置里开启多租户时，由开启流程设置账号密码（见下文）。密码不得写入 `startup.json`、日志或响应。
- 切回单机模式通过修改启动配置并重启完成；多租户数据区、数据库和账号全部保留，不自动合并到单机模式，也不自动删除。
- 运行模式在重启后生效。`apps/server/src/utils/multiTenant/host.ts` 提供 `/api/multiTenant/host/` 下的 `get`、`preview`、`enable`、`disable`、`setup`。`startup.json` 统一由 `utils/multiTenant/startup.ts` 的 `readStartupFile`、`updateStartupFile` 读写，后者在本机进程内串行执行读改写。端口检查与局域网地址也在这个文件。
- 谁能操作：单机模式下只接受主机本机应用页面的请求，其他设备返回 `403`；多租户模式下只有管理员可用。运行模式由 `mode` 参数或 `TOONFLOW_MODE` 指定时（`app.locals.multiTenant.locked`），开启与切回都返回 `409`，界面只显示说明、不给按钮。
- 单机向导在 `preview` 中逐项校验驱动，返回脱敏摘要，不建立数据库或存储连接。选择新库要求目标为空。已有管理员时沿用原库与原账号，换库走后台。保留未改的存储和数据库设置，不自动迁移文件。
- 部署向导先选主机。选择“另一台电脑”时直接引导到那台 Windows、Mac 或 Linux 电脑安装运行 Toonflow，重新从“设置 → 多租户能力 → 开启多租户”选择“这台电脑”。不在当前电脑继续配置、生成命令或开启站点。只有终端的 Linux 选择“远程 Linux 服务器”。
- 本机或远程服务器继续选访问方式，只有 Linux 选择直接运行或 Docker。右侧实时展示网络拓扑。Docker 放在主机内，管理员和小伙伴均通过浏览器访问。数据库、文件存储在选定或接受默认值后再出现，拓扑只接收驱动标识与展示信息。商务微信二维码在前几步常驻底部，末页在正文内独立展示，桌面固定在左侧说明下方，窄屏固定在顶部，滚动内容时保持可见。
- 本机直接运行走下述预览、保存和确认流程，网络选择只影响拓扑与说明。仅远程 Linux 和本机 Linux 的 Docker 环境生成 Bash 命令和 `.sh` 文件。不提交当前主机的预览或开启请求，命令只带所选内置驱动名，外部连接信息在目标终端输入。
- Linux 启动页可选 GitHub 官方源、GHFast、GHProxy.net 或提前上传。每次在线运行时 GET GitHub `releases/latest`，取最新正式版标签。取不到标签时读取最新发布的对应架构 Linux 稳定版更新清单。单次启动的站点包和 SHA-256 文件锁定同一标签，不绑定桌面版本。可提前放好对应版本的官方校验文件或整套文件。选择镜像时从独立线路获取校验文件。无法取得版本、缺少校验或校验失败均停止，不切回旧程序。GitHub 发布前核对 Linux x64、ARM64 两套站点包及校验文件。
- 提前上传模式在 `~/toonflowSite/` 按本机架构匹配唯一的官方站点包和同名 SHA-256 文件，不联网查询版本或下载站点包。校验后按包摘要分目录解压到 `~/toonflowSite/releases/<摘要>/build`，直接运行始终使用 `~/toonflowSite/data`。Docker 镜像按站点包摘要和构建指令复用，可单独指定可信 Debian 基础镜像源，不改主机设置。容器继续使用命名卷，启动时用本次容器 ID 把登录文件另存到运行命令账号的 `~/toonflowSite/info.txt`，权限 0600，已有不同内容时另存并提示实际路径。
- 站点包内置已校验的 Bun 和通用模块，使用 `build/server/startSite.js`，媒体工具缺失时优先从 npmmirror 安装，在线模式再尝试所选站点源，不要求用户准备 Git、Bun 或 FFmpeg。Linux 按需通过系统包管理器安装工具，选择 Docker 时包含 Docker。提前上传站点包不代表其余依赖能离线安装。
- 启动文件使用数据目录下的 `teamSite`，容器挂载命名卷。局域网使用内网 IPv4，公网使用回环地址供同机 HTTPS 代理转发，Docker 在宿主机限制发布地址。直接运行的新站优先用 10888，被占用时由系统分配空闲端口，实际端口写入 `startup.json` 和 `info.txt`，重启沿用。已有站点端口被占用时提示冲突，Docker 固定 10888。不修改防火墙或代理。只在首次建站时创建 admin 和私有登录文件 `info.txt`，已有站点不重设密码，不覆盖不匹配或未完成的配置。MySQL 需要空库及持续提供同一份 `TOONFLOW_MULTI_TENANT_SECRET`。
- 访问预览传 `{ access: true, userName? }`，由系统分配空闲端口，`TOONFLOW_SERVER_PORT` 锁定时用主机指定值。主机在内存里保留最近 32 个预览的编号、端口、后台路径和最早确认时间，发号后至少等待 5 秒。`enable` 开启前复核编号、等待时间、端口、启动参数和驱动配置，首次开启才在目标库创建管理员。与启动参数会重置密码的同名新账号冲突时，在预览和提交时提示换名。
- 新管理员只填账号。Web Crypto 随机生成 24 位初始密码，含大小写字母、数字和符号。账号、初始密码、端口、后台地址和创作地址保存到 `info.txt`，已有管理员只另存 `address.txt`，不重置密码。管理员密码不写入 `startup.json`、日志或响应。前端从首次保存返回后强制等待 5 秒，确认后才开启。浏览器只能确认已发起下载，桌面取消另存为时不启动计时。返回修改重新生成并要求重新保存。
- 切回单机把 `startup.json` 的 `mode` 改为 `standalone`，保留账号、数据库、端口和文件存储配置。重启前可撤销。单机下撤销开启会一并取消尚未执行的后台引导。
- 单机入口为创作 Web 设置的“多租户能力”（`apps/web/src/components/settings/panels/multiTenant/index.vue`）。向导按步骤收集选择，数据库和文件存储使用卡片。新站默认用本机，选项中立展示，卡片和核对摘要都要标明本机数据库与本机磁盘仅支持单实例。多实例部署需共用同一个 MySQL 数据库及同一处文件存储。文件名与目录按需展开，选择外部服务再显示驱动与表单。核对时可以返回修改单项，保存登录信息和生成启动命令的末页放大商务微信二维码，与向导页脚、设置卡片统一提示“扫码获取更优惠的模型接入价格，洽谈深度定制、资源对接与商务合作。”开启后展示访问地址，桌面支持手动重启。多租户切回入口仍在后台“系统设置”的“运行模式”。
- 单机只读发行清单内各模块声明的 `setupPrompt`，不执行多租户 UMD。声明 `afterLogin: true` 的步骤只在管理员登录后出现，不进入开启向导和核对摘要。站点名称、Logo、登录图与模型服务均在后台设置。其他模块按 `fields` 声明的文本和图片仍由宿主按槽位校验，凭据不得通过这些字段传递。
- 本机开启、部署命令或环境变量首建管理员时，按清单顺序将后台引导写入 `startup.json` 的 `setupSteps`。单步用槽位名，多步按 `setupPrompt.steps` 顺序写入 `槽位.步骤名`。仅管理员可从 `state` 读取并通过 `host/setup` 推进。已有站点不重复追加已跳过或已完成的步骤。
- 首次进入后台总览时，Hello 按已加载的可见菜单项 `setupGuide` 展示引导，缺席的模块跳过。供应商和定价模块都可用时，依次为站点设置（外观和成员注册）、选择供应商、设置单位、设置价格、成员价格、支付方式。成员价格预览当前勾选的模型与售价，允许返回调整。最后在支付方式页确认开通，核实模型可用后再结束整组引导。账号菜单重开使用相同顺序，不重置已保存的引导进度。
- 无法组成完整引导时，按清单逐页展示原有配置页。页面保存设置后才可继续，允许保留默认值的页面除外。先跳过只移除当前步骤，结束引导移除全部剩余步骤。
- 管理员登录后的开通引导只在最后一个可见步骤展示与部署向导相同的商务微信卡片。宿主通过 `setupSupport` 插槽复用部署向导的二维码。完成、跳过或结束引导后随之收起，不增加设置步骤。
- 管理后台侧栏通过 `sidebarSupport` 插槽在账号菜单上方常驻小号商务微信，独立于开通引导进度。侧栏收起时保留微信图标，点击可查看大二维码和同一句商务提示。成员端不显示该入口。

## 入口、身份与访问范围

- 成员常经 `http://局域网地址` 访问，这不是浏览器认定的安全来源，`crypto.randomUUID` 和 `crypto.subtle` 在这里不存在（2026-12-11 用户贴出成员访问时的 `crypto.randomUUID is not a function`，画布随之打不开）。前端入口最先引入 `apps/web/src/lib/secureContext.ts` 补上 `randomUUID`、SHA-256 的 `digest` 和 `navigator.clipboard.writeText`（隐藏文本框加 `execCommand("copy")`，要在用户操作里调用），页面与插件共用；读取剪贴板没有降级。新代码不要依赖其他只在安全来源下才有的能力（`crypto.subtle` 的其他算法、读取剪贴板等），要用时在这里补上或给出降级。
- 下文的接口按去除后台前缀后的逻辑路径书写。未登录可访问的接口包括会话 `/api/multiTenant/session`，基座的 `/api/multiTenant/captcha`、`login`、`register`（仅创作入口）、`logout`，模块清单及受信页面文件 `modules/manifest`、`modules/web`，只读的站点图片 `/api/multiTenant/platform/logo`、`loginImage`，以及支付服务的通知 `/api/multiTenant/billing/payment/callback/<驱动标识>`（不带登录会话，由支付驱动验签，见充值一节），其余 `/api`、`/mcp`、`/a2a` 请求必须携带有效登录会话，否则返回 `401`。
- 成员注册、成员和管理员登录均须提交 `captcha`。本站 `GET /api/multiTenant/captcha` 按 `action=login` 或 `action=register` 直接返回四位随机字母 SVG，不调用云端。站点密钥加密的 HttpOnly Cookie 限对应入口和提交路径，五分钟有效。先核对验证码（忽略大小写），再处理账号密码。管理员创建成员、启动时设置管理员不走此流程。
- 账号只有一张表 `multiTenantUser`，角色是其中的 `role` 列（`admin` 或 `user`）。同一个登录处理函数按服务端匹配的入口筛选账号。走错入口按账号不存在处理，不更新另一端的登录次数。身份由服务端从会话表与账号行得出，不接受客户端自报的角色或账号 ID。
- 登录会话保存在 SQL 的 `multiTenantWebSession`，只存令牌哈希；两个入口的 Cookie 均为 HttpOnly、SameSite strict。成员使用 `toonflowWebSession`，管理员使用 `toonflowAdminSession` 且 Cookie 路径限于 `<adminPath>/api`。登录、会话识别、退出及改密后的新会话都要与入口角色一致。会话校验账号启用状态、`authVersion` 与角色，三者任一不符即失效。不在进程内存保存登录状态。
- 跨站防护是入口 `multiTenantAccess` 对写请求核对同主机来源，加上 SameSite=Strict 的登录 Cookie。`x-toonflow-workspace` 只是单机的本机应用标记，这个要求只在 `utils/mcp/control.ts` 的 `hasAppMarker` 定义（单机要求、多租户不要求），`assertAppRequest`（`assertUserRequest` 等处复用它）和单机的 `isLocalWorkspaceRequest` 都调用它，不在各接口另写判断。例外三处，原因写在 `control.ts` 的注释里：`utils/workspace/index.ts` 的 `isLocalPageRead` 对单机本机页面的只读请求改看同源证明；设备互联 `utils/mobileLink` 认 `x-toonflow-mobile-link` 或这个头之一（反向引用会循环依赖）；`remoteConnection.ts` 在移动端设定数据目录前就加载，保留自己的判断。
- 创作端收到 `401`：成员的请求收到 `401` 时，请求封装（`apps/web/src/lib/http.ts`，见“创作端维护”）先读一次 `/api/multiTenant/session`，账号已失效（被禁用、重置密码、会话到期）就整页刷新回到登录页，已换成别的账号就整页刷新进入当前账号的页面（不留标记）；会话为空且不是本人刚退出时，刷新前在 sessionStorage 写一次性标记 `toonflowSessionExpired`，`bootstrap/multiTenant.ts` 读到会话后立即删掉它，登录页据此显示“账号登录已失效，请重新登录”（不区分被禁用、重置密码还是到期，主动退出与首次打开不显示）；会话仍然有效时错误照常交给调用处（例如插件连接令牌无效）。同一时刻只发一次核对。“主动退出”包括同一浏览器其他标签页的退出：退出成功时在 localStorage 记 `toonflowLoggedOutAt`（后台用 `toonflowAdminLoggedOutAt`，只记时间），退出时间晚于本页加载时间就不写失效标记（`http.ts` 的 `loggedOutSinceLoad`）。管理后台照旧走 `sessionExpired`，宿主把 `loggedOutSinceLoad` 经 prop 传给 `adminShell`，主动退出过时只回到登录框、不提示失效。
- 早期版本的单独超管表 `multiTenantAdmin` 不再读取（2026-12-10 按模块拆分后不兼容旧库，见“数据源与 ORM”）；旧库里的这张表及其记录保留，删除须用户针对具体操作明确确认。
- 超级管理员（`role: "admin"`）只有管理后台，没有创作页面（2026-12-04 用户明确）：通过随机入口登录后加载 `apps/web/src/pages/multiTenant/router.ts`；服务端 `multiTenantAccess`（`utils/multiTenant/runtime.ts`，只负责规范化路径、校验会话和拦截）按访问策略判断（判断逻辑在基座 `packages/multiTenantScaffold/access.ts` 的 `createAccessPolicy`：哪些接口公开、谁能调用什么、维护时挡谁、哪些改动记日志；规则由各模块自己声明，宿主自己那些接口的规则在 `utils/multiTenant/access.ts`）。管理员能用的是各模块的管理接口、宿主列出的管理接口（后台状态、总览、运行模式）和由功能模块登记的管理接口（文件存储、数据库、插件管理）、个人偏好（`/api/settings/get|save`，后台的“个人设置”页用它）、插件界面服务、成员的只读接口（模型列表等，后台启动时不加载创作模型选择器）和修改密码；项目文件、对话、模型调用、社区等创作接口一律 `403`。管理员没有钱包和自己的项目。各模块 `/api/multiTenant/<模块名>/` 下没有另外声明的接口都是管理接口，成员访问返回 `403`。
- 创作接口按精确路径放行：工作区文件与项目登记（不含在文件管理器中定位、浏览服务器文件夹和原生选目录）、个人设置读写、平台模型目录与文本生成、媒体目录／报价／生成、本人任务状态／取消、本人余额、本人充值入口、下单与查单、本人兑换码兑换、本人修改密码、本人删除项目（移入回收站）、个人及团队素材库、本人账号空间用量（只读）、本人投稿列表与撤回、对话 Agent（不含定时任务）、插件只读、社区只读、插件服务通道。新增放行使用精确 HTTP 方法与路径。
- 插件管理（节点、工具、文件扩展、技能、团队的安装、启停、配置、卸载，以及插件市场列表）只对管理员开放，成员只读，规则见“对话 Agent 与插件管理”。内置媒体模型由管理员统一下载或导入，成员只能查看就绪状态、使用受限的画布工具。其余平台级接口（单机供应商、MCP 服务器、插件开发、渠道账号与钱包等）仍对所有人返回 `403`。不得为了开放功能而让多租户请求回到读写单机配置或单机目录。
- 桌面原生接口（`/api/desktop/*`）、设备互联与远程连接在多租户模式不可用；多租户进程不启动设备互联监听、MCP 运行时和 Agent 定时任务。单机全局素材及远端文件夹、Agent 定时任务和通用 `singleAgent` 保持 `403`。管理员的媒体供应商助手和支付助手仅开放下文列出的临时对话能力。
- 随机后台入口 `adminPath` 为 `/` 加 32 位小写十六进制字符，由服务端生成并原子保存到 `startup.json`，已有值在重启和复开时保留。向导预览与确认使用同一条路径。直接部署和升级在多租户启动时补齐，不能因此改动原来的运行模式。配置了 `TOONFLOW_MULTI_TENANT_SECRET` 时，初始路径由共享随机主密钥按独立用途派生。多实例须保持 `adminPath` 一致，扩容或迁移时同步已有值。
- 后台文档和 `<adminPath>/api/…` 请求由 `app.ts` 精确识别，去掉前缀后复用同一套路由、鉴权和审计。反向代理保留完整路径。公共会话、成员页面和操作日志不能带出后台地址。`#/multiTenant` 仅定位后台内部子页。后台外壳在基座 `packages/multiTenantScaffold/admin`，页面在各模块包的 `admin/` 下。运行模式页分别展示创作和后台地址，总览只提供创作地址。
- 后台与创作端统一复用 `apps/web/src/lib/appearance.ts` 应用外观，外观来自管理员自己的个人偏好，不读取单机设置。
- 账号界面在基座的 `member/`（登录页、成员账号页外壳）和各模块的 `member/` 下，不另建第二套创作前端。登录前不得加载创作业务模块；`apps/web/src/main.ts` 只负责通用启动、挂载与错误恢复，多租户会话与登录根界面在 `apps/web/src/bootstrap/multiTenant.ts`，创作应用初始化在 `apps/web/src/bootstrap/creation.ts`。
- 自助注册由账号模块自己保存的 `registrationEnabled` 控制（表 `multiTenantAuthSettings`，接口 `PUT /api/multiTenant/auth/registration`，仅管理员），默认开启；匿名会话只返回该布尔值供登录页决定是否显示注册入口；还没有管理员（站点未初始化，含数据库还没建出来）时会话返回 `false`，与注册接口的 `409` 一致。关闭后服务端注册返回 `403`，已有账号登录及管理员新增账号不受影响，不删除任何数据。
- 桌面版以多租户模式启动时，窗口直接打开本机随机后台地址，同样需要登录，不授予 RPC 或原生能力。开启与切回在设置面板和后台完成，重启后生效。

## 设置三层与存储口

- 设置按“谁能改、存在哪”分三层，不混放：

| 层 | 内容 | 谁能改 | 存在哪 |
| --- | --- | --- | --- |
| 本机启动配置 | 运行模式、端口、数据目录、数据库连接、文件存储 | 部署主机的人（多租户下文件存储由管理员在设置里改） | 主机本地，每台一份 |
| 平台公共配置 | 插件（节点、工具、扩展、技能）、供应商与密钥、模型路由与价格、充值设置、站点设置（名称、标识、公告）、本地模型、注册开关 | 管理员，在网址后台 | 多租户数据区，所有人共用 |
| 个人偏好 | 主题、语言、快捷键等界面偏好，自己的项目列表 | 每个账号自己 | 数据库，按账号保存 |

- 个人偏好保存在账号行的 `settings` 字段，只接收 `ui`、`general`、`privacy`、`stores`、`helloCompleted`、`mediaCostReminders`、`agentNodeTools`（节点工具控制，由执行画布工具的前端拦截，服务端多租户下不读）、`documentExtensions`（文档面板的默认打开方式）；保存携带 `revision` 做条件更新，冲突返回 `409`，不无条件重试旧快照。前端（`stores/settings.ts`）自动保存的内容与上次同步的相同时不发请求（按键排序后比较，MySQL 的 json 列会重排键；上次保存结果不明时不跳过）；收到 `409` 先读会话核对账号，换了账号就整页刷新、不再提示冲突（会话为空不在这里刷新，交给随后设置请求的 `401` 按上面的规则处理），否则重读最新设置和修订号，把本窗口自上次同步后改过的顶层项（`ui`、`general` 按字段，`stores` 按每个 store 的键）盖到最新值上再保存一次，仍冲突就提示一次并停止。重放的是本窗口的改动，不是旧快照。窗口重新获得焦点或重新可见时也读回一次（多租户下同样先核对账号），有变化就照同样的规则套用。每次套用后发 `toonflow:settings-synced`，workspace store 据此同步最近项目与场景列表（当前打开的项目是各窗口自己的，不跟着换），免得本窗口下次打开项目把旧列表整份写回。两个窗口都改过同一个 store 时，登记了合并规则的按内容合并（`registerStoreMerge`）：最近项目与场景列表按文件夹三方合并，各自新加的留下、各自移除的去掉，两边都有的取最近打开的那条，当前打开的项目保留本窗口的；当前打开的项目另存一份在本窗口的 sessionStorage，刷新时回到本窗口原来的项目。已知上限（`ACT:`）：没登记合并规则的 store 两边都改过时仍以后写的窗口为准，整份覆盖。单机读取设置同样返回修订号（按保存内容算的摘要），保存带上就先核对，冲突照同样的规则合并后再存。管理员与成员规则相同。多租户保存只校验 `settings` 是 JSON 对象（`agentNodeTools` 另按节点工具权限的结构校验），`expectedRevision` 必填（缺少返回 `400`）；只在切回窗口和 `409` 时核对账号，期间的后台自动保存仍可能写到别的标签页新登录的账号（`ACT:`，需服务端核对账号编号才能消除）；白名单外的字段丢弃，不按单机设置的字段规则校验。
- 平台公共配置只能由管理员通过管理接口修改，成员只读；它不保存到任何账号的个人偏好，也不保存到 `settings.json`。
- 业务接口通过三个存储口取数据：账号存储（账号、会话、偏好、钱包）、平台配置（插件、供应商、模型）、项目文件（按项目编号读写）。单机与多租户各自提供实现；不在各路由中按角色或模式分叉去读本机文件还是数据库。存储口按阶段落地，尚未改造的接口在多租户模式下保持拒绝，而不是临时读取单机配置。
- 项目文件口复用 `@toonflow/file` 原语与 `apps/server/src/utils/workspace` 的路径边界；前端继续复用 `useWorkspaceFiles`，不让组件重复拼接文件接口。

## 项目登记与聚合项目存储

- 多租户下项目的身份是项目编号 `projectId`。接口里沿用的 `directory` 参数在多租户下承载项目编号，`path` 仍是项目内的相对路径；实际磁盘位置只在服务端解析，不出现在请求、响应或个人偏好里。绝对路径不能作为身份或授权依据。
- 图片、音视频等媒体元素直接读取 `GET /api/workspaces/files/read?directory=<项目编号>&path=<相对路径>`，凭登录会话与项目访问权限授权；地址不带签名或令牌，不依赖进程内状态，单机与多租户是同一种写法。前端统一由 `useWorkspaceFiles().acquireUrl` 生成，不把文件读成 blob 地址再显示，也不为某种运行模式另做一套取地址的方式。原签名链接接口 `files/link`、`files/stream` 已移除，不要恢复。
- 读取接口的响应带 `X-Content-Type-Options: nosniff` 与 `Content-Security-Policy: sandbox`：项目里的 HTML、SVG 被直接打开时不以站点身份运行脚本。图片、音视频按扩展名返回 `Cache-Control: private, no-cache`（浏览器可缓存，但每次使用前向服务端确认），其余文件保持 `no-store`，不能让画布等数据文件读到旧内容。
- 媒体文件的读取不得排在普通接口前面：画布上的原图用 `fetchpriority="low"`，缩略图用不挂到页面上的低优先级图片读取。浏览器对同一站点只有 6 个并发连接，大量媒体按默认优先级读取会让带超时的接口报 `signal timed out`。
- 画布缩小时显示缩略图：读取接口带 `thumbnail=<档位>`（`@toonflow/node-shared/mediaTypes` 的 `thumbnailSizes`）时返回最长边不超过该档位的图片，前端由 `useWorkspaceFiles().thumbnailUrl` 生成地址。缩略图保存在原文件所在目录，文件名是“原文件名.档位.webp”，没有或比原文件旧时由 `apps/server/src/utils/media/thumbnail.ts` 生成；视频最大的一档由播放器截取首帧后经写入接口保存，其余档位从它缩小。生成前检查空间上限，超过时不生成、直接返回原文件：这个读取接口会让项目变大，但不会因为空间已满而读不到图。列举媒体文件的地方（生成历史、项目封面）用 `isThumbnailName` 排除缩略图。
- 画布缩小时不读取原图和视频：读取接口带 `imageSize=true` 时只返回图片的像素尺寸（从文件头读出，前端由 `useWorkspaceFiles().imageSize` 调用），节点把尺寸记在画布数据里（`node.data.mediaSize`），之后打开画布只读缩略图就能排版和显示分辨率。原图和视频到放大超过最大一档、选中、编辑或指针移到视频上时才读取，而且只读视口附近的节点。新增显示媒体的节点时沿用 `@toonflow/node-shared/mediaThumbnail` 的这套做法，不要回到“打开画布就读全部原图”，也不要回到 blob。
- 项目登记保存在 SQL 的 `multiTenantProject`（编号、归属账号、名称、创建与更新时间）。成员工作区通过 `workspace.projects` 提供登记与归属能力。`/api/multiTenant/projects/own/` 下的 `list`、`create`、`rename`、`remove` 归成员工作区维护。后台项目管理负责查询与回收站。成员的空间用量接口归空间管理。
- `apps/server/src/utils/workspace/index.ts` 的 `resolveWorkspace` 是项目文件的唯一解析入口：多租户下按登记核对归属或当前共享权限后换成项目模块给出的 `<项目存储位置>/<账号编号>/<项目名>`，单机模式保持原有目录规则。解析时把文件夹对应的项目编号和空间所属账号记在本进程里（`projectScope`），生成任务等按文件夹找项目编号时查它，不从路径里推算编号。所有文件、生成、任务接口都经它解析，不在各路由里另写判断。
- 编号无效、项目不存在、无访问权限、登记存在但文件夹不在，统一返回 `404`“项目不存在或已删除”，不暴露项目是否存在。登记存在而文件夹缺失时不自动补建，避免存储位置配错后把已有项目当成空项目继续写入。
- 项目文件夹是 `<项目存储位置>/<账号编号>/<项目名>`（2026-12-11 用户：“多租户模式下用户不能新建项目选择文件夹了，直接是用户目录下的{{projectname}}”，账号目录用账号编号）。项目名就是文件夹名：1–80 个字符，不能有控制字符和 ` / : * ? " < > |`，不能以点结尾，不能是 CON、NUL 这类设备名；同一账号下不能重名，按 NFKC 加小写比较（`nameKey`，`multiTenantProject` 上 `(ownerUserId, nameKey)` 唯一），回收站里的项目也占着名称。
- 新建项目不选文件夹、不问名称（2026-12-11 用户选“自动起名，之后再改”）：页面传当前语言的“未命名项目”，服务端先建文件夹再登记，名称被占用（登记里有或磁盘上已有同名文件夹）时依次用“未命名项目 2”“未命名项目 3”……，建好直接打开。首页输入框发送时同样新建一个项目。克隆先由项目模块建好文件夹（同样自动加编号），文件全部写入后才登记，失败时不留下指向半成品的项目。
- 新建、克隆和导入共用 `prepareFolder`。SQLite 与 MySQL 均通过 `multiTenantProjectFolderLease` 按成员协调建目录和改名，不依赖空间配额。选名时对登记和账号目录内的实际名称统一按 NFKC 加小写比较，尚未登记的目录也占名。云存储非递归建目录独占写入标记，冲突按 `EEXIST` 继续编号。租期 120 秒，每 30 秒续期，竞争时最多等待约 15 秒。改名在租约内检查目标、移动、更新登记，回搬前重新核对租约和原项目冻结令牌。克隆和导入创建目录后释放账号租约，解包写入时由调用方持有进程内目录锁直到登记或失败处理结束，无法用 inode 确认目录身份时克隆失败保留文件。
- 改名连文件夹一起改：先确认新名称没被占用，再确认项目里没有正在进行的生成任务（含别的实例上心跳还新的）和本实例的对话，然后搬文件夹、最后改登记；登记没改成时把文件夹搬回去。只改大小写时算同一个名称。前端的改名（标题栏标签、项目卡片、选项目对话框）都经 `workspaceStore.renameProject`，多租户下先按与 `projectNameSchema` 相同的规则（含 CON、NUL 这类设备名）在前端检查并给出具体原因（服务端参数校验失败只返回“参数错误”），再让服务端改，失败时提示原因、名称不变。云端存储下改名要逐个复制对象，大项目会慢。
- 只使用按所有者账号编号和项目名定位的项目。缺少名称键或采用独立存储位置的登记不进入项目列表、共享、空间统计或回收站操作，不推断、搬迁或清理其目录。改名时一律同步改目录和登记。
- 返回给客户端的工作区信息通过 `clientWorkspace` 取得：多租户下是项目编号、名称和是否经共享进入的 `shared` 标记，单机模式是规范化后的目录。新增会回传目录的接口必须使用它，不直接回传实际路径。
- 媒体任务记录在多租户下存放于数据区的 `multiTenant/mediaTasks/<projectId>/`，归属与计费作用域都用项目编号，不依赖项目文件的实际位置；读取时改用当前的实际位置。单机模式仍按目录哈希存放。
- 调整项目存储位置的步骤是：停止服务，把各项目文件夹原样搬到新位置，在“文件存储”设置里保存新位置（或直接修改启动配置）后再启动。服务不会自动搬迁或复制项目文件；进行中的生成任务应先结束。本机磁盘与云端存储之间切换同理，已有项目不会自动搬过去。
- 前端在多租户下不浏览服务器文件夹：新建项目（项目卡片、首页输入框）直接调新建接口，不弹选择框；首页输入框不显示“选择工作目录”。需要选一个已有项目的地方（`apps/web/src/pages/home/workspacePicker.vue`）委托 `projectPicker.vue` 列出、新建（自动起名）、改名项目，其余页面继续把返回的编号当作目录参数使用。项目打不开（404）时直接提示，不再让人重新选择文件夹。项目登记接口统一从 `apps/web/src/lib/workspaceFiles.ts` 的具名导出调用。多租户的“项目”页有“打开已有项目”（委托 `projectPicker.vue` 列出、新建、改名、删除本人项目），并显示本人空间用量（只在页面可见时读取）。项目卡片菜单有“删除项目”（调 `own/remove` 移入回收站，确认文案与选项目对话框相同）；“移除项目”只从最近列表移除，确认框说明不删文件、不腾空间、可在“项目”页“打开已有项目”找回。单机模式的“移除项目”不变。
- 成员删除项目是移入回收站：`multiTenantProject.deletedAt` 记下时间（`0` 表示正常），文件原地不动；回收站里的项目对本人等同不存在（列表不显示，打开、读写、改名均 `404`）。接口为 `POST /api/multiTenant/projects/own/remove`，只能删自己名下的项目；移入前和改名、彻底删除一样确认项目里没有进行中的生成任务（含别的实例上心跳还新的）和本实例的对话，否则返回 `409`“项目里还有正在进行的生成或对话，结束后再删除”，避免结果写进回收站里的项目还照常扣费。
- 后台“项目管理”（`/api/multiTenant/projects/list`、`restore`、`purge`，仅管理员）列出全部账号的项目、归属与占用空间，可按账号或项目名搜索、按正常／回收站筛选。恢复只清掉 `deletedAt`。彻底删除只能对回收站里的项目执行，会删除该项目的文件夹（`<项目存储位置>/<账号编号>/<项目名>`）、`multiTenant/mediaTasks/<projectId>/` 和登记行，不可恢复，界面须二次确认；执行前和改名一样确认项目里没有进行中的生成任务（含别的实例上心跳还新的）和本实例的对话，否则返回 `409` 并说明“结束后再彻底删除”。除这一个由管理员逐个确认的入口外，任何路径都不删除项目文件或登记。后台列表显示删除时间；筛回收站时按删除时间倒序，其余按更新时间倒序。
- 个人素材库位于 `<项目存储位置>/personalAssets/<账号编号>/`，与项目目录平级。TOS 对象键为 `<配置前缀>/projects/personalAssets/<账号编号>/<相对路径>`。加入团队后复用各成员原目录，不建团队桶或目录，不迁移原件。将素材放入项目画布时写入项目副本，副本按项目权限访问并占用项目所有者的空间。
- 工作区模块对成员开放 `/api/assets/` 下的 `GET list/read`、`POST mkdir/rename/mark`、`PUT save` 和 `DELETE remove`。素材请求、查询或发送素材提及时须带 `expectedUserId`，只用于拦截其他标签页切换账号后的旧请求。无团队时按本人目录解析。团队路径首段 `:team:<团队编号>:<账号编号>` 为虚拟成员目录，只能匹配服务端实时查到的本队有效成员，不写入对象键和标记。缺少或过期的团队前缀不能跨范围操作。
- 变更按素材目录所属账号取得租约，跨成员移动按账号编号固定顺序取得两侧租约，按目标账号剩余空间校验文件及标记增量。标记文件保存在每位成员的库内，按库内相对路径记录。团队通过 `team.access.assetTeam` 枚举成员，`verifyAssetAccess` 在写入事务内复核操作人和所涉成员。目录批量移动和删除在租约内、事务外执行，操作前和提交标记时分别核对权限。对象存储批量操作和标记更新无法整体原子提交，失败时保留已写内容，不回滚删除对象。
- 本人正常项目与个人素材库（含标记文件）共用账号空间上限。空间管理独立维护 `multiTenantProjectQuota` 和 `multiTenantProjectSettings` 的读写。个人设置为空时取默认上限，`0` 表示不限额。管理员通过 `/api/multiTenant/space/storage/` 下的 `default/get`、`default/save`、`limits`、`get`、`save` 管理设置，成员通过 `/api/multiTenant/space/own/storage` 查看自己的占用和上限。只注册空间模块自己的路径。
- 项目归本人所有。共享项目从侧栏“团队”进入，不写入成员的个人最近项目列表。个人偏好和浏览器缓存都不能作为授权依据。工作区按项目编号校验归属或当前共享权限，成员只能编辑项目内容，不能对共享项目改名、删除或管理共享。
- `utils/workspace/projects.ts` 按能力获取工作区登记，通过总线发起检查和写入。空间管理监听 `workspace.check` 和 `workspace.write`，负责配额、租约和提交核对。检查与写入事件中的 `userId` 为操作人，`ownerUserId` 为占用空间的项目或素材库所有者。超限返回 `413`，拒绝的写入不得留下文件。后台项目管理停用不影响工作区或限额。空间管理停用时撤回规则，保留数据，身份与归属校验照常执行。

## 文件存储

- 统一模型（用户 2026-12-03 确定）：上层代码只认三个接口，文件存储、ffmpeg、插件。单机接自己的，多租户所有实例接共用的同一个；两种模式是同一套代码，区别只在接口后面接的是什么。文件只存在于一个文件存储里，一致性靠“只有一份”保证，不做“部分上云”，不在实例本地保留工作副本，也不按实例登记文件归属。
- 实现位置：`packages/file/src/storage.ts` 提供 `mountStorage(root, backend)` 与后端接口，并在后端之上实现目录、改名、复制等文件语义；后端的实现：`packages/file/src/objectStore.ts`（对象存储的六个操作，只认 HTTP 语义，签名与列举接口由调用方按那家服务的文档提供，阿里云、腾讯云驱动用它）、`packages/file/src/s3.ts`（S3 协议，在它之上自己签第 4 版签名，Amazon S3 驱动用它）和 `packages/file/src/webdav.ts`（WebDAV，给 NAS 用，那边的目录是真实存在的，写入时逐级建好；删光文件后留下的空目录在列举时不算存在，也不会被删掉）。`packages/file/src/index.ts` 的每个接口先看路径是否落在存储根下面，在就交给后端，不在就原样走本机磁盘。没有挂载时行为与以前完全一样。
- 云端存储是可插拔的驱动（用户 2026-12-03 要求“和插件一样插拔，方便未来更换目标云”）。驱动的约定是 `@toonflow/file` 导出的 `StorageDriver`，写法与工具插件一致：`name`、`displayName`、`configRules`（form-create 规则）、`validateConfig`、`createStorage`，可选 `describe`。内置驱动放在 `apps/server/src/utils/storage/drivers/`，在 `utils/storage/index.ts` 的 `builtinDrivers` 登记；外部驱动是数据目录里的 `storageDrivers/<名称>.storage.ts`（单个 TypeScript 文件，只能引用运行环境自带的模块），启动时加载，文件名必须与驱动名称一致，不能与内置驱动同名，加载失败只记日志、不影响启动。驱动和工具插件一样是可信的服务端代码，不是沙箱。
- 一家服务一个驱动（2026-12-10 用户：“文件存储，不能是S3兼容对象，把阿里云、腾讯云、飞牛、s3全部分离开来并基础内置”；追问“你确定跟文档是一样的吗，并且你添加的数量覆盖全了吗”）：每个驱动照这家服务自己的官方文档实现——用它的原生接口和签名，地域与访问域名照文档的表逐条录入（做成下拉，不让使用者手填协议细节），用它自己的说法声明配置项；不再做“S3 兼容对象存储”这种一个驱动接所有家的通用驱动，阿里云、腾讯云也不走它们的 S3 兼容接口，新增一家就新增一个驱动文件。现有四个内置驱动：
  - `aliyunOss`（阿里云 OSS）：OSS 原生接口与 V4 签名（`OSS4-HMAC-SHA256`，https://help.aliyun.com/zh/oss/developer-reference/recommend-to-use-signature-version-4 ）。地域下拉是“地域和 Endpoint”文档表里的全部 36 个（公共云 31、金融云 4、政务云 1，按 2026-11-06 版录入）；访问域名可选外网、内网、双栈（按地域取表里的地址，表里写“不支持”的选了报错）、传输加速（`oss-accelerate.aliyuncs.com`）和自定义域名。金融云、无地域属性的地址不按 `oss-<地域>.aliyuncs.com` 的规律，所以必须按表取，不能拼。2025-03-20 之后开通 OSS 的账号不能经默认公网域名读写中国内地的 Bucket（`PublicEndpointForbidden`），要选自定义域名（已绑定到 Bucket、内地需 ICP 备案）。用自定义域名时请求路径里没有 Bucket 名，但签名的资源路径仍是 `/Bucket/对象`（与官方 Go SDK 一致）。只允许新建用 `x-oss-forbid-overwrite: true`（已存在 409 FileAlreadyExists），PutObject 不支持 If-None-Match（带上报 400）。列举用 ListObjectsV2（每页返回数量不保证达到 max-keys，靠 NextContinuationToken 翻页）；范围不合规时 OSS 返回整个对象，后端会自己截取。
  - `tencentCos`（腾讯云 COS）：COS 原生 XML 接口与请求签名（`q-sign-algorithm=sha1`，https://cloud.tencent.com/document/product/436/7778 ；签名里的路径是未编码的 `/对象键`，Host 与本次带上的请求头、参数都参与签名）。地域下拉是“地域和访问域名”文档里的全部 22 个（2026-10-13 版）；访问域名可选默认域名（`<桶>.cos.<地域>.myqcloud.com`，同地域腾讯云服务器自动走内网）、全球加速、内网全球加速。存储桶名称要带 APPID。只允许新建用 `x-cos-forbid-overwrite: true`（已存在 409），COS 不认 If-None-Match。列举用 GET Bucket（marker / NextMarker）。
  - `fnos`（飞牛 NAS）：飞牛没有对象存储接口，也没有能读写文件的开放接口，走它自带的 WebDAV 服务（系统设置 → 文件共享协议，默认端口 5005 / 5006，基本认证）。填 WebDAV 地址、存放目录、用户名、密码。飞牛的 WebDAV 根下面只有选定的那些文件夹，不能在根下新建，所以存放目录必填，而且它的上一级必须是已经加入可见范围的文件夹。端口和根目录规则来自飞牛官方论坛的版主回复，帮助中心只写了 HTTP/HTTPS 与基本认证。
  - `s3`（Amazon S3）：只连 AWS 自己的地址。区域下拉是 AWS 通用参考 S3 终端节点表里的 36 个（含 GovCloud）加中国区 2 个，地址 `s3.<区域>.amazonaws.com`（中国区 `.amazonaws.com.cn`）；桶名放在域名里，桶名带点时改放在路径里（HTTPS 证书对不上）。MinIO、Cloudflare R2 等别的 S3 协议服务各自装一个驱动（可以让 AI 生成）。
- S3 协议后端（`createS3Storage`）自己在请求头里签第 4 版签名，不用 Bun 自带的 S3 客户端：AWS 中国区没有 ICP 备案的账号不能用预签名链接，而原来“只允许新建”靠的就是预签名链接；Bun 的客户端还会去读进程的 `AWS_*` 环境变量（会话令牌挡不掉）。只允许新建用 `If-None-Match: *`（已存在 412，并发时可能 409）。列举时服务说还有下一页却没给出位置就报错，不把已拿到的当成全部。
- 三家云驱动的签名都按官方给出的示例核对过（核对脚本在会话 scratchpad，不进仓库）：阿里云文档示例的规范化请求与其哈希、官方 Go SDK 的三组 V4 用例；腾讯云文档两个示例的 HttpHeaders、HttpParameters 与 SHA1(HttpString)、官方 Go SDK 的签名用例；AWS 官方签名第 4 版测试向量。驱动发出的每个请求再用这套参考算法重算签名比对。
- 外部驱动可以在“文件存储”面板里安装和卸载（用户 2026-12-03 要求“要界面能安装”），权限与存储设置相同：单机只认主机本机页面，多租户只认管理员。接口为 `POST /api/storage/drivers/install`（`{ source, force? }`，`source` 是一个 TypeScript 文件的内容）、`POST /api/storage/drivers/validate`（`{ source }`）与 `DELETE /api/storage/drivers/uninstall`（`{ name }`），实现在 `settings.ts` 的 `installStorageDriver`、`validateStorageDriver`、`uninstallStorageDriver`。安装先做静态检查（能按 TypeScript 解析、有默认导出、只引用运行环境自带的模块；校验接口只做这一步，不执行代码），再把内容写进驱动目录里的临时文件加载一遍，确认导出的是有效驱动并取得它的名称，然后以 `<名称>.storage.ts` 换到正式位置，失败时只清掉这个临时文件；已有同名外部驱动时返回 `409`，带 `force` 才覆盖。装好后不用重启就出现在可选项里，选用它仍要保存并重启；正在使用的驱动被换成新文件时，已挂载的后端仍是旧的，接口把 `pending` 置为真提示重启。内置驱动不能卸载；正在使用或已经选用的驱动不能卸载（`409`），其余卸载就是删掉数据目录里的那个驱动文件。
- 安装入口是面板右上角的“安装驱动”，点开是一个弹窗（`drivers/installDriverDialog.vue`，版式照媒体模型的“自定义供应商”页），不是直接弹文件选择框（2026-12-10 用户：“安装驱动也要弹出弹窗可以让AI来生成一个ts”）。弹窗里添加方式有“文件导入”“粘贴代码”，下面是“AI 生成驱动”“复制提示词给其他 AI”和可以展开的完整提示词。“AI 生成驱动”打开生成助手（`storage/storageAgentDialog.vue`，用 `singleAgentDialog`，工具是浏览器、提问、`readDriverSource`、`submitDriver`）：助手读过接口文档后提交完整源码，`submitDriver` 调校验接口只做静态检查，不执行、不安装、不连接存储；通过后点“使用此代码”回填到弹窗的代码框，由人点“安装”才真正加载。弹窗里已经有代码时按钮是“AI 修改驱动”，助手在现有代码上改。提示词在 `storage/driverPrompt.ts`，里面抄了一份 `StorageBackend`、`StorageDriver` 的类型约定和一个示例驱动，改约定时要一起改。存储驱动助手用的临时对话在多租户下不开放，后台里的弹窗只留“复制提示词给其他 AI”。
- 驱动之外的代码不认识任何一家云：设置接口、设置面板、启动配置、环境变量都只处理“驱动名称 + 驱动自己的配置”。新增一家云只加一个驱动文件，不得在面板、`settings.ts`、`mode.ts` 等处写某家云的字段或判断。配置里的密钥项由驱动声明：`configRules` 中 `props.type` 为 `password` 的输入项。
- 宿主接入在 `apps/server/src/utils/storage/index.ts` 的 `prepareStorage`，由 `createApp` 在加载路由前调用，进程运行期间不变，单机与多租户相同。配置来源按顺序取第一个有值的：环境变量 `TOONFLOW_STORAGE`（驱动名称，`local` 表示本机磁盘）、`startup.json` 的 `storage`；都没有时是本机磁盘。环境变量方式下驱动的配置项逐个取 `TOONFLOW_STORAGE_<配置项名的大写下划线写法>`，例如 `accessKeyId` 对应 `TOONFLOW_STORAGE_ACCESS_KEY_ID`、`virtualHostedStyle` 对应 `TOONFLOW_STORAGE_VIRTUAL_HOSTED_STYLE`；`TOONFLOW_STORAGE=aliyunOss` 时要给的是 `TOONFLOW_STORAGE_REGION`、`TOONFLOW_STORAGE_BUCKET`、`TOONFLOW_STORAGE_ACCESS_KEY_ID`、`TOONFLOW_STORAGE_ACCESS_KEY_SECRET`，各驱动的配置项不同，变量名也跟着不同。由环境变量指定时设置界面只能看、不能改（保存返回 `409`）。`utils/storage/index.ts` 在确定数据目录之前就会加载，不能引用 `conf` 等依赖数据目录的模块。
- 挂载时不访问云端，多租户的项目根也不在启动时创建（新建项目时补建）：云端连不上或地址填错时服务照常启动，读写时才报错，管理员还能进设置里改。环境变量里驱动不存在或配置不合法时拒绝启动；`startup.json` 里保存的配置出问题（驱动文件被拿走、驱动更新后配置不再合法）时照常启动并挂载一个只会报错的后端，存储路径上的读写返回 `503` 和原因，设置面板显示这个原因。两种情况都不得回退成本机磁盘，否则文件会悄悄写到主机上。
- 存储根固定为 `<数据目录>/storage`，它只是一个路径前缀，本机磁盘上不会出现这个目录。多租户的项目位于 `storage/projects/<projectId>/`，对应对象键 `<前缀>/projects/<projectId>/…`；此时不能再指定 `TOONFLOW_PROJECTS_DIR` 或 `projectsDirectory`，否则拒绝启动。
- 单机模式使用云端存储时，工作目录只能是存储里 `storage/workspaces/` 下面的文件夹：`getWorkspaceRoot` 返回这个根，页面在应用里的目录浏览对话框中选（会话接口返回的 `cloudStorage` 告诉页面不要弹本机的文件夹选择框），`resolveWorkspace` 对存储以外的目录返回 `403`“已改用云端文件存储，请重新选择工作目录”。本机宿主（桌面、本机开发）只认本机页面的请求，设备互联与远程连接尚未接入；MCP 工具（`utils/mcp/tools.ts` 自己解析工作目录）在云端存储下直接拒绝；定时任务不调度。这些与下面的 `501` 清单一样，接上存储之前只能拒绝，不能读写本机文件夹。
- 设置入口（与运行模式无关）：创作 Web 设置里的“文件存储”面板（`apps/web/src/components/settings/panels/storage/index.vue`），接口为 `GET /api/storage/get`、`PUT /api/storage/save`、`POST /api/storage/test`，实现在 `apps/server/src/utils/storage/settings.ts`，经 `utils.ts` 的 `u.storageSettings` 调用。授权复用 `host.ts` 的 `authorizeHost`：单机模式下只接受主机本机应用页面的请求，多租户模式下只有管理员（`/api/storage` 已列入管理接口前缀），成员 `403`、未登录 `401`，成员的设置里不显示这个面板。
- 保存只改写 `startup.json`，重新启动后才生效：选本机磁盘时写 `projectsDirectory`（可不填，只有多租户使用）并去掉 `storage`，选某个驱动时写 `storage: { driver, config }` 并去掉 `projectsDirectory`，其余字段原样保留；`config` 先经驱动的 `validateConfig` 校验和规整。读取返回 `drivers`（可选的驱动及其配置项，给人看的文字已按请求语言翻译）、`current`（正在使用的）、`saved`（已保存的）、`pending`（两者不同，等待重启）、`locked` 和 `unavailable`（存储不可用的原因）。
- 面板的版式跟软件里已有的面板一致，不另起一套：顶部是“标题 + 说明 + 小号主按钮（安装驱动）”一行，下面是与插件市场相同的卡片网格（本机磁盘和每个驱动各一张：图标与名称、标识、内置标记、说明、摘要与版本，底部左侧是“使用中 / 重启后生效 / 未使用”，右侧是小号的“卸载”“配置 / 使用”）；配置放在弹窗里（`storage/storageDialog.vue`，与插件配置弹窗同样的宽度、小号表单、form-create 按驱动的 `configRules` 渲染），换存储位置时在弹窗里用警告条提醒文件不会自动搬过去。不要改回整页的大表单。
- 迁移（2026-12-04 用户要求单机与多租户都要有）：配置弹窗在换位置时多一个“迁移并切换”，调 `POST /api/storage/migrate`（`utils/storage/settings.ts` 的 `startStorageMigration`）。服务端在后台把现有文件逐个复制到新位置，进度随 `/api/storage/get` 的 `migration` 返回，面板每 1.5 秒重读一次；全部复制完才把设置写成新位置，重新启动后生效。迁移内容按分区对应：单机是工作区（本机 `data/workspaces` ↔ 存储里的 `workspaces/`），多租户是项目（项目根 ↔ `projects/`）和本地市场文件（`data/multiTenant/market` ↔ `market/`）；目标是云端时直接用驱动创建的后端写对象，空目录写 `.toonflowDirectory` 标记。只复制、不删除原位置任何文件；目标已有同名文件时按字节核对，相同才跳过。冲突时列出文件并保留原配置。具体复制进度保存在发起进程中，共享库上的写入暂停和配置发布由宿主统一协调。单机正在用本机磁盘时只能迁到云端；多租户本机换项目目录时，新旧目录不能互相包含。
- 密钥项：明文保存在 `startup.json`（文件权限 `0o600`，与环境变量方式同等级），任何接口都不返回，只在 `saved.secrets` 里说明哪些已经填过；保存和测试连接时密钥留空表示沿用已保存的（驱动没换时）。密钥不得写入日志和响应。比较“已保存”与“正在使用”是否一致时只比密钥的摘要。
- 内置驱动的显示文字写在驱动文件里（服务端源码，宿主抽取会收进字典），由 `settings.ts` 按请求语言翻译后返回；外部驱动没有译文，原样显示。
- 测试连接只做一次列举并写入一个空的目录标记 `.toonflowDirectory`，10 秒超时，失败返回 `400` 和原因；不删除任何对象，标记留在桶里。
- 只保存连接不迁移已有项目文件，界面保存前须提示这一点。明确选择“迁移并切换”时逐文件写入并读回核对，同名且内容相同才能跳过。多租户搬项目、市场、媒体任务和模块安装包。迁到云端时还要搬插件，云到云复制 `plugins/`，本机到云端按日常同步清单复制文件、安装标记和逐项配置，不上传整个宿主设置文件。使用共享数据库时，迁移或只保存连接都要经过所有在线实例确认暂停。完成后重启所有实例。不得为了“切换后能看到旧项目”而自动复制、移动或删除任何一边的文件。
- 存储里没有真正的目录：空目录靠目录内的空标记对象 `.toonflowDirectory` 存在，列目录时不显示。只允许新建先查一次是否存在，再带上这家服务自己的禁止覆盖写入：Amazon S3 是 `If-None-Match: *`，阿里云是 `x-oss-forbid-overwrite`，腾讯云是 `x-cos-forbid-overwrite`（两家的请求头在原生签名里一起签上，文档写明已存在时 409）；桶开了版本控制时阿里云、腾讯云的禁止覆盖不生效，这时只剩先查那一步，有很小的并发窗口。WebDAV 后端同样是先查一次再带条件写入。改名是复制后删除、目录改名与复制是逐个对象处理，都不是原子的；复制经本进程读出再写回。这些取舍在代码里用 `ACT:` 标出。
- 同步接口、符号链接、可写的文件句柄、流式写入、`@toonflow/file/bun` 用在存储路径上会报 `ENOTSUP`。文件下发在 `apps/server/src/utils/fileHttp.ts`：存储里的文件自己处理协商缓存与范围请求，按需读取一段。
- 已适配云端存储的（单机与多租户相同）：新建项目、应用里的目录浏览 `/api/workspaces/list`、`check`、`clone`、`processVideo`、`processMedia`、`files/list`、`read`、`write`、`mkdir`、`rename`、`copy`、`remove`、`export`、`importImage`，回收站、彻底删除和占用统计；文本与媒体生成 `/api/ai/generate`、`/api/ai/media/generate|price|tasks/status|tasks/cancel`；对话 `/api/agent` 及其子接口（定时任务除外）；`/api/ffmpeg/execute`。清单在 `apps/server/src/utils/workspace/index.ts` 的 `cloudReadyRoutes`（路径小写），其余会碰项目文件的接口经 `assertStorageReady` 返回 `501`“云端文件存储暂不支持此功能”。适配完一项才往清单里加一项，不得整体放开，否则未适配的代码会把文件写到主机本地磁盘。
- 交给外部程序或只认本机磁盘的第三方库时，用 `@toonflow/file` 的 `localCopy(path)`：本机路径原样返回，存储里的文件或目录复制到系统临时目录，用完 `release` 删掉临时副本（只删本机临时目录）。用到它的：ffprobe 探测媒体时长（`utils/media/priceReference.ts`）、项目技能扫描（`agent/skills/index.ts`，扫完把路径换回存储里的位置，`SkillContext.list` 因此改成异步）。只读句柄也能 `createReadStream`（项目导出用）。
- `@toonflow/ffmpeg` 的 `executeFfmpegInWorker` 发现工作区在存储里时，把显式输入（`input`、`addInput`、`mergeAdd`、`options.source`）复制到本机临时目录的同一相对位置，输出所在文件夹先建好，绝对路径换算到临时目录，在临时目录里执行，结束后把新出现或大小、修改时间变了的文件写回存储，再删掉临时目录（`ACT:` 清单文件、滤镜里间接引用的文件不会复制，会按找不到文件报错）。进程内直接用的 `createWorkspaceFfmpeg` 在存储路径上会报 `ENOTSUP`。多租户成员不能调用通用接口 `/api/ffmpeg/execute`，以免自传参数读写服务器文件。
- 多租户视频和视频生成节点共用 `POST /api/workspaces/processVideo`，仅允许提取声音、分离音视频、截取片段。客户端传项目编号、源文件相对路径、操作、输出节点编号及截取起止秒数。服务端核对本人或共享权限，固定编解码参数和输出路径，`@toonflow/ffmpeg` 的 `editVideo` 只在本机私有临时目录处理。项目文件经统一存储接口读取和独占写入。分离时按两份结果合计核对项目所有者的空间，提交事务中复核权限和项目目录，失败不回滚删除已写入的文件。取消请求按成员、项目和请求编号定位，需与原请求落在同一实例。
- 成员的音频、图片、视频兼容预览共用 `POST /api/media/preview`，只接受媒体内容与固定的 kind 值。另有 `POST /api/workspaces/processMedia` 处理音视频工具、图片转视频、逐帧拉片和片段重拍。调用只能选择业务动作、项目内素材与工具字段，不接收 FFmpeg 命令、滤镜或任意输出位置。处理器从节点包公开子路径复用，输入和结果由 `@toonflow/ffmpeg` 在私有临时目录中转。服务端按项目登记和共享权限读写，结果整批核算项目所有者配额并独占写入，取消与预览、处理名额沿用上述规则。浏览器负责文字图层、幻灯片绘制、字幕校时，服务端负责探测、编解码和分镜检测。平台重拍仅使用已发布且支持视频参考的模型，沿用网关报价和生成任务，全部生成成功后回拼失败可按原任务重试。通用 FFmpeg 与 Agent 同名工具仍不向成员开放。
- 画布本地模型工具共 23 项（视频 10、音频 4、图片 9）。管理员通过插件管理模块调用 `/api/localModels/status`、`download` 和 `importFile`，只接受内置目录中这些工具需要的文件，按大小和 SHA-256 核验。模型和运行库按服务器平台分别安装在 `multiTenant/model/`，不读取单机或插件自定义清单。多实例部署要在每个承接请求的实例准备相应文件，安装进度与任务取消依赖请求落在同一实例。单机和多租户 Docker 镜像均内置 whisper-cli。Linux 站点打包时按当前架构编译并携带 whisper-cli 与许可证，向导将其目录加入容器 PATH。直接运行的非 Windows x64 部署仍需在服务器 PATH 中提供 whisper-cli。
- 成员读取 `GET /api/localModels/status` 只得到就绪信息。`POST /api/localModels/run` 限图片处理与单帧预览的指定模型、输入张量及输出，不能指定设备。文件处理走 `processImage`、`processAudio`、`processVideo`，预览走 `previewSubtitles`，仅这四条工作区路由额外支持多租户云存储。排队后复核项目权限，单个输入和每份结果各限 100 MB，处理器只接触本次私有临时目录中的素材，结果合计核算项目所有者配额后独占写入。每实例同时运行两个模型任务，另可等待八个，排队最长两分钟，处理最长三十分钟。模型任务和普通媒体处理各用自己的名额。
- 对话记录：`agent/runtime/sessionStore.ts` 是会话的统一入口（新建、打开、列表、写回）。本机磁盘照旧交给 SDK 的 SessionManager；存储里的会话先整份读进内存，SDK 每追加一条就排一次写回，最多每秒整份写回一次，一轮对话结束、改名、命令等操作后立刻写回（`ACT:` 整份覆盖，记录越长越慢；进程意外退出可能丢最近一秒；依赖 SDK 0.85 的内部字段 `sessionFile`、`sessionDir` 与内部方法 `_persist`、`_rewriteFile`，升级 SDK 时要核对）。插件用 `context.sdk` 创建的写、改、列目录工具没传 `operations` 时默认接 `files`（工作区路径校验、文件锁、文件存储），读取工具的图片类型检测在存储里先取文件头。
- 媒体任务记录：用云端文件存储时放在存储的 `mediaTasks/<项目编号或 workspace目录哈希>/`，本机磁盘时仍在数据目录（多租户 `multiTenant/mediaTasks/`，单机 `mediaTasks/`）。多实例共用记录：执行中的实例每 15 秒写一次心跳（记录里的 `runner`），别的实例看到 60 秒内的心跳就不接手、不重复提交，只返回记录里的状态；心跳过期后按中断恢复流程接手。取消别的实例正在执行的任务时写一个 `task<编号>.cancel` 标记，恢复接手、首提、切换目标和执行实例的心跳都要检查该标记，及时取消并按交付证据对账。不在本实例执行的任务每次都重读记录。
- 插件以存储为准（2026-12-04 用户选择“存储为准，各实例同步”）：用云端文件存储时，插件文件（数据目录的 `nodes`、`tools`、`ext`、`skills`、`agents`）和插件配置（`nodeConfigs`、`toolConfigs`、`extConfigs`、`disabledSkills`、`pluginInstalledAt`、`pluginMarketIdentifiers`、`remoteConnections`）在存储的 `plugins/` 下只有一份；插件代码要在本机磁盘上才能加载，每个实例在数据目录原位置保留一份副本。实现在 `apps/server/src/utils/plugins/sync.ts`，只用本机磁盘时什么都不做。
  - 同步按文件做三方比较（本机现在、上次同步时、存储现在，本机记录在数据目录的 `pluginSync.json`）。只有一边变了带到另一边，两边都变了以存储为准并记日志。配置按“键 + 插件”一条一个对象（`plugins/settings/<键>/<名称的 base64url>.json`），两台实例改不同插件的配置不会互相覆盖。新加入的实例两边都有的以存储为准、只在本机有的传上去，换了存储位置当作第一次加入。进程首轮同步时，本机缺件从存储取回，不当作卸载。存储里一个插件文件都没有而上次同步时有，视为存储配错或读不到，不删本机插件。部分条目未列出时，按已同步的路径逐个核实。
  - 时机：启动时先同步一次（取回插件和内置插件的安装标记 `initialized`、`bundled.json`，管理员卸掉的内置插件不会被新实例装回去），再安装内置插件，装完再同步一次后加载路由；插件管理接口（`/api/nodes|tools|ext|skills|agents|plugins|desktop/plugins/*` 的非 GET 请求）成功后立刻同步；每 10 秒读一次存储里的修订号 `plugins/revision`，变了就同步；每 5 分钟全量同步一次兜底（对话里改全局技能等不经插件接口的改动靠它）。实测另一台实例 3–8 秒内跟上。
  - 不同步的：写入中的临时文件（类别目录下以 `.` 开头的）、节点服务的本机缓存 `nodes/pluginResources`。拉下新的工具文件时清掉 Bun 的模块缓存；节点、工具、扩展有变化时通知模型目录刷新。安装、卸载正占用的文件这一轮跳过；一个文件失败只记日志，不影响其他文件。
  - `ACT:` 同一个插件两台实例同时改，后同步的那台的改动被存储里的版本覆盖；修订号后写的覆盖先写的，漏掉的变化靠 5 分钟一次的全量同步补上。滚动升级时新旧版本的实例交替重启，内置插件会在两个版本之间来回，所有实例应升级到同一版本。`data/providers` 的媒体供应商不在同步范围（多租户的供应商在数据库里）。
- 成员仍不能使用本地模型通用调用、插件自定义模型、MCP 工具、对话定时任务、singleAgent、浏览器、插件开发。白模预演的内置 Agent 依赖 singleAgent，多租户下同样不开放：`trumanMap/src/index.vue` 不给编辑器 `generateAi`（发送禁用），输入区下方常驻“当前站点暂未开放白模预演的 Agent，请联系管理员”，宿主 Agent 让内置 Agent 回复（`editorAgentChat`）也报这句；万一收到 singleAgent 的 `403` 不去掉宿主工具重试，直接给这句；`agentHost.ts` 不请求个人化文档。宿主画布 Agent 用世界工具驱动场景不受影响。
- 没有对应路由的 `/api` 请求返回 JSON 404“接口不存在”，不记操作日志；多租户下这类请求仍先过访问策略（未登录 `401`、没有规则放行 `403`、只公开了部分方法的路径 `405`）。
- 并发：同一文件被两台实例同时保存时，靠带版本号的保存返回 `409`；`@toonflow/file` 的按路径排队和工作区文件锁仍只在单个进程内有效。
- 多实例部署时各实例共用同一个数据库（账号、会话、钱包、维护、操作日志、熔断状态都在库里，每次请求现读）、同一个文件存储（项目文件、对话记录、媒体任务记录）和同一个 `TOONFLOW_MULTI_TENANT_SECRET`（MySQL 部署必须配置，否则各实例解不开彼此加密的配置）。普通请求按客户端保持首选实例，故障接管期间保留原选择，恢复后自动回到首选实例。对话、插件等长连接和后续控制请求需要跟随执行实例，不能随普通请求切回。新增长任务路由时核对入口分流规则，双实例示例见 [multiTenantProxy.cfg](../deploy/multiTenant/multiTenantProxy.cfg)。实例退出后，媒体任务由别的实例按心跳接手，进行中的对话会中断。插件以存储为准，各实例自动同步（见上）。
- 多进程部署把 `GET /api/events` 和 `POST /api/collab/{join,send,leave,commit}` 统一送到同一协作进程。跨机入口和机内入口都要分流，参见 [跨机配置](../deploy/multiTenant/multiTenantProxy.cfg) 和 [机内配置](../deploy/multiTenant/workers.cfg)。主备切换后重新连接，从共享存储补读画布，按原操作编号核对未确认的提交，并补发光标和选区。协作不读写项目名片，不启动局域网发现，不持久化光标，也不改变对话的实例选择。
- 空间用量直接根据当前有效目录和文件大小统计。挂载路径使用存储列表里的大小，不跨请求缓存进程内用量。后台项目列表首屏不等容量统计，项目编号和当前查询必须与补回的结果匹配。
- 已在云端两进程共用 rclone WebDAV 的环境验证项目和文件读写。阿里云、腾讯云、AWS 和飞牛设备尚未实连。签名和协议已有示例及模拟服务验证。用之前先在配置弹窗里点“测试连接”。腾讯云列举结果可能不含刚上传的对象，使用此类存储时需另外验证限额检查。飞牛 WebDAV 在不支持范围读取或条件写入时退成整份读出再截取或先查再写。桌面原生应用在云端存储下没有实机运行过。

## 分阶段计划与当前过渡状态

- 阶段一（已完成）：启动模式、单一监听端口与账号统一（管理员并入账号表，全部走网址登录）。删除私有端口与 `10888` 双入口、主机启动密钥握手、主窗口超管后台、超管读写单机设置的分支。
- 阶段二（已完成）：项目登记与聚合项目存储。新增项目表，接口的目录参数改为承载 `projectId`，文件平铺在可自定义的项目存储位置，媒体任务记录按项目编号存放。
- 阶段三：平台公共配置。插件、本地模型等由管理员在后台统一维护并存入多租户数据区；移除供应商回退读取单机配置；多租户模式不再导入单机配置实例。
- 阶段四：收尾。桌面主机端的状态页与开启流程、尚未开放能力的取舍、单机旧项目的显式导入入口（已接入项目管理）、MySQL 实连验证。
- 阶段一曾临时使用的按账号分目录工作区 `multiTenant/workspaces/<账号ID>/` 已不再读写；其中如有内容原位保留，没有自动迁移进项目登记。
- 过渡期内 `apps/server/src/utils/conf` 仍被插件、供应商等模块导入，多租户进程因此仍会打开 `settings.json`；阶段三完成前不得宣称多租户已完全不读单机配置。
- 各阶段完成后在 [multiTenantContext.md](multiTenantContext.md) 记录实际改动、验证结果与尚未实现的边界；不能把计划当作已完成的功能。

## 普通账号管理

- 用户已明确要求真实普通账号列表、搜索分页、新增、启用／禁用与重置密码，入口为后台 `/multiTenant/users`。这些操作只允许已认证超管通过管理接口执行；公开创作入口和普通账号不能取得管理权限，也不借此改变超级管理员角色或新增角色分配功能。
- 列表、搜索、分页与总数来自实际 SQL 普通账号记录，不伪造用户、计数或业务指标。历史记录的时间字段为 `0` 时表示未知，不能显示为 1970 年，也不能在迁移时伪造为当前创建时间。
- 禁用是明确的账号登录状态，账号继续出现在管理列表中，不隐藏、不软删除、不删除项目或设置。本轮没有任何账号、数据库记录或线上对象删除授权，不能在重置、禁用或迁移中加入清理。
- 数据库持久化 `authVersion` 安全版本；重置密码、禁用和启用均须原子推进该版本，使已有会话失效。禁用与启用只在状态确实变化时推进版本，同时清除该账号的登录失败次数与锁定；对已是目标状态的账号重复请求，返回成功、什么都不改（不推进版本、不清锁定、不踢下线）。操作日志仍按请求记一条“启用或禁用账号”（日志由访问策略按请求记录）。认证同时校验账号启用状态与会话版本；重新启用只允许重新登录，不恢复旧会话。
- 登录的判断顺序（2026-12-12 定）：先判锁定，连续 5 次错误后 60 秒内返回 `429`，不校验密码，也就不透露密码对错；再校验密码，账号不存在和密码错误一律返回 `401`“账号或密码错误”（账号不存在时用随机哈希兜底），禁用账号输错密码同样返回 `401`，并计入失败次数和锁定；密码正确且账号已禁用时，才返回 `403`“账号已禁用”。已知并接受、暂不处理的两点：失败计数挂在账号行上，不存在的账号名永远不会出现 `429`；开放注册时，同名注册返回 `409` 也能查出账号是否存在。
- 新增与重置继续使用现有账号、密码校验及密码哈希逻辑，不能明文存储或回传密码、哈希与会话凭据。账号管理复用 `db`、`auth` 的公开导出，HTTP 层维持一接口一文件、统一校验和错误响应，不在前端绕过授权操作数据库。

## 业务数据源映射与模型接入边界

- 后台 `/multiTenant/sourceMapping` 只剩社区内容一项（成员首页的“探索”），保存后立即生效；模型与供应商的来源由“供应商管理”“模型路由与价格”决定，不在这里配置。SQL 契约只有 `community` 一个字段；目标只允许 `backend`／`toonflowCloud`，缺省是云端。这不是 SQLite／MySQL 连接配置，也不替代 `dataSource.json`。
- 多租户不提供插件市场（2026-12-11 用户：“插件市场用户看不到，后台也没有市场这个概念，所以数据来源设置是多余的”，追问后定为“插件市场去掉，社区内容还是可选源”）：成员侧栏和设置里没有插件市场，后台“插件管理”只有“已安装”，插件由管理员安装；渠道里 `/api/channel/plugin/*` 在多租户下谁都不放行（`403`）。数据来源里原来的 `plugins` 由市场模块的迁移 `0002SourcesWithoutPlugins` 去掉；早先本站插件市场的投稿（`multiTenantMarketItem` 里 `kind` 为 plugin 的行）和收藏表留着不读写，不删除。
- 映射独立保存在 SQL 表 `multiTenantSourceMapping`，不混入宿主完整设置或注册策略。读取、保存复用领域包与 ORM；保存携带 `revision` 并使用 CAS，旧版本冲突返回 `409`，保留客户端修改，不无条件重试、重置或删除记录。
- 仅已认证超管可访问 `GET /api/multiTenant/market/sources/get` 与 `PUT /api/multiTenant/market/sources/save`。公开创作网关拒绝管理路径并返回 `403`；普通账号或自报身份不能读取或改写平台映射。
- 用户后续明确授权模型显式路由、价格及余额扣费，覆盖此前“全部只存草稿、暂不计费”的阶段限制。模型请求通过 `gateway` 统一解析已启用显式路由实际处理，`models` 保留底层模型领域职责。
- 本站处理社区内容（2026-12-04 用户：“数据源映射改为本地处理以后，要能设置修改审核插件和社区内容”，选“成员投稿 + 管理员审核”；插件那一半在 2026-12-11 去掉）：
  - 选“多租户后端处理”时，`lib/channelRequest.ts` 经渠道的接入点 `u.channel.localChannel(req)` 把 `/api/channel/community/*` 交给市场模块的本站渠道（`utils/multiTenant/market.ts` 接上），身份取登录会话，不用 Toonflow 云端账号；选云端时需要账号的接口一律 `403`（成员不能借用主机的云端账号），不需要账号的社区读取仍走云端。会话接口下发 `sources`，创作端据此开放“发布作品”。
  - 记录在 SQL 表 `multiTenantMarketItem`（字段各异的放 `data`），读写都在 `market` 模块。成员投稿为待审核，管理员发布的直接上架；撤回、驳回、下架都只改状态，不删除记录和文件。成员在设置的账号页“我的投稿”（市场模块 `member/` 登记的区块）查看本人投稿的状态和驳回或下架原因，待审核的可以撤回，撤回只把状态改成 `withdrawn`；接口为 `GET /api/multiTenant/market/own/list`（带 `enabled`，表示社区现在是否由本站处理）和 `POST /api/multiTenant/market/own/withdraw`，只有成员能用。探索页在本站处理社区时有“我的投稿”入口。
  - 文件规则在 `market` 模块，根位置由宿主注入（`control.ts`）（用云端存储时在存储的 `market/` 下，本机时在 `data/multiTenant/market`），键为“类别/上传者/随机编号.扩展名”，类别只有封面、视频、项目包。文件先经上传签名拿到键，再 `PUT /api/multiTenant/market/upload?key=` 原样上传（只能写本人的键、每个键只写一次，整份读进内存，`ACT:`）。上传签名返回的 `uploadUrl` 带凭据 `token`（基座 `createSecret` 按用途名 `marketUpload` 加密的键、账号、过期时间，有效期 1 小时，不存记录；MySQL 部署签名同样需要 `TOONFLOW_MULTI_TENANT_SECRET`）。上传接口先核对凭据、按 `Content-Length` 核对这一类文件的上限（封面 10MB、视频和项目包 512MB）和本人额度，再读请求体，读完按实际大小再核对。每个账号的投稿文件额度固定为 2 GB 加 200 个文件（封面、视频、项目包合计，都是 `ACT:` 固定值，后台不能改），已上架作品引用的文件两项都不计入，超出任一项返回 `413`，额度已满时签名就拒绝；核对时先列目录数个数，超过个数上限直接拒绝，不再逐个读大小；不自动清理，超额由管理员确认后手工处理。读取经 `GET /api/multiTenant/market/file?key=`（登录后可读，支持范围请求）。作品的项目包链接是 `toonflow-market:<键>`，克隆时经本站文件链接的接入点直接从存储读取。
  - 本站作品没有制作过程（接口 `404`），详情页直接显示“克隆项目”，分享地址为空时不显示“分享”；本站处理时首页不再有云端的广告与赞助。
  - 管理员在后台“内容管理”的“作品审核”页审核（`market/admin/contentReview.vue`；接口 `GET /api/multiTenant/market/review/list`、`POST /api/multiTenant/market/review/decide` 通过或驳回／下架并写原因、`POST /api/multiTenant/market/review/edit` 改标题与描述，都以 `updatedAt` 做条件更新）。`decide` 按状态机：通过只接受待审核和已驳回，驳回或下架只接受待审核和已上架；重复的决定和对已撤回投稿的审核一律返回 `409`，并说明当前状态。
- 不新增云端个人账号映射，不复用全局个人云令牌为所有用户调用上游。用户售价与钱包按下方本阶段授权实现；不计算上游成本（2026-12-04 用户：“我们只计算自己的代理成本”）。充值设置与充值订单已在 2026-12-02 按用户要求加入（见“任务记录、充值设置与充值订单”），支付按驱动接入、没有内置任何一家；不增加其他未要求业务，也不加入空字段和假数据。

## 统一模型网关与宿主边界

- 所有模型入口复用模型服务模块（`@toonflow/multi-tenant-models`）里统一模型网关的同一编排契约。来源按路由 `target` 注册 `backend`／`toonflowCloud` 的 `ModelSource` 并由网关分派；模型类型使用同一适配器契约声明能力，不为文本、图片、视频、音频重新建立平行的路由或计费门面。
- `packages/multiTenant/models/server/gateway.ts` 在模型包内组装网关、来源和协议适配器。通过 `wallet.service` 取得账务能力，缺席时由平台承担费用，已声明但契约不完整时拒绝请求。生成与对话只用 `utils/ai/platformModels.ts` 的契约。`modelAdapters.ts` 只负责来源、上游协议结构、公开 capabilities、纯参数校验及可信最大用量；入口不得复制价格计算、钱包状态转换、来源选择和计费分支。媒体参数除平台参数边界外，还要按转发目标的模型声明校验：视频的 `duration`／`resolution`／`ratio` 必须落在 `durationResolutionMap` 的同一行（该行没声明 `ratio` 时比例不限），`mode` 必须是声明中的一项，`generateAudio` 必须与 `audio` 声明一致（`optional` 时不限）；图片的 `size`／`ratio` 必须在 `imageSizes`／`imageRatios` 内，音频的 `voice` 必须在 `voices` 内；没声明的项不限制。不支持本次参数的目标在解析时跳过，全部不支持时在建任务、报价、预占前返回 `400`，不发上游，不计熔断。
- 管理 HTTP 路由和宿主的适配文件（模型服务在 `models.ts`，账务在 `billing.ts`）只做身份授权、入参校验与转发：路由、供应商、目录、报价、生成调用网关，余额、充值、兑换码等账务管理直接调用账务模块。文本通过 `gateway.run` 组合预占、执行和完成处理，不恢复 `reserveTextCharge` 等入口自编排；结算失败不得进入执行失败的退款分支。
- 已认证身份通过服务端 AsyncLocalStorage 传递，在 Agent 模型配置创建时捕获并随 runtime 保留；每个 SDK turn（含摘要、子 Agent、singleAgent、A2A）沿同一 `gateway.run`、可信 usageTracker、报价与 finalize，不因后台继续运行而退回个人凭据或漏记账。singleAgent 复用解析后的 `runtimeModel`，不能按 alias 再走 SDK 默认模型回退；保留 Anthropic thinking 等协议元数据。此内部统一不开放普通账号原本 `403` 的 Agent 路由。
- 网关只投影使用可信 AuthIdentity 的 `id`／`role`，允许其携带 `userName` 等已认证附加字段，不因内部严格对象校验误拒绝真实文本入口；不能从客户端自报字段生成身份或提升权限。
- 网关统一创建加密 execution，冻结路由、版本和上游。请求摘要由网关对 owner、路由 ID／revision、规范化请求及显式 scope 计算，并与 `requestId` 绑定；调用方不自行拼接另一套哈希或重新读取当前来源来改派已提交请求。
- 完成处理通过统一 `ModelOutcome` 证据：可信 `usage` 才结算，明确未提交或失败／拒绝／取消且未交付才可释放；`unknown`、已交付但缺用量或结算失败保留预占。协议适配层提供可信用量与提交／交付证据，网关决定账务动作，不能只按 HTTP 状态或取消信号退款。
- 媒体持久任务继续负责两阶段落盘、工作区授权与输出交付哈希／实际秒数证明，复用同一 `reserveSnapshot`／`finalize`；不再自行决定路由售价、扣费或钱包终态。兼容旧 `modelRouteCipher` 与 legacy request hash 以恢复既有 pending 预占，不读当前路由、当前来源或新价格重新提交旧任务。
- 图片、视频、音频的工具入口统一使用媒体任务 start／wait，不绕过持久任务直接调用生成或供应商报价。任务缺少 `chargeId` 时禁止盲用 `taskId` 释放：必须通过冻结 execution、owner、原 scope／请求哈希及 `recoverExisting` 证明是同一预占，冲突时保留原记录。宿主确认未提交的异常只以进程内 WeakSet 证据释放，不信任供应商自报错误码；unknown 或已交付仍按统一规则 held。
- debug 与独立使用 DeepSeek 凭据的模型搜索在多租户模式下使用动态 direct-access guard 返回 `403`，真正请求前重新检查，不能因跨 await 前处于独立模式而直连。DuckDuckGo／Tavily 非模型搜索保留；受控工具须遵守统一能力入口，但可信第三方工具并不是执行沙箱，不能据此宣称任意插件代码已隔离。
- `apps/server/src/utils/ai/provider.ts` 集中供应商 schema、配置读取、上下文与输出上限、推理档位及协议能力，供 AI 执行与宿主来源适配共同使用；不能重新形成 `AI → multiTenantModels → AI` 的运行时循环依赖。
- 本轮是职责与依赖方向重构，不代表引入队列、分布式执行租约或新的跨实例协调能力。仍遵守现有身份、任务归属、幂等与持久化边界，实际验证按本轮结果单独记录。

## 模型路由、专用云凭据与余额计费

- 开通引导选中 Toonflow 后，每次从供应商页点“下一步”都用站点登录后的 Web 凭据重新获取一次 `getModelPrice?type=all`。即使供应商配置未变化也不复用先前报价。仅选其他供应商时不发起官方询价。按模型类型和原始 `codeName` 精确匹配，人民币报价只在当前管理员定价目录中使用。自动定价按本次报价重算，不覆盖手填价格和已保存的成员售价。
- 能够按现有计费方式准确表示的单价、阶梯、按星期或每天生效的时段及条件规则按每元比例和加价计算售价。需要额外用量、响应值或其他无法覆盖的条件时，保留可读的报价信息并提示手填。黄框代表缺少成员售价。输入和输出分别估算盈亏，收益用绿字，亏损或站点承担的费用用红字，持平用普通文字。
- 「模型路由 → 批量配置」只显示尚未配置的默认路由，可按分类、供应商和关键词筛选，改变筛选会清空勾选。批量确认将所选默认路由分别赋予独立编号，一次提交全部路由和当前修订号。沿用单条保存的校验；对外 ID 冲突时先取消重复选择或单独配置，不自动合并或覆盖。批量确认不设置价格。
- 模型路由卡片和成员目录由同一网关判定开放状态。启用账务时，路由页和定价页都只统计已启用且缺少当期售价的路由。定价菜单可见且路由已注册时才显示「前往定价」和「立即定价」，否则保留未定价提醒。定价页的未定价筛选与地址中的 `unpriced=1` 同步，取消筛选后仍能给停用路由定价。未启用账务时不要求价格。上游不可用指未能解析出有效的转发目标或公开能力，不代表探测了实际供应商网络。
- 后台 `/multiTenant/providers` 维护供应商与平台专用云凭据：与单机一致，Toonflow 是“文本供应商”“媒体供应商”两栏顶部固定的官方卡片，不能删除，从任一栏登录平台使用的 Toonflow 账号，同时同步文本和媒体模型。已有授权可以直接同步或重新登录。`/multiTenant/models`（模型路由）维护转发设置。已添加供应商的每个模型还没有路由时，按原名转发到原模型列出（未配置路由，默认一个目标、权重 0、默认熔断），保存后才成为真正的路由；管理员可以让对外名称转发到别的模型，对外名称已被其他路由占用时不再列出该默认行。点卡片打开编辑弹窗，卡片右上角的开关直接上架或下架（即启用、禁用）。页面照单机“账号与余额”的模型列表（`modelCatalog.vue`）做：顶部“模型分类”切换（全部／文本／图片／视频／音频）、状态筛选与搜索，每条路由一张卡片，用 `@toonflow/model-icons` 显示图标，卡片按权重列出转发目标（优先／备用、权重、熔断中）。编辑弹窗左边是对外模型、转发模型（直接勾选供应商里已添加的模型，可多选，每个填权重）、熔断，右边固定显示转发图谱（`components/routeGraph.vue`：对外模型连到按权重分档的目标，优先档实线、备用档虚线、熔断中标红）。`/multiTenant/records` 查看全部账号的任务记录，`/multiTenant/recharge` 维护充值设置并查看、关闭充值订单。模型、供应商及账务管理接口仅允许已认证超管，公开创作入口返回 `403`。路由保存使用 `revision` CAS；旧路由 ID 不得移除，只能停用，不删除历史关联与账目。
- 后台“模型服务 → 模型定价”按路由编号和类型单独保存售价，使用售价自己的 `revision`。固定价可直接使用。分时计价（`scheduled`）由默认价和最多 24 条时段规则组成，按北京时间的 `HH:mm` 匹配，含开始、不含结束。`weekdays` 为可选起始星期，周一至周日用 1 至 7 表示，省略时每天生效。结束早于开始表示跨午夜，起止相同或实际生效时段重叠时拒绝保存。各段和默认价都须适用于当前模型类型。
- `modelBilling.terms()` 在服务端选定当前价格。创作端的文本、图片、视频和音频模型名称只显示路由名称，不拼接价格。对话每轮通过 `currentTerms()` 重新取价。一次请求的预占、转发重试、回复报价和结算沿用同一份价格。媒体任务从封存时起沿用快照，恢复时不再按当前时段选价。
- 跨分类识别上游模型时同时比较分类、来源、供应商 ID 和上游模型 ID。批量配置的供应商筛选区分文本和媒体供应商。路由内部目标仍用原有的三项键，对外模型 ID 在所有分类中唯一。
- 目录中的当期费率与本次生成的预估总额分开处理。图片、视频、音频节点通过 `POST /api/ai/media/price` 按请求参数询价。重新读取目录后，选中模型的 `salePrice` 内容变化时刷新价签，不能从模型显示名推算费用。多租户媒体报价只合并同一计价规则下进行中的同类查询。启用费用提醒时，确认生成费用前重新读取目录并向服务端询价。查询失败时提示重试并停止本次提交，明确无报价时仍可继续生成。
- 官方账号登录只走模型模块的超管接口。先用 `GET /api/multiTenant/models/cloud/captcha` 获取图形验证码，随后向 `POST /api/multiTenant/models/cloud` 提交 `{ expectedRevision, credentials: { userName, password, captcha, originalCaptcha } }`，沿用已有账号同步只提交 `{ expectedRevision }`。登录参数整体参与审计脱敏，服务端复用单机渠道登录并取得供应商配置，校验通过后按版本加密保存授权和模型配置。密码、验证码不持久化，成功只返回版本号和配置状态。上游登录失败不应使本地管理会话失效。不得接受前端直接提交的令牌，也不开放单机渠道账号接口。
- 对外别名 `publicId`、内部永久 `route.id` 与各转发目标的真实 `upstreamModelId` 必须分开。例如创作 Web 请求 `qwen8`，经多租户后端路由到实际 `gpt6` 或 Toonflow 云来源；管理员可编辑别名及改绑上游，但不能改变既有路由的内部身份。旧记录未设置 `publicId` 时回退内部 UUID，别名不能重复或占用其他路由的内部 ID。
- 保存仅对新建、新启用、类型改变，或新增了转发目标（按 `target/providerId/upstreamModelId` 比较）的启用路由检查这些目标的当前上游可用性。既有失效绑定不变时，不能阻止逐条停用、改名或改价；继续保留永久 ID、schema 和 CAS 校验，不能将兼容旧失效记录当作允许新建失效绑定。后台路由弹窗在前端按同一口径检查：原有失效目标只在弹窗里提示、不阻止保存；读不到可用模型时前端不判定目标失效，交给服务端保存时检查。
- 创作端目录每条路由仅发布一条 `providerId: "multiTenant"`、`modelId: publicId`，并带 `routeId` 供旧 UUID 选择迁移；不能把别名和 UUID 发布为两个重复模型。共享选择逻辑应按旧 `routeId` 找回并迁移到当前 `modelId`，旧供应商／模型配对仍不能绕过网关。新请求按当前绑定解析，历史 execution、价格和任务快照沿原路由 ID／版本恢复，不受改名或改绑影响。一条路由的公开能力无效时只跳过这一条并在服务端记日志，不让整个目录失败。
- 文本、图片、视频、音频选择统一复用 `nodeAi`／`modelCatalog`，设置目录也来自同一来源。平台选择保留稳定 `routeId`，真正 HTTP 提交前 fresh 读取目录解析当前 `publicId`；兼容旧 UUID 与仍能关联的当前 alias，离线旧 alias 无法关联到内部路由时明确要求重选，不能猜绑定或静默选其他模型。多租户成员在节点或对话里模型列表为空时显示“暂无可用模型，请联系管理员开通”：由宿主 `workspace/index.vue` 经 `modelLoginGuide` 注入（用 `modelSelect` 的节点不用改），宿主 `modelPopover` 与白模预演的 `agentModelPicker` 各自切换 `noDataText`，提示用户去设置配置模型、去插件市场启用、更新程序这类成员做不到的引导，按 `getPlatformName()` 是否有值切换成联系管理员的说法，单机仍是登录或配置引导，原句不变。目前切换过的只有：nodeShared 的 `nodeError.vue`，以及白模预演的 `sceneStudio.vue`（外部 Agent 无模型报错、通知标题；输入区下方的常驻提示在多租户下是“当前站点暂未开放白模预演的 Agent，请联系管理员”，见上文“仍明确拒绝的”）、`agentModelPicker.vue`、`index.vue`（模型不在列表、宿主不支持保存）、`singleAgent.ts`（插件未启用、最大输出长度）。其余节点里“请先启用X节点插件”（视频、图片节点，帧分析节点的 `resultNodes.ts`，`mediaToolDialog.vue`、`useAudioTranscription.ts`、白模预演导出到画布）、“请更新插件”（`assetModelResolver.ts`）、“请确认 Toonflow 服务端已更新”（`nodeAi.ts`）仍是单机说法，没有切换。
- 共享语言／媒体目录只合并进行中的请求，不缓存目录结果，不启 interval 轮询。切回窗口复查已读取的空闲目录，内容摘要变化时通知其他节点复用本次读取。仅切回窗口不清空报价，供应商配置变化仍主动使相关目录和报价失效。成员目录为空时优先按本次响应头 `X-Toonflow-Empty-{text|image|video|audio}` 分别说明未配置路由、已停用、未定价、上游不可用或混合原因，读取失败单独提示重试。响应体仍为模型数组，不向成员透露未开放模型、供应商或内部路由。后台改别名／售价后，同一路由选择应随目录更新名称与价格，不强迫重新选择。多租户下关闭旧供应商余额／SSE 与个人云安装的迟到写回，本人 SQL 钱包沿用现有账号 UI，不另建一套余额状态。
- 云凭据、供应商配置和内部执行快照使用 AES-GCM 加密，无个人云令牌回退。公开创作 DTO 不回传平台供应商源码、配置或凭据；私有超管供应商维护可按授权读取和编辑 source／config，不能将公开 DTO 的限制误解为禁止此维护功能。加密主密钥与平台专用云令牌不回传前端。公开能力与规则里的凭据检查只比对不少于 8 个字符的敏感配置值，更短的占位值不当作凭据。
- MySQL 部署必须配置共享 `TOONFLOW_MULTI_TENANT_SECRET`，其值为 32 字节密钥的标准 Base64；各实例使用同一密钥。SQLite 默认可在实际 `data/multiTenant/modelSecret.key` 独占创建密钥，权限为 `0600`；缺失、损坏或密钥不匹配须明确报错，不自动重置已有加密数据。
- 价格用最多六位小数的十进制字符串传递，以 BigInt 整数微单位计算；每条路由只设置成员售价，没有上游成本字段。计费只有一种单位 Credits（`@toonflow/multi-tenant-billing/config` 的 `billingUnit`）：价格、余额、充值到账、兑换码、后台加余额都以它计，任何表、配置、接口和界面都没有币种字段或币种选择（用户 2026-12-04 要求“默认为Credits，只有一种”）。页面显示金额时统一拼上 `billingUnit`，不在各处写死单位文字。计价方式参考 TF-Router：文本按量（`perMillionTokens`，输入、输出、缓存读取、缓存写入四费率）或阶梯（`tieredTokens`，按本次输入加缓存读写的 Token 数选档，2–10 档，上限递增、最后一档不设上限）；媒体按次（`perRequest`）或规则匹配（`rule`），音频和视频还可按秒（`perSecond`）。按秒音频必须设置每次预占上限 `reservation`（站点单位），视频不接受该字段。多条件规则按秒仍仅限视频。规则匹配按请求参数（`resolution`、`ratio`、`size`、`duration`、`generateAudio`、`other.<字段>`）从上到下取第一个条件全部满足的方案，明确都不满足时用兜底价，无法核实当前方案所需参数时拒绝计价，没有兜底价就以 `400` 拒绝；预占前由 `resolveModelPrice` 把规则换成按次或按秒的具体价格，预占与结算都用这个价格。未知必要用量不能当作零，实际扣费超过预占时封顶到预占额，差额由平台承担。
- 平台超管本人不扣内部钱包。每个普通账号有一个个人钱包，只能查看自己的账目。普通账号默认由本人付费，加入团队后按下节由队长代付。管理员在后台“账户余额”页（账务模块自己的页面，列表按页批量读 `POST /api/multiTenant/billing/balances`）给单个普通账号增加余额，金额必须为正，使用 `requestId` 幂等，不支持负值扣减与删账；对管理员账号返回 `404`“账号不存在”，已禁用的成员可以加（户主可能先充值再启用）。成员自助充值走充值订单，不走这个入口。账号页展示本人余额、预占、可用余额和最近 20 笔安全账目，不回传平台余额或内部快照。本人付费时，预占余额不足返回 `402`：开放了自助充值时提示到“设置 → 我的账号”的钱包充值，未开放（或充值设置读不出来）时提示联系管理员充值；不设后台配置项。这个 `402` 带错误码 `BILLING_INSUFFICIENT_BALANCE`，Agent 对话只原样显示带这个码的提示，其余 `402`（例如上游自己返回的）一律用通用文案，不把上游原文给成员。个人钱包的余额及最近流水使用同一查询，返回同一个读快照。总览的已结算金额用整数微单位准确汇总，不能先转成 JavaScript Number。
- 一条路由可以有 1–10 个转发目标，每个带权重（0–100，2026-12-04 用户要求“权重从0开始，越小越大”：数字越小越先用）。每次请求先按权重数字从小到大分档，同档随机打乱，跳过熔断中的目标；当前目标失败且还没有向用户交付任何内容、请求没被取消时，转到下一个目标，全部失败才把错误交给用户。预占只做一次，按所有可用目标里最大的用量上限预占；换目标不重复扣费，结算用最终成功的那个目标的实际用量。
- 熔断按路由配置（连续失败次数 1–100、熔断时长 5–86400 秒，默认 5 次、60 秒）：某个目标连续失败到次数后在熔断时长内不再使用，到时放行一次试探，成功清零，失败重新熔断。未提交（`notSubmitted`：本地参数、文件等问题，还没去调用上游）就出错的不计数，调用方中途取消的也不计数。媒体任务只把明确失败（`MEDIA_TASK_FAILED`）计入熔断，上游已接单、只是轮询中断或结果未知的不计（任务记为 `interrupted`）。文本请求连接被拒（`ECONNREFUSED`）或域名解析不到（`ENOTFOUND`）时请求虽然没发出，但已经去调用上游、说明目标不可达，所以不算未提交：计费按上游拒绝处理、可以释放预占，熔断计为目标故障；超时、TLS 握手失败这类说不清是否发出的仍按结果未知。参数合法但被上游明确拒绝的成员请求（内容审核、参考素材被拒等）目前仍计入共享熔断，是否排除或改为按账号限频待用户决定。熔断状态存在模型服务模块自己的表 `multiTenantModelCircuit`（键是“路由编号 + 目标”的 SHA-256），所有实例共用：失败计数用一条插入或更新语句累加，冷却到期后的试探用条件更新抢占，只有一个实例能放行这次试探，没抢到的换下一个目标；读写状态出错只记日志、照常尝试，不影响结果与结算。管理员用 `GET /api/multiTenant/models/circuits` 查看当前熔断状态，后台页面据此标“熔断中”。对话 Agent 把每个目标注册成运行时供应商 `${providerId}#${序号}`，历史消息的身份映射只在只有一个目标时生效。
- 文本在调用上游前按上下文窗口、最大输出和缓存读取／写入上限保守预占，阶梯价格计算所有可达到档位的最高金额。每档输入与缓存共享档位上限，先分配给单价较高的项。成功后按实际用量选档结算并退回差额，缺项或全零用量不作结算依据；失败按已确定状态释放。所有目标都失败时按全部尝试的证据结算：只要有一次结果未知就保留预占，不按最后一个目标的证据结算；结果未知时仍按上面的失败转移换下一个目标。多租户模型 SDK 自动重试关闭，未知上游结果不得通过自动重发形成重复执行与扣费。
- 媒体任务先持久化任务意图、`ownerUserId` 和 `modelRouteCipher`，再原子预占并保存 `chargeId`。每次新提交前以账本的 `reserved` 状态和上一份 `submissionId` 为条件原子领取本次提交凭据，首提要求原凭据为空。先把新凭据和目标写入私有任务记录，才可提交。恢复轮询沿用原凭据，只有上游明确失败才能换目标。旧凭据不能再次提交、自动结算或释放新的预占。按秒视频的请求时长须由所有可用目标明确支持。按秒音频用冻结的单次上限预占，不能用成员传入的秒数。两者交付后均核对文件哈希并探测实际时长，缺少时长时保留预占待复查。结算时先计算实际金额再封顶，不能将单笔预占上限套到封顶前的计算值上。终态任务收到迟到事件时直接返回原金额和封顶标记。
- `interrupted` 或上游结果未知时保留预占；只有明确未提交或上游确认失败且无交付时才释放，取消本身不证明上游未执行，已有可信用量与交付则按统一 outcome 结算；无法确定时保留预占待处理。媒体任务的检查点记录当前目标与已尝试的目标：上游明确判定失败（`MEDIA_TASK_FAILED`）时按权重转到下一个目标重新提交，同一个预占不重复扣费；试过的目标全部明确失败时，一律按明确失败结束并释放预占，与路由有几个目标、是否有目标在熔断无关，恢复时上游明确失败而其余目标都在熔断也一样；“全部目标明确失败”用进程内标记判断（`generation.ts` 的 `isMediaTaskFailed`），不改写原错误码，本地错误（找不到参考文件等）保留原错误码和友好提示，不暴露服务端路径；上游调用后未取得任务号、轮询中断或结果未知时均不换目标重提。媒体任务登记为执行中之后、每次请求上游之前（含换目标、恢复后重提）按项目登记再核对一次（`generation.ts` 的 `beforeSubmit`，由生成与状态接口按当前请求传入），项目已进回收站或不在了就按未提交结束、释放预占，成员看到“项目不存在或已删除”；Agent 工具发起的任务靠对话的忙碌检查。剩余空隙（`ACT:`）在移入回收站“先检查、后标记”之间，本进程内约一次数据库更新，跨实例还要加上读任务记录的时间。恢复只沿用原任务、执行与价格快照并对账，不能换路由重提；预占复用不代表已取得任务执行租约。结算、释放及幂等通过 SQL 原子状态转换，不能把取消请求或中断当作已完成退款。
- 超管可在用户账目中显式释放仍处于预占状态的请求，须冻结目标用户和请求 ID，填写 1–256 字符原因，并记录操作者与原因；仅原子转换预占记录，已结算／释放的请求不再次退额。手动释放后该请求不再向用户扣费，仍在进行的上游费用由平台承担；这不代表上游已取消，恢复也不能将已释放请求重新提交。
- 节点查询媒体任务状态（`nodeScaffold/src/nodeAi.ts`）：明确的 4xx（例如项目已进回收站的 404“项目不存在或已删除”）立即按失败结束并显示服务端说明；408、429、402 和 409（多为同批里单个任务抛出的，下一次查询时出错的任务单独拿到失败结果）、`data.code` 为字符串的 4xx（多为系统错误码，例如文件被占用）、没有响应或 5xx 仍按临时故障处理，最多等 90 秒。节点与 nodeShared 请求本应用接口统一用 `@toonflow/nodes-scaffold/nodeFetch`：没有收到响应或读响应体时断开，给和宿主一致的“请求失败，请检查网络连接”“请求超时，请重试”，不显示浏览器原文。
- 普通任务 DTO 只返回本人获准字段，不回传 `providerData`、平台余额、上游源码或凭据；状态、取消、恢复与账本操作均重新检查归属。普通创作入口新增模型能力只放行精确的 `/api/ai/models`、`/api/ai/generate`、`/api/ai/media/models`、`price`、`generate`、`tasks/status`、`tasks/cancel`（宿主的规则），账务模块的 `/api/multiTenant/billing/own/balance`、`own/recharge/get`、`own/recharge/create`、`own/recharge/check`、`own/redeem`，以及基座的 `/api/multiTenant/password`，不放宽其他管理或执行入口。

## 团队与成员限额

- 侧栏“团队”支持创建团队或输入邀请码直接加入，账号页不挂载团队面板。同一站点每个普通账号只能属于一个团队，队长也占一个名额。只有队长能查看邀请码和调整每位成员的累计限额。成员只看自己的用量，超管可在“团队管理”查看团队和成员用量。
- 队长和成员进入素材库时都在根目录看到以各自账号名显示的成员文件夹。建队或入队后，全部已有和新增的个人素材直接共享，所有成员均可使用、上传、标记、重命名、移动和删除原件，不设角色开关。成员根目录由团队名单决定，不能手动修改。移入另一成员目录的素材归目标成员，离队、被移除或解散后每人保留当时自己目录内的素材。团队模块停用时只开放本人素材。打开素材库时，页面在可见期间每 8 秒用 `list?membersOnly=true` 复核成员变化，素材变更通知限同一实例中本人或同队仍有效的会话。
- 队长可逐个共享或撤销本人名下的正常项目。成员看见本队当前共享的项目，进入同一个工作区创作、保存、生成，修改的是原文件。共享不改变项目的所有权、存储位置、空间归属或个人设置。共享变更按项目、团队的顺序锁定，核对所有者、当前队长与团队版本。团队和项目的 `sharingId` 匹配才可能授权，工作区还须通过 `team.access.canUseSharedProject` 核对当前站点、队长账号和成员关系。撤销、离队、移除、解散或转让后原授权失效。工作区在文件提交和费用预占的事务内复核权限。共享标签仅在页面可见时每 8 秒及恢复焦点等时机复查，确认失权后关闭，网络错误保留现场。
- 共享项目通过 `useCanvasRoom` 提交节点字段和整条连线的增量。服务端按画布串行校验旧值、分组和连线关系，在项目写入事务中核对磁盘版本及操作编号，落盘后才广播 `commit`。同字段不同值冲突时拒绝整批，前端同步最新画布并提供未提交的副本。独立正文按文件修订号保存。刷新时在当前标签页按账号、项目和画布暂存未确认操作，冲突副本和独立正文仅供复制。
- 服务端按项目编号建房间，连接绑定成员及登录会话，收发前复核项目访问权，姓名取登录账号。`send` 只转发 `presence`（光标、选区和连线预览）及 `node`（独立保存的节点内容）。后加入或版本不连续时从服务端读取画布。刷新、退出和失权仅移除相关连接，其他人照常保存和生成。对话按账号隔离，不进入协作消息。
- 队长可在成员的“管理”菜单邀请对方接任，同一时间只允许一份邀请。原队长可撤回，受邀成员可拒绝或确认接任，候选人离队时邀请失效。接任确认前队长和付款人不变。确认后在同一事务切换队长、原队长退出、换邀请码并使原共享全部失效。新队长自行选择要共享的本人项目，原队长以后再接任也不会恢复旧共享。团队成员、限额与历史账目保留。
- 成员可自行退出，队长可移除本队成员，不能对自己执行退队或移除。移除时同一事务内更换团队邀请码，旧码立即失效。主动退出不换码。离队后账号切回个人付费，可以创建或加入其他团队。已预占任务仍按原付款人结算或释放。
- 只有队长可以确认解散团队，只有队长一人的团队也可以解散。解散时校验队长身份和团队版本，整队切回个人付费与邀请码失效在同一事务内完成。队长和成员可立即另建或加入其他团队。解散不可撤销，保留原团队和账目，后台显示“已解散”。加入时须确认队长的付款归属仍指向该队。
- 第一次加入某队时默认不限额。限额按 Credits 累计，不按周期重置。留空取消限额，设为 0 暂停新的付费任务。调低限额不取消已预占任务，已有消费与预占都占用额度。离队后保留该队限额与用量，回到同一队时继续生效，换队时各队独立。
- 新模型请求按调用账号确定付款人，有项目时仍须校验项目归属或当前共享权限。账务在预占事务内调用 `team.access.resolveSponsor`，核对队长状态、累计实扣加预占和队长可用余额。超限或队长余额不足返回 `402`，不改扣成员个人余额。流水的 `userId` 是发起人，代付单另记 `teamId` 与 `payerUserId`。结算与释放始终认原付款人，同一事务更新钱包和成员用量。团队通过 `billing.teamUsage` 读取用量。账务启用、团队停用时，新任务按个人付费。
- 计费预占不接收调用方指定的 `teamId`。本人付款时 `teamId` 与 `payerUserId` 同为空，队长代付时两项必须同时存在，付款人与发起人不同。只有这两种模型流水进入任务查询、统计、恢复和结算。旧团队独立钱包不再读写，缺少付款人的团队流水不能改扣个人钱包。切换前应在原版核清未结的独立钱包预占。
- 协作分镜、项目绑定、独立团队钱包和单项目交接只保留已发布的数据库迁移和既有数据，不提供业务读取、写入、转换或回退。团队、工作区、账务模块各自只声明读取当前写入版本。切换需同步更新模块和部署基线，不改写迁移历史。

## 任务记录、充值设置与充值订单

- 后台 `/multiTenant/records` 的任务记录来自 SQL 流水 `multiTenantBillingLedger` 中 `kind = model` 的记录：每次计费的模型请求一条（文本每次调用、媒体每个任务），包含账号、模型名、类型、状态、金额（不含上游成本；口径与成员账目明细一致：已结算的是实扣金额，已释放的显示退回的预占额，总览页的任务记录小表同样带状态列）。按账号搜索、按状态筛选、由 SQL 分页；只读，不提供删除或改写。
- 管理员本人不扣费，所以管理员自己的调用不产生任务记录。任务记录不含项目、提示词和输出文件；媒体任务的这些内容仍在 `multiTenant/mediaTasks/<projectId>/`。
- 充值设置属于平台公共配置，保存在 SQL 单行表 `multiTenantRecharge`（JSON 加 `revision`，条件保存，冲突返回 `409` 并保留页面上的输入）。内容为是否开放、最多 12 个面额（支付金额与到账 Credits 分开；支付金额是付给支付系统的钱，币种由支付系统那边决定，本站不记录）、给成员看的说明；开放时至少要有一个面额，并且至少启用了一种支付方式（否则 `400`）。
- 充值订单保存在 `multiTenantRechargeOrder`。成员在账号页选择面额和支付方式下单，金额、支付驱动（`driver` 列）与付款渠道（`details.channel`）在下单时固定，之后调整面额不影响已提交的订单；订单编号由客户端的 `requestId` 充当以实现幂等，同一编号不同内容返回 `409`。支付渠道使用单独的 `paymentNo`，任何下单重试都不能改写已绑定的渠道订单号。每个账号在付款有效期（下单后 60 分钟）内最多 5 张待支付订单（软限制）。管理员不使用钱包，不能下单。
- 到账只有一个入口：`billing` 包内部的 `completeRechargeOrder(orderId, externalId)`，查单核实订单与渠道交易、持久化付款凭证后调用，也用于恢复已核验的付款凭证。它在同一个数据库事务里把订单改为已到账，写入一笔 `credit` 流水（流水编号由服务端随机生成，订单编号记在 `details.rechargeOrderId`）、增加钱包余额。重复或并发调用只到账一次，靠订单行加锁、只有从待支付或已关闭改为已到账的那次写流水来保证；订单编号由客户端给出，不能拿它当流水编号，否则与模型请求的 `requestId` 共用流水主键，会被占用后卡住到账。任何到账路径都必须经过它，不能另写一套加余额的逻辑。
- 充值只走支付，没有人工确认到账（2026-12-04 用户明确：开启充值就必须是自动化）。`/api/multiTenant/billing/recharge/*` 与 `payment/*`（通知除外）仅管理员可用，管理员可查看、主动查单和关闭订单，不能直接标记为已支付。
- 支付按驱动接入（2026-12-11 用户：“目前数据库，存储都是模块方式的，哪支付的也是不是可以模块式的”，同意方案后补充“不需要提前内置好，做好基座就好了”），和文件存储、数据库同一个思路，但支付驱动属于账务模块：约定 `PaymentDriver` 在 `packages/multiTenant/billing/payment.ts`，账务包只认驱动的三个动作——`create`（下单，返回跳转地址 `redirect` 或二维码内容 `qrcode`）、`notify`（用请求原文验签并解读通知，返回给支付服务的回复和可选的 `paid`）、`query`（按商户订单号查单，`paid`／`unpaid`／`missing`）；外加 `name`、`displayName`、`configRules`、`validateConfig`、可选的 `describe` 与 `channels`。2026-12-11 用户追问“计全，你看看标准和PerPay，易支付啥的”（当时按 Stripe、PayPal 和易支付核对基座。2026-12-14 用户明确 PerPay 指 GitHub 项目，应单独核对它的协议，不能以 PayPal 代替），对照各家官方文档与彩虹易支付源码后补了五处：通知可以是 GET（参数在网址里，`PaymentNotice` 带 `method`、`query`）；一个驱动可以声明多个付款渠道（`channels`，例如易支付的 alipay、wxpay，成员逐个选，订单记在 `details.channel`）；下单可以交回支付服务自己的订单号 `reference`（Stripe 的 Checkout Session、PayPal 的 Order 只能按它查单，记在 `details.reference`，查单时原样给回，页面拿不到）；付款方式多一种 `form`（新标签页 POST 提交表单）；下单时给出付款人的 IP 与 User-Agent（`payer`）。驱动给出的结果都过一遍结构校验，每个动作最多等 15 秒。一家支付服务一个驱动，按它自己的官方文档实现，不做让使用者填协议细节的通用驱动；之前的“发起地址 + HMAC 签名密钥”通用协议已删除（破坏性修改，旧的充值设置里的 `payment` 不再读取）。
- 账务模块现已内置微信支付普通商户 Native 扫码和支付宝直连商户当面付扫码，分别使用微信支付公钥模式和支付宝 RSA2 普通公钥模式。实现位于 `packages/multiTenant/billing/server/drivers/`，由同模块 `server/paymentDrivers.ts` 统一登记。两种方式默认停用，内置名称保留，不能用外部代码覆盖或卸载。支付金额为人民币元，精确到分。微信支付公钥切换期间可补充旧平台证书，以核验灰度期签发的回调。有未核清订单时不可变更商户或应用 ID。
- 管理员在“充值与支付 → 支付方式”导入、编辑或卸载外部驱动。外部驱动为数据目录 `paymentDrivers/<名称>.payment.ts` 下的单个 TypeScript 文件，只引用运行环境自带的模块。加载器按需扫描，文件变化后重新载入。云端文件存储下，外部驱动随插件同步。安装和静态检查复用宿主 `utils/drivers`，卡片与安装窗口由 `driverUiKey` 提供，配置窗口是 `admin/paymentDialog.vue`。
- 支付驱动助手在 `admin/paymentAssistant.vue`，与复制给其他 AI 的提示词共用 `driverPrompt.ts` 中的驱动约定。变更 `payment.ts` 时同步更新。仅管理员能读取外部源码和调用助手。对话使用站点文本模型，费用由站点承担。通过 `driverUiKey` 复用宿主的 `drivers/driverAgentDialog.vue` 和 `singleAgentDialog`。支付对话只开放配套的 `readPaymentSource`、`submitPayment` 与可用的提问、查阅文档能力，不能混入其他工具。`wallet.service` 检查对话和源码中的疑似敏感信息。不读取商户配置，不记录对话到操作日志。模型生成的草稿只做静态检查，管理员审核并点击安装后才会加载代码。编辑已安装的外部驱动时核对驱动标识及原文件摘要。
- 支付方式的配置存在账务模块的表 `multiTenantPayment`（每个驱动一行：是否启用、`configuration` 为 `{ config, secrets, secretCipher }`、`revision` 条件保存）。驱动配置里的密码输入框是密钥，用 `createSecret(...).seal(..., "payment")` 加密，任何接口都不返回，`secrets` 只说明哪些已填；保存时留空表示沿用。可以同时启用多种，成员下单时选；启用前配置必须能通过驱动校验，充值开放时不能停用最后一种（`409`）；启用中或还有待支付订单的驱动不能卸载（`409`），卸载只删驱动文件，保存过的配置留着。停用的驱动仍能收通知和查单，停用前下的单照常到账。“测试连接”用填写的配置查一笔不存在的订单（`payment/test`，不记操作日志）。
- 下单：新订单的商户订单号由服务端生成 16 字节随机数，编码为 32 位小写十六进制。`0006PaymentOrderNumbers` 迁移保留原有订单已经发给渠道的编号并建立唯一索引，付款有效期 60 分钟（`expiresAt` 交给驱动；Stripe 的会话最短 30 分钟、PayPal 的订单 3 小时内可扣款，服务要求更长时驱动取服务的最短值），默认通知地址是成员当前访问的站点地址加 `/api/multiTenant/billing/payment/callback/<驱动标识>`。内置驱动可填写站点公网地址替换默认的来源地址，保留原回调路径，微信支付需要公网 HTTPS 域名。创建订单前由驱动校验金额和通知地址。付款人 IP 取 `req.ip`（与操作日志相同，经反向代理时是代理的地址）。下单与变更收款商户共用支付方式行锁，在短事务中复核配置版本、钱包容量和待支付数量。管理员加款和兑换也给未核清单留足余额空间。相同请求号由数据库协调发起权限并复用加密保存的首次付款结果，重试时先查原单。发起超时保留订单，不按失败关单。
- 通知：路由只注册 GET 和 POST，访问规则也只公开这两种；基座访问策略对只公开了部分方法的路径，其余方法不按“模块里没列出的接口管理员可用”放行：任何规则都没登记的方法，入口在认账号之前就返回 `405`“这个地址不支持这种请求方式”并带 `Allow` 头（基座的 `methodNotAllowed`，宿主 `runtime.ts` 在公开判断之后、认会话之前调用），不按角色提示，也不记操作日志，管理员带会话也一样（Express 会把 HEAD 当 GET 处理，只靠路由挡不住）。`app.ts` 给通知路径保留请求体原文（`express.text`，不做 JSON 或表单解析），路由把请求方法、网址查询串原文、小写请求头和请求体原文交给驱动；验签不通过 `403`，驱动不在或配置失效 `503`，金额或驱动与订单不符 `409`，核对无误后将渠道交易号和待查任务一起持久化，再按驱动指定的格式应答。保存失败返回失败。通知本身不能增加余额，必须主动查单确认交易号、归属及金额。
- 成员打开付款窗口时每 3 秒调用 `own/recharge/check`，也可在充值记录中主动查单。管理员通过 `POST /api/multiTenant/billing/recharge/check` 提交订单编号，待支付、已关闭都能查单补到账。后台不能指定交易号、金额或强制到账。关单仍须过付款期限和 1 分钟时钟余量后先查单。旧的无驱动订单只能本地关闭。
- 关闭订单只改变状态为 `closed`，记录保留；已到账的订单不能关闭，关闭后支付服务确认收款的照常到账（钱已经收了，关闭只表示不再等这笔款）。没有退款、提现和负值调整。
- `0009PaymentReconciliation` 原库追加发码租约、加密结果、通知交易号、补查时间和次数。宿主调度当前已生效模块的 `background`，参与迁移停写及停机排空。每批最多 12 单，通过订单行锁和 `checkToken` 领取 45 秒租约，跨进程或重启后可接管。失败退避重试，未收到通知也补查。仅在确认到账或渠道给出可核对的终态后停止。支付宝 `TRADE_CLOSED` 只表示交易已终结，也可能为全额退款。单次或持续查无交易均不等于关单证明，保留核对。已验凭证与待核通知分开保存，订单、流水、钱包和凭证状态在同一事务提交。
- `0010PaymentCheckToken` 原库追加查单令牌。自动补单、成员查单和后台查单按同一令牌领取，MySQL 使用数据库时钟。持锁事务内不调用渠道。新通知、已验凭证、渠道终态、租约接管均会使先前发起的查单失去回写权限。MySQL 的支付事务使用 `READ COMMITTED`，先锁订单、再核对付款凭证，入账先写流水再锁钱包。回调争用订单行时使用 `NOWAIT` 和有界短重试，持久化失败返回失败。仅本地关闭的订单仍可补到账，有渠道终态证明又收到付款通知时后台标为“需核对”，不得自动加款。
- 每个账号在 `multiTenantWallet` 里只有一行钱包（主键是账号编号），充值与消费记在同一张流水表里；钱包、流水、订单、兑换码各表都没有币种列。任何路径都不删除钱包、流水或订单记录。
- Windows x64 上用隔离的 MySQL 8.0.46 实测过编译服务双实例启动、`0009` 升级到 `0010`、空队列调度和接口准入。未验证真实渠道收款、同单多路并发与故障接管，发布前须另外核实。

## 站点设置、兑换码、修改密码与总览

- 站点设置属于平台公共配置，保存在 SQL 单行表 `multiTenantSite`：名称、公告和通用设置默认值在 `configuration`（JSON），标识图片和登录页右侧图片各存两列（Base64 与类型；标识限 512KB，登录页图片限 5MB，按文件头核对格式；大小不在接口参数校验里按 Base64 长度拦截，由保存时按图片分别核对，超出时返回对应的中文提示），整行共用 `revision` 条件保存，冲突返回 `409` 并保留页面输入。读写在 `platform` 模块（`site.read`、`site.save`、`site.readImage`），接口为 `/api/multiTenant/platform/site/get`、`save`（图片不传表示不改，传 null 恢复默认），仅管理员可用；公开读取 `/api/multiTenant/platform/logo`、`/api/multiTenant/platform/loginImage`，会话的 `site.loginImageUrl` 带版本号，桌面端左侧为登录或注册表单，右侧优先展示自定义登录图，未设置或加载失败时使用内置奔马胶片。窗口宽度小于 800px 时不挂载右图。登录页的站点标识和名称仅显示一次。首页及探索共用的点阵背景与侧栏共用站点标识，等比显示图案。后台入口：名称、标识、公告、登录页图片、通用设置默认值在“站点设置”页。允许注册（账号模块）与默认项目空间上限（项目模块）不属于站点设置：允许注册在“用户管理”页顶部的“账号策略”里，默认项目空间上限在“项目管理 → 账号空间”一栏顶上。
- “站点设置 → 通用设置”在 `configuration.defaults.ui` 保存语言、外观模式、主题颜色、字体大小、移动端缩放和圆角，在 `defaults.general` 保存 Agent 通知、画布布局与合成优化、连线动画、高亮模式和颜色。站点表迁移 `0003SiteDefaults` 只补空默认值，不改账号。平台设置模块通过 `panelKey` 使用 Web 的 `general` 编辑器，编辑中的值不进入个人设置。
- 匿名会话只下发界面默认值，登录页与维护页使用公共外观，不请求账号设置。成员在读取时按字段合并，优先级为个人选择、站点默认值、产品内置值。个人设置只写本人改动，恢复跟随时只撤销相应覆盖项，节点菜单和快捷键等不受影响。管理员自己的后台外观继续使用个人偏好。撤下站点能力时清空站点默认值，保留个人选择。
- 站点名称最多 32 个字符、公告最多 500 个字符，留空表示使用默认名称、不显示公告。标识图片只接受 512KB 以内的 PNG、JPEG、WebP，服务端按文件头核对真实格式，不信任客户端声明的类型；SVG 可以携带脚本，目前不接受，需要时先加清洗与隔离再开放。保存时 `logo` 不传表示保留现有图片，传 `null` 表示恢复默认标识。
- 标识图片通过 `/api/multiTenant/platform/logo` 读取，登录页就要显示，所以不要求登录；响应带 `X-Content-Type-Options: nosniff` 与 `Content-Security-Policy: default-src 'none'; sandbox`，地址里的 `v` 是版本号。会话接口返回 `site`（名称、图片地址、公告），公告只在已登录时下发。单机模式的 `site` 始终为空，图片接口返回 `404`。
- 页面上的站点名称与标识统一取 `apps/web/src/stores/multiTenant.ts` 的 `brandName`、`brandLogo`、`customLogo`，由 `applySite` 写入并同步浏览器标题与图标；多租户会经过的界面不再写死“Toonflow”或直接引用默认标识。默认标识是单色图形、深色主题下反色，自定义标识按原样显示（`customLogo` 类关闭反色）。项目加载动画、关于页、对话欢迎图标仍是 Toonflow 默认图形，尚未跟随站点设置。节点是独立构建的，读不到宿主的 store：站点名称由 `stores/multiTenant.ts` 以响应式值挂在全局键 `Symbol.for("toonflow.platformName")` 上（定义在 `@toonflow/node-shared/groupNodeModels` 的 `platformNameKey`，单机为空），节点用 `getPlatformName()` 和 `getNodeProviderLabel()` 读取。平台模型（`providerId` 为 `multiTenant`）的分组名和费用提醒标题都用站点名称，模型来源标签不对平台模型显示“官方／第三方”；`modelLabel` 以模型名优先，放不下时由脚本量过后整个收起来源标签（`display: none`，不留空白、不占间距），不压缩模型名。浏览器通知的标题宿主用 `brandName`，节点用 `getPlatformName() || "Toonflow"`。后台“个人设置”页复用的 `panels/general/ui.vue` 按会话角色对管理员隐藏“画布布局模式”，说明文字换成后台的说法。
- 多租户首页不请求 Toonflow 云端的首页广告，顶部横幅只用来显示管理员发布的公告（沿用原横幅组件，公告里的行内链接经同一套清洗）。除上述管理后台侧栏和开通引导末步的商务微信二维码外，多租户模式下不显示 Toonflow 官方外链和赞助入口，不提供后台开关。首页账号菜单的 Github，关于页的 GitHub 仓库卡片和赞助商区块，画布帮助按钮（使用教程、BUG 反馈表、交流群、商务合作）仍然隐藏。单机模式保持原样。
- 兑换码保存在 `multiTenantRedeemCode`：数据库只存兑换码的 SHA-256 与开头 5 个字符，完整兑换码只在生成接口的返回里出现一次，之后任何接口都不再返回。兑换码 20 位，取自去掉 I、L、O、U 的 32 个字符，共 100 比特，无法靠猜测命中，因此兑换入口没有另做次数限制；输入时不区分大小写、忽略空格与连字符。
- 一次生成 1–100 个，面额、备注和有效期相同；有效期为 0 表示长期有效。状态只有未使用、已使用、已作废三种保存值，“已过期”由未使用加有效期按当前时间得出。仅未使用且尚未过期的码可以作废，保留记录。后台接口为 `/api/multiTenant/billing/redeem/list`、`create`、`disable`，仅管理员可用；搜索可填备注、开头一组字符或完整兑换码。列表使用 POST 请求体传参，不写入管理操作日志。
- 发码时默认按已保存的每元比例把人民币换算为每张到账面额，也可直接填写站点单位。未确认比例的站点只按站点单位发码。生成接口的 `amount` 始终为站点单位；按人民币填写时另附 `conversion` 中的每张金额 `yuan` 和 `expectedRevision`。服务端复算面额并在写入事务内复核版本，变更后须重新确认。兑换按生成时的面额到账，不随以后调整比例而改变。
- 成员在账号页兑换（`POST /api/multiTenant/billing/own/redeem`）：`billing` 包的 `redeem` 在同一个数据库事务里把兑换码改为已使用，写入一笔 `credit` 流水（流水编号随机生成，兑换码编号记在 `details.redeemCodeId`）、增加钱包余额；并发兑换只有一个成功，同一账号重复提交同一个码只返回已到账的结果，不会再加余额：回执带 `credited: false`，页面提示已兑换过、余额没有再次增加。管理员不使用钱包，不能兑换。任何兑换路径都必须经过这个入口。
- 账目里余额增加的来源由流水的 `details` 得出（管理员手动增加、充值订单、兑换码），在成员账号页和后台用户账目中显示。“说明”一列两处写法一致：余额增加显示“来源 · 备注”；模型调用显示“类型 · 模型名 · 释放原因”（账目 DTO 带 `type`）；已退回的记录金额显示退回的预占额（库里实扣仍是 0）。
- 本人修改密码（`POST /api/multiTenant/password`，基座的接口）对管理员与成员相同：先校验当前密码，与登录共用失败次数和锁定（连续 5 次错误后 `429`）；成功后推进 `authVersion` 使已有会话全部失效，并为当前浏览器签发新会话。启动参数用于创建首个管理员，也用于找回密码（见“运行模式与本机启动配置”的“首个管理员与找回密码”）：参数留在部署配置里时，每次启动都会把这里改过的管理员密码改回参数值；参数和当前密码相同时什么都不动，也不解除锁定。
- 后台总览（`GET /api/multiTenant/overview?since=`）的数字全部来自 SQL：成员数、已禁用数、`since` 之后新增的成员、待确认充值订单、未使用且未过期的兑换码、`since` 之后的任务数与已结算消耗。`since` 由页面按管理员所在时区的当天零点传入。不展示虚构指标。
- 这些表的建表与事务在 SQLite 上实际验证过；MySQL 的实现已写但未实连，不能宣称可用。任何路径都不删除站点设置、兑换码、钱包或流水记录。

## 后台版式

- 后台版式照单机的设置页面做（2026-12-04 用户：“后台的全部页面都需要优化，因为面向的也可能是普通用户，所以需要和单机版本的前端的设置页面一样”；中途又指出只照搬平铺样式“看起来没有布局没有设计”）。不再按“商业后台”的面包屑、大标题、大控件来做。
- 外壳在 `packages/multiTenantScaffold/admin/index.vue`：侧栏照单机首页侧栏（站点标志与名称、收起按钮，底部是账号菜单：个人设置、修改密码、退出登录；修改密码弹窗由宿主用 `@toonflow/multi-tenant-scaffold/member/passwordDialog` 显示，与成员账号页同一个），导航项照设置弹窗的分类列表。“个人设置”是宿主注册的后台页面 `/multiTenant/preferences`（`multiTenantPreferences`，`meta.hostPage`），复用 `apps/web/src/components/settings/panels/general/ui.vue`（语言与外观），存进管理员自己的个人偏好；不用整个通用设置面板，其中的画布、Agent、快捷键等设置对没有创作页的管理员没有作用。侧栏标题行的收起按钮照首页侧栏叠在右侧、不占位，7 个字左右的站点名能完整显示，更长的显示省略号，悬停看全名；右侧没有顶栏，像设置弹窗一样由外壳显示页面标题（18px）。菜单由各模块登记的菜单项汇总，侧栏与标题共用；新增页面在所属模块的 `admin/index.ts` 登记。字体不另设，与单机一样用页面默认字体。
- 页面只提供内容，根元素是 `article.adminPage`，外壳为它统一提供版式：`.pageActions`（放到标题行右侧的小号按钮）、`.pageDescription`（标题下一行 12px 说明）、`.settingSection` 加 `.settingHeader`（分组标题 14px、说明 12px、右侧小按钮）、`.settingCard`（圆角卡片，底色比页面浅一档；直接子元素 `.toolbar`、`.el-alert`、`.tableFooter` 贴着卡片上下边）、`.settingRow`（卡片里一行一项：`.rowTitle` 与 `.description` 在左，控件或 `.rowControl` 在右，行间分隔线；`.stackedRow` 把控件放到下一行）、`.infoCard`（统计小卡片）。内容列居中、最宽 1040px。这些只作用于 `.adminPage` 里面，宿主提供的单机面板不受影响。页面不再各写一套标题、卡片和 44 像素控件。
- 供应商列表与单机共用 `@toonflow/provider-web/providerList.scss`（卡片列表加整行“添加供应商”），与添加供应商弹窗的 `providerDialog.scss` 一样从 apps/web 挪进了共享包。
- 菜单分组为总览、运营管理（用户、项目、账户余额、充值、兑换码、任务记录、操作日志）、内容管理（作品审核）、模型服务（供应商、模型路由与价格）、平台设置（站点设置、插件管理、文件存储、数据库、数据来源、运行模式）（2026-12-04 用户：“后台设置的位置非常不合理”后重新归类）。“数据来源”只选社区内容的来源；“运行模式”是创作入口地址、创作端维护和多租户开关。“内容管理”下的作品审核按数据来源显示：社区内容选了“本站处理”才显示，没选时整个分组不显示；保存数据来源后侧栏立即跟着变，直接打开已隐藏的审核页地址会回到总览。
- 创作端维护（2026-12-04 用户：“还要给创作页面切换的功能，比如一键运维维护啥的”）：后台“运行模式”页一键开关，可写一段维护说明（最多 500 字），存在平台设置模块的策略表 `multiTenantSettings` 的 `maintenanceEnabled`、`maintenanceMessage`，接口 `PUT /api/multiTenant/platform/maintenance`（仅管理员，参数 `{ enabled, message, endsAt }`），状态随 `/api/multiTenant/state` 与会话返回；维护关闭时，会话不向访客和成员下发维护说明（`message` 为空），管理员经 `/api/multiTenant/state` 照常拿到上次的说明用于预填和编辑，库里的说明不清空。定时结束（2026-12-04 用户：“添加定时结束”）：`endsAt` 是毫秒时间戳，存在 `maintenanceEndsAt`，`0` 表示不定时；开启时不能选已经过去的时间（`400`）；读取时到点就当作已结束、`endsAt` 返回 `0`，不需要后台任务，多实例同时生效；手动关闭维护时页面一并清掉定时。后台用日期时间选择器设置，开关旁显示“维护中 · 某时自动结束”，登录页提示和成员维护页显示“预计结束时间”。开启后：成员除登录、注册、退出、会话等公开接口外的请求一律 `503`，并带响应头 `x-toonflow-maintenance: 1`，创作端的请求封装收到后整页刷新。统一处理在 `apps/web/src/lib/http.ts`：`registerApiResponses` 挂在全局 axios（`http.ts` 加载时）和 `lib/workspaceFiles.ts` 的实例上；多租户成员登录后，`bootstrap/multiTenant.ts` 调 `watchFetchResponses` 给全局 `fetch` 包一层，只读状态和响应头。调用处不再自己判断维护标记。`EventSource` 长连接读不到状态，要等下一次普通请求才会刷新；成员登录后只看到维护页（平台设置模块的 `member/maintenance.vue`：说明、刷新、退出登录），登录页表单上方显示维护说明；管理员照常登录和使用后台。已经在服务端运行的生成任务不中断。插件管理、文件存储两页直接用单机的设置面板（账号菜单的“个人设置”同理），由宿主 `apps/web/src/pages/multiTenant/router.ts` 注册同名路由并标 `meta.hostPage`，后台外壳不给这类页面传后台页面的参数。有待处理事项的页面把待处理内容放在设置之前。
- 操作日志（2026-12-04 用户：“后台没有操作日志”）：管理员的每一次改动（非 GET 请求，成功或失败都记）写一条到平台设置模块的 `multiTenantAuditLog`（只追加，不改不删）：操作人、方法、接口路径（小写）、状态码、参数、来源地址、时间。记录时机是响应结束或客户端断开（`close`），断开时状态记 `499`，页面显示“已断开”；来源地址、方法和查询参数在中间件入口先取好（`close` 时连接可能已关，读不到地址），请求体等解析完成后在 `close` 时读。管理员的登录、退出也记：两者仍是公开接口，由接口认出账号后调用 `runtime.ts` 的 `auditAccount`，登录失败认不出操作人，不记。哪些请求要记由访问策略（`access.audited`）判断：各模块在自己的 `access.unaudited` 里声明不记的只读请求。去敏与存储在 `platform` 模块（`auditDetail`、`audit.record`），宿主的 `platform.ts` 通过模块登记的 `audit` 调用。去敏规则：键名像口令、令牌、密钥、凭据，或是图片、脚本内容的，值替换为“（已隐藏）”；插件和驱动配置（键名 `config`：支付、文件存储、数据库、供应商、工具等）里哪些是密钥由各自表单声明（密码输入框），日志一侧看不到声明，所以 `config` 下的文字值一律记“（已隐藏）”，只留键名、开关和数字，驱动声明的密码项一律不记原文；值本身是私钥块、带口令的地址或 Bearer 令牌的，不论键名都隐藏；`GET audit/list` 返回前按同样规则再去敏一次（只隐藏、不再截断，“…共 N 项”保持写库时的总数），旧记录也不返回原文。长文本截断；不按层数截断，整体上限 16000 字符，超出时从最深一层起折叠成“…”，仍放不下才只记“参数过长”；数组最多记 100 项。个人偏好、插件界面通信、只做解析或测试的请求（供应商解析、存储与数据库连接测试、存储驱动校验、支付测试）和后台批量读取余额、空间上限的请求不记，以宿主 `utils/multiTenant/access.ts` 和各模块 `access.unaudited` 的声明为准。写日志失败只在服务端输出，不影响已经完成的操作。后台“运营管理 → 操作日志”按时间倒序分页查看，可按操作人或接口搜索、按成功／失败筛选，展开一行看接口、来源地址与参数；接口 `GET /api/multiTenant/platform/audit/list`（仅管理员）。操作名称由各模块在后台的登记里提供（`operations`），不属于任何模块的宿主接口在操作日志页面里映射，没有映射的显示原路径。

## 对话 Agent 与插件管理

- 登录成员可使用 `/api/agent`、`/api/agent/*`（定时任务 `automations` 除外）和只读的 `/api/tools/renderers`、`/api/tools/client`。对话接口经 `resolveWorkspace` 核对本人项目或有效共享权限，无权限返回 `404`。
- 项目内的对话按实际登录账号独立保存。工作区统一将逻辑路径 `.agent/` 解析为项目内的 `.agent/<账号编号>/`，隔离会话、子任务、上传附件、引用副本和聊天图片。项目文件列表和整包导出隐藏私有目录。旧的公共会话不读取、不搬移、不清理。单机继续使用原目录。
- 停止请求按登录账号、项目和运行编号核对，提问及画布工具回传也要匹配账号和项目。切换项目、刷新或卸载时只停止本页发起的请求。模型来自平台模型路由，计费沿用统一网关，实际操作人、项目所有者和付款人各自独立。超级管理员访问成员的项目对话和创作模型调用接口返回 `403`。
- 多租户下对话被收窄的能力（都在服务端判断，不依赖前端隐藏）：不读写全局记忆、全局 `AGENTS.md` 和自定义系统提示词（`utils/personalization.ts`、`agent/runtime/resources.ts`）；不提供插件市场工具、MCP 工具、浏览器、全局素材；内置工具 `pluginDeveloper`、`browser`、`webFetch`、`assetOperator`、`ffmpeg` 不下发（`agent/tools/index.ts` 的 `multiTenantBlockedTools`）；全局技能只读，对话里不能新建或修改（`agent/skills/index.ts`）。成员可主动在提及菜单选择本人或队友的素材，媒体副本写入项目内本人私有的对话目录。Agent 不能自行浏览或管理成员素材库。
- 多租户下对话用多租户版默认提示词（`agent/runtime/prompt.ts` 的 `composeSystemPrompt`，`buildSystemPrompt` 传了 `siteName` 就用它）：品牌是站点名称（未设置时为 Toonflow，会话创建时经宿主 `utils/multiTenant/platform.ts` 的 `readSiteName` 读一次），只用平台模型、没有适用的请用户换模型或联系管理员开通，费用核对指到“设置 → 我的账号 → 账目明细”；预扣与失败自动退还、不引导投诉的规则与单机相同。单机默认提示词逐字不变。
- 这些限制的理由是公共配置只能由管理员改、成员之间不能互相影响、成员不能让主机去访问任意网址或运行主机上的程序。要放开其中某一项，先给出对应的隔离办法，不能只删掉判断。
- 插件管理沿用单机的那套接口，不另写一套：`isLocalWorkspaceRequest` 在多租户下的含义改为“管理员 + 同主机页面来源”（经 `assertAppRequest`，多租户不要求应用请求头），所以原先“只有本机可以做”的安装、启停、配置、卸载自动变成“只有管理员可以做”。宿主的访问规则（`utils/multiTenant/access.ts`）里 `/api/nodes`、`/api/tools`、`/api/ext`、`/api/skills` 以及团队、插件导出只对管理员放行（`admin`）；成员仍只有 `shared` 里列出的只读接口。
- 前端：后台侧栏的“插件管理”“文件存储”就是单机的插件市场面板与文件存储面板；成员的首页和设置里都没有这两项。
- 插件文件目前仍放在数据目录的 `nodes/`、`tools/`、`ext/`、`skills/`、`agents/`，与单机模式是同一份，没有搬到 `multiTenant/platform/`：同一个数据目录在单机与多租户之间切换时，两边看到的是同一批插件。阶段三把它们迁入多租户数据区之前，不得宣称插件配置已与单机隔离。
- 插件是在主机上运行的代码，只有管理员能安装；不向成员开放安装、上传或插件开发入口。

## 供应商维护与原有抽象复用

- 供应商 source／config 保存到 SQL `modelRouting` 配置的 `providerCipher`，AES-GCM purpose 为 `providers`，与 `cloud`、`execution` 用途隔离；供应商、路由、价格和平台云配置共用全局 `revision` CAS，跨页面旧版本返回 `409`，不另设互相覆盖的页面版本。
- 供应商、路由和价格页面保存遇到 `409` 时，保留本地未保存输入并展示可见错误，不自动重新加载覆盖草稿，也不无条件重提旧快照；重新读取需沿现有明确交互进行。
- （待移除的旧行为，在阶段三处理，期间不得扩大使用范围）SQL 尚无供应商配置时只读兼容原主机的文本和媒体供应商；首次保存须明确导入完整集合并保留已有供应商身份，不能只保存新加一项而漏掉旧记录。导入不改写原 `settings` 或供应商文件，不隐式删除记录，也不因读取触发自动迁移。
- 沿用原 `.ts` 供应商抽象和 `apps/server/src/utils/media/provider.ts` 的 AST 解析、VM 加载与已有 SDK。文本源码只作为静态 preset 解析协议、连接配置、规则和模型，实际文本执行继续由既有 SDK 完成；媒体复用 `validateMediaProviderSource`、`replaceMediaProviderModels` 与加载原语，不另造 parser、VM 或平行执行门面。
- 宿主 `providerAdapters.ts` 负责 legacy 读取、规范化、描述和源码检查；gateway 统一供应商的读取／保存及来源分派，不在 HTTP 或 UI 重复解析、迁移和执行供应商。数据源映射里没有供应商一项，供应商来源只在供应商管理里维护。
- 整体保存供应商必须保留已有供应商身份。路由检查仅拒绝本次把原本有效的启用路由绑定改为失效，原先已失效的旧绑定不能阻止编辑其他供应商。只有管理员明确确认删除，才能通过 `models/providers/manage` 按类别和 ID 从后台已保存的配置中移除指定供应商，并一并清除其禁用状态。仍被启用路由引用时返回 `409`，提示先停用或改绑相应路由。保留路由、历史任务和账目。
- 启用和禁用也走 `models/providers/manage`，与删除一样校验管理员身份和全局 `revision`。模型模块数据版本 2 在原有 `modelRouting` 配置中用 `disabledProviders` 记录禁用的类别与 ID，兼容没有该字段的旧库，默认全部启用。Toonflow 官方卡片不能删除，文本和媒体分别启停。禁用保留连接配置和路由，新调用、模型目录和供应商助手跳过禁用的供应商，已封存任务仍按原快照执行。仅供应商管理页通过 `models/available?purpose=providerManagement` 查看含禁用项的模型列表。
- 解析和保存供应商时，把宿主校验给出的具体原因（`4xx`）原样返回页面；意外错误才换成“供应商配置无效，请检查后重试”；读取已保存配置失败仍用通用提示。这两种情况都把原因记到服务端日志。
- 媒体供应商代码不能导入模块（静态 `import`、带来源的再导出、动态 `import()`、直接写出的 `require(...)` 与 `require.resolve(...)`、TS 的 `import x = require()`；`import type` 除外；把 `require` 赋给别的变量再调用认不出，仍要到运行时才失败）：单机安装、保存、校验，以及多租户解析和保存（只查新增或改了代码的供应商）时拦下并说明原因；读取已保存的旧代码（列表、读配置、解析路由、恢复任务）不拦，仍可打开修改。
- 供应商表单与模型编辑复用 `@toonflow/provider-web`，网络、全局状态和 SQL 保存由宿主注入／接入，保证认证前后台不因导入表单而加载原有全局设置或业务副作用。源码专属业务文案和供应商实现保持原值，宿主管理操作和校验文案继续多语言。
- 后台“添加供应商”弹窗（`packages/multiTenant/models/admin/providerEditor.vue`）与单机版同一版式：内置供应商｜自定义供应商两个页签，内置页左侧厂商列表（`@toonflow/model-icons` 图标）、右侧说明与连接配置，选中厂商即取代码并解析；自定义页文本为手动填写，媒体可粘贴代码、导入文件或通过公开链接下载后解析。样式 `providerDialog.scss` 在 `@toonflow/provider-web` 里，单机与后台共用一份；说明用宿主通过 `readmeRendererKey` 注入的 Markdown 组件显示，没有注入时按纯文本显示。
- 文本供应商可按当前连接获取并勾选模型。媒体供应商支持编辑模型、编辑代码和单模型试跑，有 `modelsUrl` 时可获取模型。后台 `models/providers/fetchModels` 只用当前站点已保存的地址与凭据读取媒体模型，返回解析结果后仍通过供应商保存接口写入。内置供应商有新版时，管理员确认后可升级并保留连接密钥。
- 媒体供应商的“AI 生成供应商”和“AI 修改供应商”仅限管理员。宿主通过 `providerAssistantKey` 注入与单机共用的助手。通过校验的源码可预览、手动试跑、下载和回填，正式保存仍需管理员确认，沿用原有修订号检查和审计。助手不读取连接表单和已保存的媒体密钥，试跑单独填写连接信息。
- 后台通过 `models/available?purpose=providerAssistant` 读取已保存的文本供应商和已同步的官方文本模型。服务端逐轮核对管理员身份和模型，凭据留在服务端。临时路由仅绑定当前管理员，由站点承担上游费用，不依赖成员定价，不扣成员钱包，不修改已发布路由或熔断记录。
- `singleAgent` 会话按管理员隔离，无项目目录，只提供读取与提交源码、提问和文档查阅。支持交互浏览器的宿主可启用浏览器插件，其余环境仅能读取本轮提供的公开静态文档链接或粘贴内容。临时对话与截图留在进程内，关闭或空闲 30 分钟后释放。多实例部署需保持后台请求落在同一实例，切换实例后重开助手。

## 数据源与 ORM

- 数据库和文件存储一样按驱动接入（2026-12-11 用户：“数据库配置呢？不应该和文件存储一样的吗？，因为mysql也可能有很多个，也会有远端的情况”；追问后定为“全部都要，也能添加自定义的，并且不要适配奇怪的入口”“直连就行”）。驱动（基座 `connection.ts` 的 `DatabaseDriver`）声明配置项、校验配置，再把配置换成连接参数 `DatabaseConnection`：SQLite 的库文件名，或 MySQL 的地址、端口、库名、账号、密码与 TLS（`ca`、`verifyHostname`）。驱动本身不连接数据库，外部驱动也就不用引用第三方包；表结构与迁移只按 SQLite 与 MySQL 两种写。SQLite 是默认数据源，MySQL 8.0 是必须支持的集中式数据源。
- 一家服务一个驱动，按它自己的官方文档写连接地址格式和证书，用它自己的说法声明配置项。内置驱动在宿主 `apps/server/src/utils/database/drivers/`：`sqlite`、`mysql`（自建，默认核对证书链与地址，可关地址核对）、`aliyunRds`（地址须是 `*.rds.aliyuncs.com`，SSL 贴 ApsaraDB-CA-Chain.pem）、`tencentCloudMysql`（内网 IP 或外网域名，SSL 贴下载的 .pem）、`awsRds`（终端节点须是 `*.rds…amazonaws.com(.cn)`，证书用 `aws-ssl-profiles` 里的 Amazon RDS 根证书，核对证书链与终端节点）、`huaweiCloudRds`（内网地址、内网域名或 EIP，SSL 贴 ca.pem）。阿里云、腾讯云、华为云照文档的示例只核对证书链（`verifyHostname: false`）。只接实例的标准连接地址，不接代理、读写分离等其他入口，不做 SSH 隧道。外部驱动是数据目录 `databaseDrivers/<名称>.database.ts`，在后台“数据库”页安装、卸载；多租户下没有 AI 生成助手，只能复制提示词（`apps/web/src/pages/multiTenant/database/driverPrompt.ts`，类型改了要同步）。
- 配置写在启动配置的 `database: { driver, config }`；也可以用环境变量 `TOONFLOW_DATABASE`（驱动名称）加 `TOONFLOW_DATABASE_<配置项>`（例如 `TOONFLOW_DATABASE_HOST`）指定，这时界面只读、写错了拒绝启动；都没有时是 `multiTenant.sqlite`。启动时宿主 `prepareDatabase`（`utils/database/index.ts`）解析配置并登记给基座（`useDatabase`），不连接；保存的配置有问题（驱动不见了、配置不再合法）时单机照常启动，多租户启动时带着说明停下，不悄悄换库。驱动的共用部分（密钥项、环境变量、外部驱动文件的加载、安装与卸载、静态检查）和文件存储共用 `apps/server/src/utils/drivers`，驱动卡片与安装窗口也共用（`components/settings/panels/storage/driverCards.vue`、`installDriverDialog.vue`）。密码写在 startup.json（0600），界面不回显，日志不输出。
- SQLite 默认使用 `data/multiTenant/multiTenant.sqlite`，数据库及驱动生成的配套文件由 ORM／数据库驱动管理，不能当普通 JSON 快照读写或覆盖。
- MySQL 的连接地址、端口、数据库名、账号、凭据及必要 TLS 配置由数据库驱动的配置管理；不要把连接信息混入用户偏好或租户可读取的设置。凭据不得回传普通客户端或输出到日志。
- 数据源配置使用现有 Zod 校验；配置文件读写复用 `@toonflow/file`，完整覆盖使用 `writeAtomic`，遵守现有文件权限约定。数据库驱动的内部持久化不重写到文件原语中。
- 数据源和连接生命周期由 `packages/multiTenant/db` 统一管理，宿主通过公开导出接入并由 `utils.ts` 暴露必要能力；禁止每个请求重复初始化连接，也禁止按请求切换全局 `conf`、数据源配置或 `TOONFLOW_DATA_DIR`。
- 业务接口不直接依赖 `bun:sqlite`、`mysql2` 或散落的方言 SQL，各模块也不直接依赖 Kysely，都经 `db` 包。`db` 包的结构：`connection.ts`（数据源配置与连接）、`index.ts`（`openModule` 与迁移执行器）、`columns.ts`（迁移用的列类型）、`queries.ts`（查询用的小工具）、`secret.ts`（加密密钥）、`bunSqlite.ts`（Bun 自带 sqlite 的 Kysely 驱动：单连接排队、事务用 `begin immediate`）。表类型、查询和迁移在各模块自己的 `tables.ts`。方言差异只有三处：列类型（`columnTypes`：MySQL 用 varchar／json／mediumtext／InnoDB，账号名与项目名用 utf8mb4_bin）、事务里的行锁（`locked`：MySQL `for update`）、插入或更新（按 `mysql` 分别写 SQLite 的 `on conflict` 与 MySQL 的 `on duplicate key update`）。JSON 列写入 JSON 文本、读出时统一解析；布尔列存 0／1；唯一冲突按两种数据库的错误码识别。
- 迁移各模块各记各的：模块第一次打开数据库时（多租户进程启动时由宿主逐个调用各模块的 `prepare`），用 Kysely 的迁移器把它自己的表升级到最新，执行记录在 `multiTenant<模块名>Migration`（例如 `multiTenantBillingMigration`），`multiTenant<模块名>MigrationLock` 让多个实例排队。迁移按名字顺序执行一次，已发布的迁移不再修改；改表结构、清洗数据都在所属模块的 `tables.ts` 里新增一个迁移。每个模块的第一个迁移 `0001Baseline` 直接建出它当前的全部表。2026-12-10 按模块拆分时没有兼容旧库：此前用统一的 `multiTenantMigration` 记录建出来的库（表已经存在）会在启动时报“多租户数据库升级失败”，需要在启动配置的 `database` 里换一个新的数据库；旧库不会被改动，也不自动迁移。模块的第一个迁移撞上已有的表时（库里有这个模块的表、却没有一条它的升级记录），报错里直接说明“不是当前版本建出来的库”和怎么换库（`packages/multiTenantScaffold/database.ts` 的 `migrate`）。
- 多租户数据库从 2026-12-11 起定为第一版标准（用户装新版桌面端后旧测试库报“升级失败”，原话：“你需要做好免得未来更新出问题，现在还是第一次定标准开发的时候、不需要做清洗，直接帮我破坏修改”）。现在各模块已有的迁移就是标准的起点，在这之前建出来的测试库不写升级或清洗代码，换新库。之后发布的版本必须能直接打开已有的库，不适用根规范的“默认破坏性修改”：改表结构、改存法、清洗旧数据都在所属模块新增迁移，在原库上升级，已有的迁移不改、不删、不改名；启动配置里决定用哪个库的 `database` 不再改格式或位置，确实要改时同一版本把已有的值带过来，不能让更新后的版本悄悄换到另一个库（这次就是数据库配置从 `dataSource.json` 挪进 `startup.json` 后，更新后的桌面端落回了默认的旧库）。
- 数据源切换必须通过显式配置与迁移流程完成，包含备份、数据转换和核验；修改连接配置不等于完成数据迁移。连接或迁移失败时禁止静默回退到新的 SQLite、空数据库或独立模式。
- 切换数据库（2026-12-11 用户：“sql切换呢？这个好像没有”，选了“后台加「数据库」页”“复制过去再切换”“两个方向都要”）：后台“平台设置 → 数据库”（宿主页 `apps/web/src/pages/multiTenant/database/`，和文件存储一样是驱动卡片），换到任何驱动都走同一条路。两种换法：“迁移到这里”把数据复制到空库后切换；“保存”只换连接（换了地址、密码、证书，或接上别的实例正在用的库），目标库里要已经有数据，空库 `409`。复制与核对在基座 `transfer.ts`：目标必须是空库（SQLite 的库文件还不存在也算空的），先用当前源连接已成功登记的各模块迁移在目标库建表，再按主键顺序每批 500 行逐表复制，每批按主键回读核对内容，复制完逐表核对行数，对不上就失败、不切换；当前库里有、目标库没有对应模块的表不复制，结果里列出来。成功后把新的驱动配置写进启动配置的 `database`；原来的库原样留着当备份，不删除任何数据。重新启动服务后生效。页面上的“当前数据库”和“目标是不是当前库”的判断都看本进程打开连接时用的连接参数（`Connection.target`），不看启动配置：切换后、重启前显示的仍是正在用的旧库。
- 迁移期间与切换后的保护在宿主 `utils/database/settings.ts`：进度保留在发起进程中，保存连接和启动迁移互斥，开始前核对本实例在途写请求；从开始迁移到重启前，所有非 GET 请求一律 `503`（复制期间写进旧库的会漏掉，切换后写进旧库的重启后看不到）；有正在进行的媒体任务或对话时拒绝开始（`409`）。目标就是当前库 `400`、不是空库 `409`、连不上 `400`（常见原因说成人话，不带地址、账号和原始错误）。接口 `GET /api/multiTenant/database/get`、`POST …/test`、`PUT …/save`、`POST …/migrate`、`POST …/drivers/install`、`DELETE …/drivers/uninstall`，请求体是 `{ settings: { driver, config } }`（安装是 `{ source, force? }`），仅管理员，测试连接不记操作日志。`ACT:` offset 翻页，大表越翻越慢，数据量很大时改成按主键游标翻页。
- MySQL 多实例在 `utils/multiTenant/deployment.ts` 通过 `multiTenantDeployment` 协调，数据库和文件存储共用一把迁移锁。所有实例须先升级到支持协调的版本，同用站点密钥与可互通的连接配置，旧版进程须停用。开始前等待所有在线进程确认停止接收写入并排空原有工作，未确认则中止。复制不持有数据库长事务。发布时复核操作标识、版本和租约，旧库以站点密钥加密保存切换去向。目标库通过新迁移创建独立协调行，不复制旧库的协调状态。在线节点自动更新各自的启动配置，离线进程恢复时须先连接旧库追随变更，随后才加载插件。未完成同步前不能关停旧数据源。由环境变量锁定的连接不能在后台覆盖。
- 集群使用共享数据库和共享文件存储。`TOONFLOW_WORKER_BASE_PORT` 默认 24201，第二个进程用下一个端口，机内代理应同步配置。两层 HAProxy 以 `GET /api/multiTenant/ready` 判断可用性，检查共享协调状态、数据库连接和存储读取。所有实例等待切换时，仅为后台两个迁移进度 GET 保留原进程的访问通道，应用照常校验后台入口和管理员会话。
- 迁移到 MySQL 前必须已经配置 `TOONFLOW_MULTI_TENANT_SECRET`（用 MySQL 时加密密钥只取这个变量），没配置时 `409` 并提示把数据目录 `multiTenant/modelSecret.key` 的内容配进去、重启后再迁；配置了的话当前进程用的就是它，迁过去前后是同一把密钥。从 MySQL 迁回 SQLite 后要继续保留这个变量。复制时源库的 JSON 列按列类型（introspection 的 `json`）一律转回 JSON 文本再写，MySQL 读出来的对象、字符串、数字都不会写坏。
- SQLite 仅用于单实例部署，不将其数据库文件放在共享网络目录供多个服务实例并发访问。多实例部署使用集中式 MySQL；各实例必须连接同一业务数据源并使用兼容的结构版本。

## 数据与设置归属

- 用户、成员关系、权限、项目登记、个人偏好、平台公共配置，以及需要跨实例协调的任务归属和可恢复状态由数据库持久化。
- `data/settings.json` 只承担单机模式的职责；多租户业务数据不写入其中，也不通过 `settings.stores` 或整份单机设置快照保存。
- 每次读取或保存只能访问已授权范围内的记录，不能让成员提交整棵用户或平台设置覆盖其他主体的数据。当前项目和最近打开列表属于界面状态，不是权限依据。
- 画布、素材和对话的现有文件格式按实际开发阶段兼容，不因引入 ORM 就全量改写。大文件使用文件存储或对象存储，不默认写入数据库 BLOB。
- 单机模式的全局素材、偏好及个人记忆不自动进入多租户；公共共享必须由管理员明确操作，不把单机数据默认开放给所有账号。

## 身份与项目授权

- 请求身份由服务端认证生成，包含用户、所选租户及其权限。客户端传来的 `tenantId`、`userId`、目录或对象 ID 仅用于选择目标，必须验证当前身份有权访问。
- 查询、写入、关联查询、批量操作、下载、预览、事件流、任务控制和后台恢复均须校验租户归属；不可只保护普通 JSON 接口，也不可将 UUID 难以猜测当成授权。
- ORM 入口统一执行租户边界，数据库唯一约束、关联约束和索引必须考虑租户范围，避免不同租户的同名记录冲突或跨租户关联。
- 多租户项目使用稳定的 `projectId`，登记所属租户及实际存储位置；对外使用 `projectId` 与项目相对路径。绝对磁盘目录不能作为身份或授权凭据。
- 在现有工作区授权与文件入口中完成多租户适配，前端继续复用 `useWorkspaceFiles`，保留独立模式的目录调用兼容，不让组件重复拼接文件接口。
- 多租户项目文件统一放在聚合项目目录，按 `projectId` 平铺，不登记用户自选的本机路径。继续保留目录边界、符号链接、文件冲突和工作区根保护。
- 平台管理员统一管理插件、供应商脚本和外部 MCP，并限制租户可调用的执行能力。允许租户运行不可信服务端代码前，必须具备相应的系统账户、容器等执行隔离，不能把 ORM 或普通子进程当成沙箱。
- 设备的连接、配对与传输授权须关联到用户及租户；多租户模式通过站点的相应入口访问，设备互联只属于单机模式。旧设备令牌不得自动成为创作会话、云端账号或平台管理员凭据；未来云端设备接管仍需账号认领与重新授权。

## 并发、事务与多实例

- 设置和可并发编辑的项目快照使用 `revision` 或等价版本标识。保存携带预期版本，数据库通过条件更新原子完成版本比较、内容更新和版本递增；冲突返回 HTTP `409` 并保留客户端修改。
- 可以继续完整覆盖当前范围的设置，但不能用旧完整快照无条件重试。前端队列、服务端进程内队列和原子文件写入都不能替代跨客户端版本校验。
- 事务只包含必要的短数据库操作，统一加锁顺序，不持事务等待 AI、网络、用户输入或长时间文件处理。死锁重试必须有界且仅重试可安全重复的数据库操作，不重复发起供应商扣费或生成任务。 SQLite 在事务外的只读查询和取得写锁时遇到短暂文件竞争，可限次异步等待。
- 本地文件继续复用现有路径锁和原子写入；锁仅在实际文件操作期间持有，异常通过 `finally` 释放。底层文件许可不可重入，不在相同路径的 `withFileAccess` 回调中再次调用受管文件 I/O。
- 进程内 Map、Set、文件锁、页面保存队列和粘性会话不作为集群一致性的保证。任务调度、执行租约、幂等标识和取消控制需要使用共享且可恢复的状态。
- 多实例运行时，持久文件只存在于所有实例共用的同一个文件存储里，实例本地不保留副本；需要本地路径的环节只能在一次操作期间使用临时文件并写回存储。文件存储的挂载与后端在 `@toonflow/file` 里（`mountStorage`、`@toonflow/file/s3`、`@toonflow/file/webdav`），业务代码用同一套读写接口，不自己区分本机与云端，见“文件存储”一节。
- 数据库事务不能同时原子提交 OSS／磁盘文件；涉及两者时明确提交顺序、版本关联和可恢复状态，失败不得以自动清理为由删除线上对象或记录。
- 会话、任务、MCP 控制、页面连接和事件必须带归属；跨实例传递事件时验证归属及实际连接持有者。权限或设备授权撤销后，已有连接与任务控制也需失效或重新校验。

## 旧数据与迁移

- 单机模式的旧项目、设置和素材不自动带入多租户。管理员在「项目管理 → 导入项目」统一添加项目文件夹或 ZIP，可以混合拖入或分次添加。每个文件夹或 ZIP 对应一行，左侧可修改项目名，右侧指定已启用的成员。可逐行选人，也可一次为全部或勾选的项目设置归属。勾选仅限定批量设置归属的范围，确认导入仍按整张列表逐项提交，成功的项目移出待导入列表，失败的保留在原行。ZIP 根目录就是项目根目录，保留包内的相对路径。选择文件夹时浏览器只去掉所选文件夹名再打包。服务端不读取单机设置或客户端指定的绝对路径。导入创建新项目，同名自动编号，不改动源数据。成员从「项目 → 打开已有项目」进入。
- `POST /api/multiTenant/projects/import` 仅限管理员，查询参数为 `ownerUserId`、`name`，请求体为 ZIP。压缩包和解压内容分别不超过 1 GB，最多 20000 个条目。复用克隆的归档校验，须有有效的 Toonflow 画布。跳过 `.agent`、`.toonflowPresence`、目录标记和原子临时文件。`assets/chat` 和 `assets/chatImages` 只保留有效画布节点中直接引用的文件。选择文件夹时在打包前过滤，服务端独立核对。画布识别限素材目录外、不超过 20 MB 的 JSON。按实际写入字节核对目标成员空间，全部写完后在登记事务内复核成员和写入许可。失败不登记，不自动删除已写入的文件。
- 导入请求不设客户端总时限，管理员可取消打包或中断请求。服务端用 `trackRouteWrite` 跟踪从接收 ZIP 到释放写入许可的全过程，取消后迁移等本次处理结束即可继续。等待账号目录租约时允许取消，建项目目录前再次检查取消信号。连接断开时停止后续写入，已经提交的登记仍然有效。上传后中断请先刷新列表核对结果，再决定是否重试。
- 按旧方案产生的多租户数据（旧超管表、按账号分目录的工作区、2026-12-10 按模块拆分之前的数据库）保留原位，不读取、不移动、不删除；需要时通过显式导入处理。
- 存储迁移或数据源切换前，先禁止新的相关操作，等待已有保存和任务结束，再提交变更。不要持有文件锁等待这些任务。
- 迁移必须可记录进度、避免重复导入，并在核验完成后切换数据源。多实例不得同时竞争执行结构迁移；迁移使用独立发布步骤或受协调的单执行入口，不隐式绑定构建、安装依赖或普通业务请求。
- 多实例跨版本升级安排维护窗口，全停旧进程再启动新版。共享 MySQL 上核对应用版本、服务构建和预装模块清单。升级进程在首次同步插件和装载业务模块之前取得初始化权，完成后才允许其余同版进程加入。接管中断的初始化时核对原进程租约并撤销其启动登记。未实现这套协议的旧程序必须从进程管理器中停用。企业模块安装文件、驱动和部署配置仍需各节点自行配齐。
- UMD 热换时按数据库连接、模块名与有序迁移名称复用升级结果。新版本只能追加迁移。回退失败不可丢弃原清单，未完成的迁移必须重新核对后才能搬库。MySQL 的 DDL 可能早于升级记录提交，新增迁移按步骤设计可重入性，重名索引需对照实际定义，不得仅凭重名当作成功。
- 未经用户针对具体操作明确确认，禁止线上 `DELETE`、`TRUNCATE`、`DROP`、软删除、级联删除及 OSS 对象／版本删除；ORM 的同步、重置、迁移、回滚和清理能力同样受根规范限制。

## 验证与开发阶段

- 创作 Web 设置中的“多租户能力”入口已按用户 2026-12-03 的要求开放（原“正在开发”屏障与屏障后的旧配置面板已移除），现在通过分步向导开启多租户。
- 只实现用户当前明确要求的阶段；编写本规范不代表同时实现登录、租户管理、数据库初始化、迁移或云端基础设施。
- 按改动执行已有类型检查、构建及必要手动验证；数据库和配置验证使用隔离的临时数据目录与数据源，不连接或覆盖真实用户配置，不新增测试／自检文件及入口。
- SQLite 与 MySQL 的支持情况分别如实报告；仅验证其中一种时，不宣称另一种已经可用。静态检查或构建通过不能代替租户隔离、并发和迁移行为的实际验证。
