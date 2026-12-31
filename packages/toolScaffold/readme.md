# 工具插件

`packages/toolScaffold` 提供构建入口、共享类型与浏览器加载器，`packages/tools/<name>` 保存各工具包。服务端逻辑与可选的 Vue 组件统一打包为一个 `.tool.js`，安装和升级均处理这个文件。工具按需下载的私有资源放在该文件同级的 `pluginResources/<name>/`，卸载工具时一并清理；不要在这里保存工作区源码或用户作品。

每个工具包包含：

- `build.ts`：调用 `createToolConfig(metadata, import.meta.url)`，声明名称、说明、工具包提示词 `prompt` 与 form-create 的纯 JSON 配置规则。
- 可选的 `readme.md`：构建时自动读取并嵌入首行元数据的 `readme`，无需在 `build.ts` 配置；缺失时为空字符串，最多 200000 个字符。
- `src/index.ts`：默认导出 `ToolPlugin`，实现 `validateConfig` 与 `createTools`。
- 可选的 Vue 组件：通过 `components: { askUser: "src/questionCard.vue" }` 声明工具名到组件入口的映射；一个工具包可提供多个组件。
- `package.json` 与 `tsconfig.json`：声明自身依赖及构建、类型检查命令。构建器自动读取工具子包的 `package.json.version` 并嵌入元数据，版本必须是非空字符串（最多 100 个字符），不在 `build.ts` 重复配置；发布更新时修改此版本。

宿主可调用 `createToolConfig(metadata, configUrl, { outDir, syncToData: false })`，在指定目录构建单个 `.tool.js`，成功后再交给现有安装流程。`outDir` 为绝对路径或相对工具项目的路径；不传选项时保持原构建目录与开发同步行为。可选 `buildPlugins` 和 `clientPlugins` 分别追加 Bun 构建插件、注入 Vite 客户端构建插件；`tsconfig` 为宿主指定的 Bun 构建配置路径。这些参数由宿主构建入口管理，不从插件清单执行自定义配置。

在工具包目录执行 `bun run build`，只输出 `build/tools/<name>.tool.js`。开发时在根目录执行 `bun run dev:plugins`，或以 `NODE_ENV=dev` 构建工具，才复制同步到 `data/tools/`。Pi 工具构造函数由宿主的 `context.sdk` 注入；`zod` 由 Server 共享，其余运行依赖随插件打包。单包构建保留其他工具的已有产物。

`import { z } from "zod"` 无需修改：构建时将 `zod` 转为外部模块 `toonflow:tool-zod`，Server 在加载工具前通过 Bun 虚拟模块提供完整的 Zod 4 导出。仅共享精确的 `zod` 导入，子路径仍随工具打包。发布这些新产物时须同步更新 Server；旧版自带 Zod 的工具仍可加载。

工具可在自身目录的 `i18n/` 维护多语言字典，构建时同时并入服务端代码与客户端组件。组件写法与宿主 Web 相同；服务端 `import { t } from "@toonflow/i18n"` 按当前请求语言翻译，构建时转为宿主提供的 `toonflow:tool-i18n`。详见 [插件多语言](../i18n/readme.md#插件多语言)。

在仓库根目录运行 `bun run build:tools` 会清空 `build/tools` 后构建默认工具，不改动 `data/tools`；`dev:desktop` 会先执行 `dev:plugins` 同步开发产物。插件开发工具位于 `packages/tools/pluginDeveloper`，随默认工具构建和内置。在“设置 → 插件市场”中安装 `.tool.js`、启停、卸载或编辑配置；配置写入 `data/settings.json` 的 `toolConfigs`，下一次发送消息时生效。桌面构建会携带默认工具，首次启动初始化后，用户卸载的工具不会因普通重启而自动恢复。

文件首行 `/*! toonflowTool:<JSON> */` 包含 `ToolMetadata`，其中 `version` 为工具版本，随单个 `.tool.js` 文件安装和分享。服务端可以读取这段数据而不执行插件；旧工具没有版本时仍可加载，列表返回空字符串表示未知版本，不推断或补造版本号。

`configRules` 直接使用 `@form-create/element-ui` 的 `Rule[]`，与节点配置使用相同格式；`type`、`field`、`title`、`value`、`props`、`options`、`validate` 等遵循库的原生规则。`field` 对应配置属性，`value` 为默认值。规则以 JSON 写入元数据，最多 100 项，不能包含函数或其它非 JSON 值。前端共用配置弹窗，通过 `<form-create>` 渲染，并使用 `copyRules` 隔离表单修改。插件必须在 `validateConfig` 中校验配置，不能仅依赖前端表单限制。

配置 `components` 时，构建器使用 Vite 编译 Vue 组件，第二行 `/*! toonflowToolClient:<JSON> */` 保存独立 UMD 代码及 CSS，元数据只保存组件对应的工具名称。组件必须显式导入所用 UI 组件与样式，不依赖 web 自动导入；Vue、Element Plus、Axios 和 form-create 复用 `toonflowToolHost` 的宿主实例。其余客户端依赖随组件打包，不生成安装包外的资源文件。

`/api/tools/renderers` 仅列出已启用的组件映射及内容版本地址，`/api/tools/client` 只下发对应浏览器代码与样式，不执行或暴露服务端入口、配置和密钥。web 使用 `@toonflow/tools-scaffold/client` 的 `loadToolComponent(tool.name, createDB)`，统一向组件传入 `{ tool: ToolCall, directory?: string }`；无组件时展示普通工具消息，加载失败时提示用户停止后重试。历史消息可能只有 `args/result`，组件不能假定一定存在实时交互信息。`askUser` 的回答、跳过和历史展示均由包内 `src/questionCard.vue` 维护，web 不导入该组件。

`createTools(context)` 返回 Pi 的工具定义数组，一个插件可提供多个工具。宿主传入当前工作区 `cwd`、仅属于该工具且已校验的配置 `config`、统一文件能力 `files`，以及 Pi SDK 工具构造函数。不传入应用全局设置或其他工具的配置；工具需要的密钥通过自身配置项填写。工作区文件插件通过宿主方法限制路径；只读模式只注册 `read` 与 `ls`。

工具包用 `context.db` 保存自己的 JSON 数据。工具卡片在 Vue 的 `setup` 中调用 `@toonflow/tools-scaffold/client` 导出的 `useToolDB()`，可以访问同一工具包的数据。宿主按安装身份绑定，接口不接收插件 ID 或路径。单机下，同一工具包的多个工具共用 `data/pluginDB/tool/{工具包名}.json`，节点配套工具与所属节点共用 `data/pluginDB/node/{节点名}.json`。多租户下按当前成员隔离。团队私有工具缺少独立安装身份，调用读写方法会报错。

`await context.db.read()` 在没有存档时返回 `{}`，不会创建文件。首次成功调用 `await context.db.write(value)` 才创建文件。写入会整体替换 JSON 对象，字段与结构由插件管理。要修改部分字段时先读取，再合并写入。若读取后其他实例已更新存档，写入会报冲突，需要重新读取并合并。

`context.files` 提供 `readFile`、`access`、`stat`、`readdir`、`detectImageMimeType`、`writeFile`、`mkdir`、`rename`、`remove` 和 `copyFile`，全部接入宿主的统一文件层。读取方法第二个参数 `readOnly=true` 时额外允许读取全局技能目录；写入始终限制在当前工作区。`writeFile(path, content, exclusive?)` 原子保存，`exclusive=true` 禁止覆盖；`mkdir(path, recursive?)` 和 `remove(path, recursive?)` 默认不递归；`rename` 禁止覆盖已有目标；`copyFile(path, target, exclusive?)` 默认允许覆盖。旧 `resolvePath`、`writeFile` 入口继续保留，新工具使用 `files`，避免直接导入文件 API 或把文件层实现打入插件。已有直接调用系统 API 的旧工具需要更新其源码后重新构建。

`context.skills` 提供统一的技能扫描、读取、新建和修改，复用宿主的 SDK 扫描与文件落盘。`skillOperator` 据此操作工作区 `skill/` 和全局 `data/skills/`，无需把 Pi SDK 打入工具。读取、新建、修改默认开启，可在工具配置中分别关闭；目录查询始终保留，普通工作区文件的写入范围不因此扩大。

`await context.asr.transcribe(path, { lang?, signal? })` 使用 `@toonflow/asr` 将工作区音频识别为文本，`path` 支持工作区内的相对路径或绝对路径，默认语言为 `zh-CN`。音频不能为空且不能超过 100 MB。工具在服务端执行，识别通过本轮绑定画布转交发起对话的浏览器；未连接画布时明确报错。此宿主能力不额外注册 Agent 工具。浏览器须支持音轨识别，API 存在不保证识别服务可用；当前复用画布通道的串行队列，转写不受普通画布操作的 120 秒总时限限制，沿用 ASR 的 30 秒无响应/播放停滞与 15 秒收尾超时。停止整轮对话或切换工作区会取消浏览器识别；单独取消工具的 `signal` 会立即结束服务端等待，浏览器仍可能运行至自然结束或自身超时。浏览器原生识别可能使用其供应商的在线服务，不能视为离线识别。

工具的浏览器组件可从 `@toonflow/tools-scaffold/client` 导入 `createBrowserAsr`、`isBrowserAsrSupported`、`isBrowserAudioAsrSupported`、`transcribeBrowserAudio` 及相关类型，直接复用 `@toonflow/asr`。这些浏览器函数不从服务端 `runtime` 入口导出。

`await context.ffmpeg(signal?)` 获取绑定 `context.cwd` 的原生 `@renmu/fluent-ffmpeg` 工厂，全局工具和团队私有工具均可使用；工具无需打包执行库。工厂构造参数、链式方法、事件、流、`.run()`、`.save()`、`.pipe()`、`.clone()` 和 `ffprobe` 回调均沿用原生 API，不再记录 JSON 计划。

```ts
const ffmpeg = await context.ffmpeg(signal);
await new Promise<void>((resolve, reject) => {
  ffmpeg("assets/first.mp4")
    .input("assets/second.mp4")
    .complexFilter("[0:v][1:v]hstack=inputs=2[video]")
    .outputOptions("-map [video]")
    .videoCodec("libx264")
    .on("error", reject)
    .on("end", () => resolve())
    .save("assets/sideBySide.mp4");
});

ffmpeg.ffprobe("assets/first.mp4", (error, data) => {
  // 按原生回调处理错误和媒体信息。
});
```

显式文件路径可以是工作区相对路径或工作区内的绝对路径；原型检查覆盖输入、输出及其别名、截图目录、预设文件和克隆实例，并检查符号链接及待创建路径的已有父目录。原生输入输出流保持原样。FFmpeg 参数、滤镜、媒体清单中的间接文件访问不另做解析，**这些能力只供可信代码使用，不是文件系统沙箱**；也不隔离其他进程在检查后替换目录的竞态。

输出覆盖、超时、事件和错误处理沿用原生库，调用方负责使用新文件名保护素材。`signal` 仅取消工厂准备阶段；运行中的命令由调用方监听取消并调用 `command.kill("SIGKILL")`，同时处理启动前已取消的情况和监听器清理。入口按需检查 FFmpeg/FFprobe，缺失时仍通知前端下载并抛出 `FfmpegRequiredError`；不自动安装或重试。

工具不再使用 `convert`、配置回调或 JSON plan。`FfmpegFactory`、`FfmpegCommand`、`FfprobeData` 从 `@toonflow/ffmpeg/types` 和 `@toonflow/tools-scaffold/runtime` 导出，直接复用原生类型。浏览器节点通过 `await useNode().ffmpeg(signal?)` 使用对应的文件型链式 API，由 HTTP 事件流交给同一宿主执行，具体边界见 `packages/nodeScaffold/readme.md`。

工具包的静态提示词在 `build.ts` 的 `createToolConfig({ ..., prompt: "工具操作规则", configRules: [...] }, import.meta.url)` 中声明。`prompt` 为可选字符串，最多 20000 个字符，支持多行文本；随元数据打包，旧插件未声明时按空字符串处理。

`src/index.ts` 返回的工具定义保留 `promptSnippet` 简短用途说明；`promptGuidelines` 用于根据 `context.config` 和运行上下文生成的动态规则，例如只读模式、当前画布 ID。扩展 SDK 工具时追加原有 `promptGuidelines`，不要覆盖其规则。

宿主把包级 `prompt` 与运行时 `promptGuidelines` 合并，Agent 仅汇总本轮实际加载工具的摘要与规则，并对相同文本去重；一个工具包提供多个工具时，包级提示词只出现一次。工具被禁用或因缺少上下文返回空数组时，其规则不会进入系统提示词。新增工具不需要修改 `apps/server/src/agent/runtime/prompt.ts`。

现有插件：

- `skillOperator`：通过 `action: list/read/create/update` 聚合技能目录与读写，支持按 `name`、`scope`、技能相对 `path` 操作正文及资料。默认同名工作区技能优先；新建默认工作区，`SKILL.md` 校验名称和描述，新建不覆盖、修改只针对已有文件。启用后由此工具按需查询目录，保留 `/skill:名称` 调用。
- `askUser`：提问器，通过 `context.question.ask` 一次发送一个或多个问题，等待用户回答或明确跳过后继续执行。简单提问传 `{ title, question, options? }`，返回 `{ answer }`；多个问题传 `{ title, question, fields }`，前端使用 `@form-create/element-ui` 渲染，返回 `{ answer, values }`。`fields` 最多 12 项，每项一个问题，包含唯一 `field`、`title`、`type`，默认可留空，可设置 `required`、`placeholder`；支持 `input`、`textarea`、`radio`、`checkbox`、`select`、`inputNumber`、`switch`，选择类字段必须提供 `options`。动态表单与顶层 `options` 不同时使用。点击“跳过”返回 `{ answer: "用户跳过了本次提问", skipped: true }`，不要求填写必填项，也不停止 Agent；停止或断开对话仍会取消等待。问题、回答和跳过结果沿用 Pi 工具调用历史保存。
- `canvas`：画布操作工具，通过可选的 `context.canvas` 控制本轮绑定的激活画布。读取工具为概览 `getCanvas`、筛选分页 `findCanvasNodes`、按 ID 投影/分段读取 `getCanvasNodes`、局部连接 `getCanvasEdges`、目标节点函数查询 `getNodeTools`；每次最多 64 KiB，按 `hasMore/nextCursor` 续读，大节点值沿 `path` 配合文本或对象/数组偏移继续读取。`context.canvas` 只需要画布 ID 和调用入口，不注入全部函数清单。变更工具提供 `addNode`、`deleteNodes`、`moveNodes`、`renameNodes`、`connectNodes`、`deleteEdges`、`selectNodes`、`fitCanvas`，以及节点注册函数的统一执行入口 `nodeTools`；`deleteNodes`/`moveNodes`/`renameNodes`/`connectNodes`/`deleteEdges` 均一次接受多个目标进行批量操作。参数规则由 `@toonflow/tool-canvas/runtime` 的 Zod schema 共享。没有激活画布时不提供这些工具；空画布仍可新增节点，再查询并调用新节点的函数。执行走 Agent 流与回传接口，修改由当前 Vue Flow 实例完成并复用画布保存逻辑，读取不触发保存，不通过直接编辑 JSON 控制画布。
- `workspace`：工作区读取、写入、编辑和目录列表，可开启只读模式。
- `webSearch`：默认使用免密钥的 DuckDuckGo，可配置切换 DeepSeek 或 Tavily 并填写对应密钥；支持设置结果数量和超时。
- `webFetch`：使用 Bun 原生 fetch 读取网页，可设置超时与正文长度；最多 5 次重定向和 2 MiB 响应正文，不预判 DNS 公网地址，兼容 Fake-IP，网络隔离由部署环境负责。

工具插件是可信的服务端代码，导入后拥有服务器进程权限，**不是沙箱**。`context.resolvePath` 等方法限制现有工作区工具的行为，不能阻止第三方插件自行调用系统 API。仅安装可信来源的工具文件。

直接使用供应商密钥发起模型请求的工具应在请求前调用 `context.requireDirectModelAccess?.()`。宿主在多租户模式下拒绝此类直连，图片、视频和音频生成复用 `context.media` 的统一任务入口；该能力检查不替代第三方插件的执行隔离。

## 本地模型

固定的权重放在 `createToolConfig` 的 `localModels` 数组中。每项 `LocalModelDefinition` 包含短 `id`、模型名 `name`、可选的用途说明 `description`、`version`、`fileName`、文件字节数 `size`、完整文件的 `sha256` 和下载源数组 `sources`。列表默认显示 `name`，也可用 `displayName` 指定用途标题并在其下保留模型名。每个源含 `id`、`label` 和 HTTPS 地址 `url`，仅支持用户手动导入时可传空数组。

工具服务端可通过 `createTools(context)` 中的 `context.model` 使用以下方法。

| 调用 | 用途 |
| --- | --- |
| `await model.list(signal?)` | 列出内置与启用插件提供的模型，含完整 ID、名称、用途、版本、磁盘安装状态 `installed` 和推理可用状态 `canRun`。 |
| `await model.register(definition)` | 在本插件名下登记新模型。 |
| `await model.update(definition)` | 使用相同的短 ID 和完整定义更新已有条目。变更权重时同时更新版本、大小与哈希。 |
| `await model.remove(id)` | 使用本插件的短 ID 撤下目录项，保留用户下载或导入的文件。 |
| `await model.run({ id, inputs, outputs?, device? }, signal?)` | 使用完整 ID 把推理请求交给宿主后端，返回实际执行方 `provider` 和输出张量。 |

调用方用 `canRun` 判断当前部署能否执行模型。本机有可用运行库和匹配的模型文件，或部署端为该模型配置了执行适配器时，均可调用同一 `run` 接口。`installed` 仅表示文件已安装到磁盘。

从 `list()` 读取完整 ID，或用 `localModelId({ kind: "tool", name: 插件名 }, 短ID)` 构造。张量以模型指定的类型、形状和小端连续字节传输。用 `@toonflow/tools-scaffold/runtime` 的 `packLocalTensor` 和 `unpackLocalTensor` 可处理 typed array 及其子视图。省略 `outputs` 时返回模型的所有输出，`device` 支持 `auto`、`cpu`、`gpu`。

宿主按实际加载的插件包绑定登记权限。节点配套服务登记到对应节点，团队私有工具可查询目录、调用模型。运行时登记和修改按已安装的插件修订保留。发布新包时把需要继续提供的条目加入新包声明，或由新版本重新登记。工具的浏览器组件可从 `@toonflow/tools-scaffold/client` 导入 `createLocalModelClient`，通过返回的客户端调用 `list` 和 `run`。
