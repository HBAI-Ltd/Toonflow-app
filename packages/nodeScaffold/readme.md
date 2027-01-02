# 节点脚手架

`@toonflow/nodes-scaffold` 提供共享 Vite 配置、节点骨架与宿主接口。节点插件在 `packages/nodes/*` 中各自维护依赖、Vue 子组件和构建入口；跨插件共享源码位于 `packages/nodeShared`，作为独立包 `@toonflow/node-shared`，不单独构建节点。

```text
packages/nodeScaffold/
  index.ts                 共享构建配置
  src/runtime.ts           浏览器组件、组合式函数、类型和工具的统一入口
  src/useNode.ts           当前节点状态、端口、输出、事件和文件能力
  src/nodeSkeleton.vue     共用标题栏、内容 Card 和左右连接点
  src/values.ts            固定输出结构与类型校验
  src/nodeInputs.ts        按目标节点、输入端口读取上游值
  src/nodeEvent.ts         统一注册节点输入、输出、删除和连接校验事件
  src/workspaceFiles.ts    使用宿主文件能力、上传节点文件
packages/nodeShared/       跨插件共享组件与业务逻辑，独立包 @toonflow/node-shared
packages/nodes/imageNode/
  package.json             当前节点自己的依赖
  vite.config.ts           引用共享配置
  tsconfig.json
  src/index.vue            当前节点唯一入口
build/nodes/
  imageNode.umd.js          单个节点的元数据、组件、子组件、依赖和样式
data/nodes/
  imageNode.umd.js          开发时同步，供 server 加载
```

在节点自身的 `src/components/` 中封装子组件、在其它目录放工具函数，正常 import 即可；它们不会单独生成节点入口。

`packages/nodeScaffold` 仅提供通用节点基础能力、构建配置与宿主接口，运行时能力从 `@toonflow/nodes-scaffold/runtime` 导入。插件专属组件、交互、提示词、预设与业务逻辑放在所属插件中，通过其公开导出复用；跨插件共享组件与业务逻辑统一放在 `packages/nodeShared`，通过独立包 `@toonflow/node-shared` 的公开子路径导入，不混入脚手架。根入口 `@toonflow/nodes-scaffold` 仅供 Vite 配置导入 `createNodeConfig`，不要在浏览器组件中引用。

节点可在自身目录的 `i18n/` 维护多语言字典（`en.json`、`ja.json` 等），构建时并入 `.umd.js`，界面写法与宿主 Web 相同，语言随宿主切换；详见 [插件多语言](../i18n/readme.md#插件多语言)。

## 共享 Markdown 编辑依赖

Tiptap、marked 和 DOMPurify 通过构建配置的 external 复用宿主依赖。编辑器、预览组件、工具栏和生命周期由各扩展或节点在自己的包内实现，不导入宿主组件，也没有组件转发层。子包使用这些依赖时声明与宿主兼容的 peerDependencies：当前 Tiptap 各包为 `3.31.3`，`marked` 为 `18.0.13`，`dompurify` 为 `3.4.16`。

直接使用依赖原有 API：

```ts
import { Editor } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";

const editor = new Editor({
  extensions: [StarterKit, Markdown],
  content: "# 标题",
  contentType: "markdown",
});
```

共享模块包括 `@tiptap/core`、`@tiptap/vue-3`、`@tiptap/starter-kit`、`@tiptap/markdown`，以及 `extension-find-and-replace`、`extension-highlight`、`extension-image`、`extension-list`、`extension-subscript`、`extension-superscript`、`extension-table`、`extension-text-align`（均为 `@tiptap/` 前缀）；还包括 `@tiptap/pm/model`、`@tiptap/pm/state`、`@tiptap/pm/view`、`marked` 和 `dompurify`。构建产物引用 `window.toonflowTiptapHost` 中对应的依赖，不重复打包这些实现。

Tiptap 统一使用具名导入，例如 `{ StarterKit }`、`{ Image }`、`{ Highlight }`、`{ Superscript }`、`{ Subscript }`、`{ TextAlign }`、`{ FindAndReplace }`。当前 Vite 8 UMD 的默认导入会取整个外部模块对象，不能用于这些共享模块；DOMPurify 单独共享默认函数，继续使用 `import DOMPurify from "dompurify"`。无需启用影响所有依赖的旧版 CJS 兼容开关。

宿主先检查 UMD 是否引用 `toonflowTiptapHost`，仅在需要时动态加载共享依赖，后续复用同一个 ES 模块；普通图片、视频或纯文本插件不会因此预载 Tiptap。组件的挂载、销毁、隐藏状态、正文更新和文件保存仍由各包管理。使用共享依赖的产物需要配套宿主版本。

## 插件侧业务复用

提示词输入、参考列表、生成历史、生成状态和错误解释放在 `packages/nodeShared`。调用节点声明 `@toonflow/node-shared` workspace 依赖并按子路径导入：

```ts
import promptInput from "@toonflow/node-shared/promptInput";
import referenceItem from "@toonflow/node-shared/referenceItem";
import { useNodeReferences } from "@toonflow/node-shared/useNodeReferences";

const { refList, referenceMentions, setReferencePreview, removeReference } = useNodeReferences("in");
```

图片编辑、宫格切分、局部重绘和打光从 `@toonflow/node-image` 的对应子路径导入；视频播放器从 `@toonflow/node-video/videoPlayer` 导入。共享源码随使用方节点打包，Vue、VueFlow 和 Element Plus 继续复用宿主实例。

## 本地模型

在 `createNodeConfig` 的元数据中声明 `localModels`。每条定义包含插件内的小驼峰 `id`、模型名 `name`、可选的用途说明 `description`、`version`、`fileName`、字节数 `size`、完整文件的 `sha256`，以及下载源 `sources: [{ id, label, url }]`。只提供手动导入时可传空数组。列表默认显示 `name`。如果模型使用技术名称，可用可选的 `displayName` 提供易懂的标题，技术名称会显示在标题下方。启用插件后，用户可从「设置 → 插件市场 → 本地模型」选择下载源或导入对应权重。升级插件可以调整声明，禁用或卸载插件会撤下该插件的目录项。

组件 setup 中取 `useNode().model` 或调用 `useNodeModel()`。用 `model.list()` 查询目录，按 `canRun` 决定是否启用操作。本地执行要求模型和所需运行库均已安装，部署端为该模型配置执行适配器也可提供推理。`installed` 仅表示文件已安装到磁盘。

调用 `model.run(request, signal?)` 时，传入目录返回的完整模型 ID 和输入张量，由宿主后端选择执行方式。也可以用 `localModelId({ kind: "node", name: 插件名 }, 短ID)` 构造 ID。内置模型沿用原 ID。模型定义决定输入名、张量类型、尺寸与预处理。组件卸载会取消等待中的请求。

浏览器的 `model.run` 用于单次推理，例如用户点击一次局部预览。宿主对同一客户端、同一模型在一秒窗口内最多接受 4 次单次推理请求，超出返回 HTTP 429。整图超分、整段视频增强和人声分离使用 `@toonflow/node-shared/mediaModelJob` 的 `runMediaModelJob` 一次提交素材，分块或分帧推理在后端执行，进度通过同一响应推送。

```ts
import { useNodeModel, packLocalTensor, unpackLocalTensor } from "@toonflow/nodes-scaffold/nodeModel";

const model = useNodeModel();
async function infer(id: string, inputName: string, pixels: Float32Array, dims: number[], outputName: string) {
  const result = await model.run({
    id, device: "auto", inputs: { [inputName]: packLocalTensor("float32", dims, pixels) }, outputs: [outputName],
  });
  const tensor = result.outputs[outputName];
  return { type: tensor.type, dims: tensor.dims, bytes: unpackLocalTensor(tensor), provider: result.provider };
}
```

`device` 可选 `auto`、`cpu` 或 `gpu`，返回值 `provider` 指明实际执行后端。节点需要动态调整自己的模型目录时，可以在随包的 `serverTool` 中调用[工具脚手架的模型接口](../toolScaffold/readme.md#本地模型)。

## 节点骨架

从 `@toonflow/nodes-scaffold/runtime` 导入 `nodeSkeleton` 和 `useNode`，在节点入口用 `<nodeSkeleton v-bind="nodeProps">` 包裹内容。`label` 默认是“未命名节点”，上方标题栏无边框，下方内容使用 Element Plus Card，默认插槽用于节点内容。节点入口保留 `defineOptions({ inheritAttrs: false })`，避免 VueFlow 传入的顶层属性覆盖骨架的 `label` 等参数。

标题左侧显示 16px 图标，默认使用 `IconBox`；节点入口在 `defineOptions({ icon: IconPhoto })` 声明图标，`useNode()` 和画布节点列表复用同一个组件。单个实例仍可通过 `useNode({ icon })` 或骨架的 `:icon` 覆盖，图标无需写入节点的 `data`。

通过 `handles` 数组定义连接点，默认没有连接点。每项包含节点内唯一且稳定的 `id`、`type`（`target` 为左侧输入，`source` 为右侧输出）、数据类型 `dataType`，以及可选提示 `label`。同一侧支持多个连接点，按数组顺序均匀排列；单个连接点居中。Card 会按连接点数量增高。

每个 node 在 `defineOptions({ handles })` 声明默认端口，UMD 组件直接暴露该数组，供画布在创建节点前过滤可连接的节点列表。`useNode()` 自动复制这份定义到独立的 `handles` ref；需要动态初始化时仍可用 `useNode({ handles })` 覆盖，不从 `data.handles` 读取定义或默认值。节点通过修改 `handles.value` 控制端口数量、类型、提示及顺序；接收规则通过 `nodeEvent.on("canConnect", callback)` 注册。`nodeProps` 自动跟随画布中的标题变化。标题换行、端口位置变化后会重新测量连线锚点；删除端口、修改端口 ID 或输入输出方向时，会清理原端口的失效连线。

```vue
<template>
  <nodeSkeleton v-bind="nodeProps">
    <el-input v-model="outputs.text.value" type="textarea" class="nodrag nopan nowheel" @pointerdown.stop @mousedown.stop @dblclick.stop @keydown.stop />
  </nodeSkeleton>
</template>

<script setup lang="ts">
import { ElInput } from "element-plus";
import { nodeSkeleton, useNode, type NodeHandle } from "@toonflow/nodes-scaffold/runtime";

defineOptions({
  inheritAttrs: false,
  handles: [{ id: "text", type: "source", dataType: "STRING", label: "文本输出" }] satisfies NodeHandle[],
});
const { nodeProps, outputs } = useNode({
  label: "文本",
  outputs: { text: { dataType: "STRING", value: "" } },
});
</script>
```

`useNode(options?)` 接受 `label`、`icon`、`handles`、`outputs`，返回 `id`、`node`、`config`、`nodeProps`、`handles`、`outputs`、`nodeEvent`、`nodeTools`、`files`、`db`、`ai`、`ffmpeg`、`asr`、`server`、`updateNodeInternals`。`nodeProps` 是供骨架绑定的 computed，包含标题、图标、端口和输出；`outputs` 根据默认值推导类型，并恢复当前节点保存的合法输出，只接受仍存在的 source 端口及匹配类型。文本默认值保持 `STRING`；图片节点无已保存输出时保持为空。

`files.uploadFile(file)`、`files.removeNodeFiles()` 和 `updateNodeInternals()` 已绑定当前节点，无需再次传 ID；`files` 同时提供 `getWorkspaceFiles()`、`useFileUrl()`。端口定义、具体 UI、上传校验和上传/删除互斥仍由业务节点管理。选中状态可直接使用 `node.selected`，例如绑定 `v-model:bottomVisible="node.selected"`。

`useNode()` 还返回 `previewReady`，并通过 `nodeProps` 传给骨架：节点首次靠近视口时才挂载默认槽位（创建时已经在视口附近的节点随节点一起挂载，不多等一帧），之后保留预览和 UI 状态。工具注册、输出及生成任务应放在节点自身的 `setup` 中，不依赖预览子组件挂载；需要立即挂载内容时，可在骨架上显式设置 `:previewReady="true"`。框选或拖动时上下槽位不挂载，单击单个节点后恢复。

同一个画面里可能有几百个节点，节点挂载时只创建看得见的内容。骨架标题栏的刷新、移除、更多按钮和未连接端口的图标，到指针第一次移到节点上或焦点进入节点时才创建。节点自己的对话框、下拉菜单、弹出面板等只能从工具栏打开的组件，同样等工具栏第一次出现再创建并一直保留（例如监听工具栏里某个组件的 ref，出现后置位一个开关，再用 `v-if` 挂载）；组件内部的 `el-dialog` 等到第一次打开时再创建。这些组件里登记的 `nodeEvent` 处理只应针对它自己发起的任务。

打开节点很多的画布时，宿主只立即挂载视口里的节点，其余节点（分组里的除外）先显示加载占位，页面空闲时由近到远补挂，几秒内挂完；所以节点的 `setup`（包括恢复生成任务）可能比画布打开晚几秒才执行，挂载时节点自己写入的数据不算修改。宿主复制、删除节点，调用节点函数或把节点挂到文档之前，会先把这个节点挂上（`mountPendingNodes`），`copy`、`delete` 处理照常收到；保存事件不等还没挂载的节点，它们没有要写入的内容。

图片、视频等以单个媒体为主体的节点，在媒体加载后向骨架传入 `mediaAspect`（媒体宽高比，未加载时传 `0`），不要自行设置宽度。骨架让内容区按比例铺满：未缩放时内容高 240px，宽度随比例且整体不小于 160px；拖动缩放锁定比例，已保存的尺寸只取宽度、高度按比例计算。

连接点未连接时使用 `IconCircleDashed`，连接后使用 `IconCircleDot`，最后一条连线移除后恢复虚线圆。图标为 18px，透明鼠标交互区域向外扩大 8px（总计 34px），不会显示原来的实心圆背景。



### 插件数据

在组件的 `setup` 中取得 `const { db } = useNode()`。宿主按已启用的插件名绑定数据，同一插件的所有节点实例共用一份。单机版保存在数据目录下的 `pluginDB/node/{插件名}.json`。读写接口不接受插件名、节点 ID 或路径。

`await db.read()` 读取完整 JSON 对象。尚未保存时返回 `{}`，首次执行 `await db.write(value)` 才创建文件。写入会整体覆盖，字段、默认值和数据校验由插件自行管理。基于已有数据修改时先读取，若其他实例在此期间保存了新版本，写入会失败。请重新读取并合并修改后再保存。节点卸载、插件停用或换版后，旧实例不能继续读写。

### FFmpeg 媒体处理

`await useNode().ffmpeg(signal?)` 获取绑定当前工作区的工厂；在组件 setup 中获取 `ffmpeg`，事件处理函数中再调用。也可以单独使用 `useNodeFfmpeg()`（从 runtime 或 `@toonflow/nodes-scaffold/nodeFfmpeg` 导入）。调用方式与 tools 的 fluent 链一致，支持多输入、多输出、复杂滤镜、截图、拼接、`clone()`、`ffprobe` 和编码器等能力查询。

```ts
const { ffmpeg: loadFfmpeg, id } = useNode();

async function compose(signal?: AbortSignal) {
  const ffmpeg = await loadFfmpeg(signal);
  // 输出目录应事先通过 files 创建；新文件名避免覆盖原素材。
  const output = `assets/${id}/combined.mp4`;
  await new Promise<void>((resolve, reject) => {
    ffmpeg("assets/first.mp4")
      .input("assets/second.mp4")
      .complexFilter("[0:v][1:v]hstack=inputs=2[video]")
      .outputOptions("-map [video]")
      .videoCodec("libx264")
      .on("progress", progress => console.log(progress.timemark))
      .on("error", reject)
      .on("end", () => resolve())
      .save(output);
  });
  return output;
}
```

链式调用通过 `/api/ffmpeg/execute` 交给宿主的 `@toonflow/ffmpeg` 执行，节点 UMD 不包含 Node.js 执行库。支持 `start`、`progress`、`stderr`、`codecData`、`filenames`、`end`、`error` 事件及 `on/once/off`；配置在执行前完成，并行使用独立命令或 `clone()`。目录在获取工厂时固定，切换工作区后不会写入新项目。

输入输出使用工作区文件路径，上传和读取二进制复用 `files`。浏览器不能传递 Node.js Stream、logger 或子进程，不提供 `.pipe()`、执行程序路径 setter 和服务器预设文件加载；`preset(command => ...)` 可在节点内复用配置。类型使用 `BrowserFfmpegFactory` / `BrowserFfmpegCommand`，不冒充原生 Node.js 对象。

节点卸载、传入 signal 取消或 `command.kill()` 会取消请求并终止转换；开始前取消也会阻止随后启动的 FFmpeg 继续执行。FFprobe/能力查询的原生库未暴露子进程，取消仅停止等待查询结果。缺少 FFmpeg 时复用设置中的下载提示，不自动安装或重试。

显式输入输出与截图路径沿用宿主的工作区、符号链接检查；原始参数、滤镜和媒体清单中的间接 I/O 仍仅供可信节点使用，**不是文件系统沙箱**。服务端原生 API 参见 `packages/toolScaffold/readme.md`。

### 音频转文本

在组件 setup 中取得 `const { asr } = useNode()`，再调用 `await asr.transcribe("assets/audio.wav", { lang: "zh-CN", signal })`，返回识别全文。也可以单独从 runtime 或 `@toonflow/nodes-scaffold/nodeAsr` 导入 `useNodeAsr()`；麦克风 API `createBrowserAsr` 及支持检测同时公开导出。

输入为当前工作区内的音频路径，非空且不超过 100 MB；读取时固定本次工作区，节点卸载或传入的 signal 取消会终止识别并释放音频资源。底层复用 `@toonflow/asr` 的浏览器音轨识别，按音频原速处理；不支持的宿主或识别服务错误直接抛出，不回退到麦克风。API 存在不代表实际 WebView 的识别服务可用，需要目标安装包验证。

### AI 模型调用

`useNode()` 返回的 `ai` 提供文本与媒体模型列表、文本生成和媒体生成，也可以在组件 setup 中单独调用 `useNodeAi()`。文本生成统一使用 `ai.generate()`，流式通知与私有工具都是可选参数，不需要切换调用方法。

```ts
const { ai } = useNode();
const models = await ai.getModels();
const model = models[0];
if (!model) throw new Error("请先在设置中添加模型");
const input = { providerId: model.providerId, modelId: model.modelId, prompt: "写一段简短介绍" };

// 一次返回完整文本，也可传入 systemPrompt。
const result = await ai.generate(input);
console.log(result.text);

// 按增量更新；Promise 最终返回完整结果。
let text = "";
await ai.generate({
  ...input,
  onEvent(event) {
    if (event.type === "text") text += event.delta;
  },
});
```

- `ai.getModels(signal?)` 和 `ai.getMediaModels(signal?)` 不缓存目录结果。宿主与节点只合并同类进行中的请求；单个调用方取消等待不影响其他调用方。
- 多租户下，使用 `modelSelect` 的媒体节点应传入 `modelType="image"`、`"video"` 或 `"audio"`（默认 `"text"`）。目录为空时由宿主按分类提示原因，不能用媒体目录的总长度判断某一类是否已定价。
- 切回窗口时，宿主先同步设置，再复查已读取且当前空闲的目录。目录只保留摘要，读取到内容变动时通知其他节点共享本次请求。供应商配置变化会取消受影响的旧请求，等待中的调用方改用新请求。仅切回窗口不清空报价。
- `ai.getModels(signal?)`：读取设置中已配置的模型，返回 `providerId`、`providerLabel`、`modelId`、`label`、`protocol` 和可选的上下文、输出长度；`protocol` 为 `openai-completions`、`openai-responses` 或 `anthropic-messages`，不返回密钥或接口地址。
- `ai.generate(input)`：始终返回 `{ text, reasoning? }`。`input` 包含 `providerId`、`modelId`、`prompt`，可选 `systemPrompt`、`references`、`directory`、`tools`、`onEvent` 和 `signal`。
- `onEvent` 接收正文或思考增量 `{ type: "text" | "reasoning", delta }`，以及工具开始 `{ type: "toolStart", id, name, args }`、工具完成 `{ type: "toolEnd", id, name, result, isError }`。不传回调也使用相同执行流程，等待最终结果即可。
- `references` 按列表顺序传入 `STRING`、`IMAGE`、`VIDEO` 的 `{ dataType, value }`，对应 `{{ref 1}}` 等编号；文本携带原文，媒体携带工作区相对路径与 MIME 类型，后端校验目录并读取为附件。媒体参考必须传入工作区绝对路径 `directory`。节点不预判模型附件能力，接口错误原样回传；视频使用 Chat Completions 的 `video_url`，Responses/Anthropic 按文件提交，是否接受取决于供应商。
- 组件卸载会中止浏览器请求；Bun 1.3.14 在部分静默 SSE 场景下不能及时感知断连，上游生成可能继续到结束。需要提前中止时传入 `signal: controller.signal`。HTTP 错误、流内错误和缺少完成事件的断流都会抛错，调用方负责显示错误；客户端不自动重试。
- 节点和 `nodeShared` 里自己请求本应用接口时，用 `@toonflow/nodes-scaffold/nodeFetch` 的 `nodeFetch` 代替 `fetch`，参数和返回值相同：没有收到响应，或读响应体（流式输出、大文件）时连接断开，都抛出与宿主一致的“请求失败，请检查网络连接”“请求超时，请重试”，不把浏览器的英文原文（Failed to fetch、network error 等）显示给用户；主动取消原样抛出。返回的响应不带 `url`、`redirected`。
- 文本节点保留上次输出，直到收到新文本；流中断时保留已生成部分。

需要工具调用时向同一个入口传入 `tools: localTools`，类型为 `NodeAiTool[]`，从运行时入口导出。每个工具包含 `{ name, description, parameters, execute }`；`parameters` 是 JSON Schema，`execute(args, signal)` 在节点侧执行并校验参数。工具循环复用 SDK，本次上下文由浏览器维护，每次请求携带模型所需的上下文；服务端仅代理单次模型请求、读取密钥和处理附件，不创建会话、不执行工具。私有工具不注册到 `nodeTools`，后者仅用于外部总 Agent 操作节点。

带工具的调用最多请求模型 40 次，超过 10 分钟会发出取消信号；异步工具应响应传入的 `signal`，脚手架无法强制中断忽略信号的任意代码。需要原子提交的工具应只修改私有草稿；调用成功后由节点校验并保存，错误或取消时丢弃草稿。脚手架不能自动回滚工具已经产生的外部副作用。

文本 AI 只提供 `generate({ ...input, onEvent, signal })`；服务端只接收 `Context` 请求并返回 SSE，不保留旧调用格式。


- `useNodeModelMemory(type)`：读写该类型节点上次手动选择的模型及参数，返回 `{ get(), set(value) }`，值为 `{ model, ...参数 }` 对象；旧版只存模型键的字符串读取为 `{ model }`。宿主通过 `provide("nodeModelMemory", { get(type), set(type, value) })` 提供；图片、视频、音频生成节点分别使用 `image`、`video`、`audio`，经 `@toonflow/node-shared/useModelForm` 的 `useModelMemory` 在手动改模型或参数时记住，仅在模型为空且记住的模型仍可用时套用记忆参数。未提供宿主能力时读取为空、写入忽略。
- `ai.getMediaModels(signal?)` 返回可用的图片、视频和音频模型及其能力。图片从 `imageSizes`、`imageRatios` 读取选项。视频按所选时长和分辨率匹配 `durationResolutionMap`，合并匹配行的 `ratio` 数组并去重。旧模型未声明映射，或匹配行省略 `ratio`、传空数组时，视频节点沿用 `16:9`、`9:16`、`1:1`、`4:3`、`3:4`。生成时通过 `ratio` 传入单个选中值。
- `ai.generateImage(input, signal?)`：非流式生成并落盘，返回 `{ path, mimeType, mediaType: "image" }[]`。`input` 包含工作区绝对路径 `directory`、`providerId`、`modelId`、`prompt`、工作区相对目录 `outputDirectory`；可传 `images: { path, mimeType }[]`、`ratio`、`size`。图片参考只传工作区相对路径，由后端读取。
- `ai.generateVideo(input, signal?)`：视频生成并落盘，返回 `{ path, mimeType, mediaType: "video" }[]`。基础字段同图片生成；使用 `duration`、`resolution`、`ratio`、`generateAudio`、`mode` 配置视频，可传 `images`、`videos`、`audios` 和 `firstFrame`、`lastFrame`，素材均为工作区内 `{ path, mimeType }` 引用。

三个媒体 `generate*` 方法保留原返回值，并接受可选第三参数 `{ taskId, nodeId, canvasPath, onStatus }`。`ai.resumeMedia(directory, taskId, signal?, options?)` 只复查已有任务；`ai.cancelMedia(directory, taskId)` 显式取消服务端任务。传入已持久化 `taskId` 时，节点卸载和查询断线仅停止本地等待；旧的两参调用保留卸载或显式 abort 时取消任务的行为。状态查询没有响应或返回 5xx 时按临时断线最多等 90 秒；返回 4xx（例如项目已移入回收站的 404）时立即失败并带服务端的说明。408、429，一批里按单个任务抛出的 402、409，以及带系统错误码（响应 `data.code`，如 EPERM、EACCES）的 4xx 仍按临时故障等待。

生成节点复用 `@toonflow/node-shared/useNodeGeneration`，在 `node.data.mediaTask` 保存任务身份和非敏感恢复数据，先通过宿主保存画布再提交。重开画布只查询已有 ID，完成后保存输出。宿主的 `useNodePersistence()` 位于 `@toonflow/nodes-scaffold/nodeDocument`，返回的上下文绑定当前目录和画布，`save()` 可等待保存完成。供应商未提供可恢复任务凭据时，服务进程中断后的同步生成不能自动重做。生成或恢复失败保留原输出并结束任务，节点回到可发送状态，不需手动复查或放弃。

节点在 `defineOptions` 中声明 `nodeProject: "tab"` 后，宿主可将它作为独立项目打开，例如首页的白模预演。通过同一模块的 `useNodeProject()` 获取项目上下文，在普通画布中它返回 `undefined`。独立项目将编辑界面挂到 `project.target`，切到后台时根据 `project.active` 暂停绘制与全局快捷键。标题栏关闭标签前会等待节点的 `save` 事件完成，保存失败需抛出错误以保留标签。编辑器自行保存退出或打开失败时调用 `project.close(error?)`。可选的 `chooseAssetFolder(defaultName)` 让用户在素材库里选位置并命名，取消时返回 `undefined`。`saveAssets(folder, files)` 把一组文件存进全局素材库，文件夹重名时自动编号。

`directory` 在生成前通过 `files.getWorkspaceFiles().list()` 取得快照，`outputDirectory` 使用 `assets/${id}`。结果可直接赋给 `outputs.value.image = { dataType: "IMAGE", value: { url: result.path, mimeType: result.mimeType } }`；使用 `files.useFileUrl` 预览。图片生成节点会合并文本参考、传入图片参考，成功后替换输出，失败或停止时保留上次图片；删除节点前取消请求。当前画布为支持撤销而保留节点素材，不随节点删除物理文件。

### Agent 节点函数

在节点的同步 `setup` 中调用 `nodeTools.register`。可以直接从运行时入口导入 `nodeTools`，也可以从 `useNode()` 返回值取得。方法自动绑定当前节点 ID，返回注销函数，并在组件卸载时自动注销。

```ts
import { useNode, z } from "@toonflow/nodes-scaffold/runtime";

const { outputs, nodeTools } = useNode({
  handles: [{ id: "text", type: "source", dataType: "STRING" }],
  outputs: { text: { dataType: "STRING", value: "" } },
});

nodeTools.register({
  name: "setText",
  description: "修改此节点的文本输出",
  parameters: z.strictObject({ text: z.string().min(1) }),
  execute({ text }) {
    outputs.value.text.value = text;
    return { text };
  },
});
```

函数名使用小驼峰，上例显示为 `node:setText`；同名函数通过 `nodeId` 区分。启用 `packages/tools/canvas` 的“画布操作”插件后，Agent 用 `findCanvasNodes` 查找节点，用 `getCanvasNodes` 按需查询节点字段与端口，用 `getNodeTools({ nodeIds: [...] })` 查询目标函数的完整 schema，并通过统一的 `nodeTools` 调用：

```json
{ "nodeId": "具体节点 ID", "name": "node:setText", "args": { "text": "新内容" } }
```

`parameters` 使用 Zod 对象 schema，`z` 由脚手架统一导出，节点无需单独安装 Zod。`execute` 的参数类型自动推导，注册时转为输入类型的 Draft 7 JSON Schema 供 Agent 和服务端使用。前端执行前调用原始 schema 的 `safeParseAsync`，保留默认值、转换和异步 `refine`；参数不合法时不会执行回调，错误会附带当前函数描述、参数 schema 和修正指引。不能转换为 JSON Schema 的输入类型会在注册时直接报错。

回调支持同步或异步，返回值须可 JSON 序列化；没有返回值时传回 `null`，抛错会作为工具执行错误返回 Agent。

注册表共用宿主 Vue Flow 实例，不写入画布 JSON。每次函数查询读取当前注册表；`addNode` 返回新增节点信息，可在同一轮 Agent 对话中通过 `getNodeTools` 查询并调用。节点卸载后的函数不可调用；手动切换画布会终止当前对话绑定的旧画布操作；Agent 通过 `addCanvas` 新建或 `switchCanvas` 切换后，仅发起操作的对话重新绑定新画布并可在同轮继续调用。修改通过 Vue Flow 实例完成，前端执行后等待现有画布保存流程完成再返回结果；读取不触发保存。

`getCanvas` 默认只返回画布概览，`include: ["canvases"]` 才分页返回工作区画布列表（`id`、`name`），`include: ["nodeTypes"]` 分页返回可用节点类型。`addCanvas({ name? })` 新建空画布并选中，省略名称时使用未占用的 `画布N`；`switchCanvas({ canvasId })` 在保存后切换画布；`renameCanvas({ canvasId?, name })` 重命名对应 JSON 文件，省略 `canvasId` 则修改激活画布，`name` 不含 `.json` 后缀。三者返回更新后的激活画布概览，新建和重命名不会覆盖已有文件。

画布读取包括 `getCanvas`、`findCanvasNodes`、`getCanvasNodes`、`getCanvasEdges` 和 `getNodeTools`，均有分页和 64 KiB 响应上限。检查 `hasMore/nextCursor`，保持原参数继续分页；空结果也可能尚未扫描完。`getCanvasNodes` 每批最多 20 个 ID，支持字段投影和 `dataKeys`，大值可沿 `path` 读取，以 `textOffset/textLimit` 分段读字符串、`valueOffset/valueLimit` 分页读数组或对象；返回的 `truncated` 提供续读路径及偏移。全图任务分批处理并保留摘要，不累积全部详情；函数 schema 始终完整。

节点与连线每页最多扫描 2000 项，`totalNodes/totalEdges` 是画布总量而非筛选命中数，`selectedOnly` 读取现场选择状态；名称匹配全文，但列表中的名称预览最多 512 字符。详情和函数查询的 `nodeIds` 必须去重，正数 `textOffset/valueOffset` 必须配合 `path`。路径最多 64 层、JSON UTF-8 编码最多 2048 字节；`pathDepthLimit` 表示达到深度边界。结构操作的 ID 回执最多 100 项，整理、适配视口、删除分别带 `arrangedCount`、`nodeCount`、`removedEdgeCount`；`truncated` 仅表示回执缩略，不应重执行。`nodeTools` 业务返回值维持节点定义，不适用五个读取工具的 64 KiB 限制。

画布基础变更包括 `addCanvas`、`switchCanvas`、`renameCanvas`、`addNode`、`deleteNodes`、`moveNodes`、`renameNodes`、`connectNodes`、`deleteEdges`、`selectNodes` 和 `fitCanvas`。节点内容仍通过已注册函数修改，不向 Agent 开放任意写入节点 `data`。删除会先触发节点的 `delete` 回调并清理连接边；连接复用端口方向、数据类型和节点的 `canConnect` 校验。

异步回调可从第二个参数取得 `{ signal }`，传给 `fetch` 等操作并在修改状态前检查 `signal.throwIfAborted()`。单次调用最多等待 120 秒；取消或切换画布会停止等待，但回调内部的异步工作需要配合 signal 才能停止。浏览器直接断开且运行时未触发关闭事件时，服务端由超时清理等待。

### 上下悬浮插槽

骨架提供 `top`、`bottom` 两个具名插槽，分别通过 `v-model:topVisible`、`v-model:bottomVisible` 控制原有内容的显隐，默认隐藏。未提供 `top` 插槽时，上方默认显示“添加到素材库、下载、全屏”工具栏。没有原生下方面板时，其他插件仍可挂载下方按钮。浮层水平居中，与节点相距 12px，上方浮层位于标题栏之上，避免遮挡标题。两者不占据节点布局空间，不影响卡片和连接点位置。

`topWidth`、`bottomWidth` 默认均为 `"20vw"`。数字按 px 处理，字符串支持百分比等 CSS 宽度。默认工具栏建议设置 `topWidth="max-content"`。通过 `downloadUrl` 传入下载地址，`downloadName` 传入素材原文件名。下载时用当前节点名称 `label` 命名，只从 `downloadName` 取扩展名，节点名称已有相同扩展名时不会重复追加。通过 `@fullscreen` 打开节点自己的全屏视图。素材库按钮复用节点的输出与宿主保存弹窗，没有输出时禁用。额外按钮放在 `topActions` 插槽，位置在下载按钮前；图片、视频、音频节点在此提供替换按钮。自定义 `top` 则替换整个工具栏。编辑浮层内容不会拖动画布或弹出节点右键菜单。

标题栏悬停时出现的刷新、移除按钮之间留有 `titleActions` 插槽，放进去的 `el-button` 自动与它们同样大小，用于节点自己的图标按钮（如视频生成节点的“生成信息”）。`processing` 传 `true` 只显示加载遮罩；传字符串时遮罩上显示这段文字（如“生成中(14s)”），节点仍可操作；传 `{ text, cancelling, cancel }` 会锁住节点、隐藏上下浮层，取消按钮移到标题栏。

提供 `#processingMask="{ text }"` 插槽时，骨架在有进度文字时用该插槽替换默认遮罩。插槽位于卡片内容区外，保留原有的锁定和取消行为。只传 `true` 的上传等操作仍使用默认遮罩。

预览就绪且没有处理任务时，`#statusMask` 可显示错误等状态。两个遮罩插槽各使用单个根元素，由骨架负责淡入淡出。退出中的遮罩不接收交互。

```vue
<template>
  <nodeSkeleton v-model:topVisible="topVisible" v-model:bottomVisible="bottomVisible" :bottomWidth="480">
    <template #top>上方内容</template>
    <template #bottom>下方内容</template>
  </nodeSkeleton>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { nodeSkeleton } from "@toonflow/nodes-scaffold/runtime";

defineOptions({ inheritAttrs: false });
const topVisible = ref(true);
const bottomVisible = ref(false);
</script>
```

### 向其他节点注册按钮

在提供按钮的插件中，用 `createNodeConfig` 的 `slotButtons` 声明挂载位置，再在入口的 `slotActions` 里按 ID 提供操作。管理页从插件头读取挂载信息，无需运行插件。画布加载插件后即可显示按钮，无需创建提供方的节点实例。

普通节点在 `src/index.vue` 的 `defineOptions` 中增加 `slotActions`，具体见 [逐帧拉片的声明](../nodes/frameAnalysisNode/vite.config.ts)和[操作](../nodes/frameAnalysisNode/src/index.vue)。只提供按钮的插件设置 `slotOnly: true`，入口改用 `src/index.ts`，默认导出含 `slotActions` 的对象。它仍作为节点插件安装和启停，不进入可创建节点列表。

下面的纯按钮插件为两个视频节点添加上方操作，并为普通视频节点添加一个下拉菜单。

```ts
// vite.config.ts
import { createNodeConfig } from "@toonflow/nodes-scaffold";

export default createNodeConfig({
  name: "videoShortcuts",
  displayName: "视频快捷操作",
  author: "",
  github: "",
  slotOnly: true,
  slotButtons: [
    { id: "copyName", targets: ["videoNode", "videoGenerationNode"], slot: "top", index: 0 },
    { id: "copyInfo", targets: ["videoNode"], slot: "bottom" },
  ],
}, import.meta.url);
```

```ts
// src/index.ts
import type { NodeSlotActions } from "@toonflow/nodes-scaffold/runtime";

export default {
  slotActions: {
    copyName: {
      label: "复制节点名",
      visible: () => !!navigator.clipboard?.writeText,
      onClick: ({ label }) => navigator.clipboard.writeText(label),
    },
    copyInfo: {
      label: "复制信息",
      visible: () => !!navigator.clipboard?.writeText,
      items: [
        { id: "copyId", label: "节点 ID", onClick: ({ nodeId }) => navigator.clipboard.writeText(nodeId) },
        { id: "copyType", label: "节点类型", onClick: ({ nodeType }) => navigator.clipboard.writeText(nodeType) },
      ],
    },
  } satisfies NodeSlotActions,
};
```

- 每条注册使用插件内唯一的小驼峰 `id`，`targets` 至少填写一个节点插件名，省略 `remote-` 前缀。多条注册可指向同一目标。没有安装或启用任何目标也能安装、启用插件，管理页会标出缺失、禁用或不支持的目标。各目标独立生效，重新启用后自动恢复。
- `index` 从 0 开始，表示插在第几个原有操作之前。上栏只计 `topActions` 内的直接操作，不含素材库、分隔线和右侧工具。下栏的按钮另起一行，在原有下方面板之后，按 `index` 从小到大排列。越界时排在原有操作之后，省略时排在所有指定位置的按钮之后。同一位置按插件名、插件内声明顺序排列，下拉菜单整体占一位。
- 每个按钮提供 `label` 和可选 `icon`，普通按钮用 `onClick`，单层下拉用 `items`。菜单项按数组顺序显示，需有菜单内唯一的小驼峰 `id`。按钮和菜单项都能声明同步、无副作用的 `visible`、`disabled`。没有可见菜单项时隐藏整个下拉。
- 判断条件可读取目标的 `nodeId`、`nodeType`、`label`、只读 `handles` 和 `outputs`。只读 `config` 来自提供按钮的插件。点击回调还会取得绑定当前工作区的 `files`、取消信号 `signal` 和 `canvas.createConnectedNode({ type, label, sourceHandle, targetHandle, data? })`。创建并连接时要求源端口有有效输出，检查目标端口及连接规则，并合并成一次撤销。
- 异步回调应返回或等待整个任务，按 `signal` 响应取消。执行时同一目标节点的扩展按钮暂时禁用，收起工具栏不取消任务。切换画布、移除目标节点、停用或替换提供方会取消操作。
- 普通按钮和菜单项的 `onClick` 通过 `context.db` 读写提供按钮的插件数据。目标节点及其工作区不影响数据归属。请在回调内等待操作完成，回调结束或取消后访问失效。

目标节点的 `supportedSlots` 默认是 `["top", "bottom"]`，只开放部分槽位时显式声明，均不开放时传 `[]`。使用旧骨架的目标需重新构建。默认上栏跟随 `topVisible`，自定义 `#top` 时从运行时导入 `nodeSlotButtons`，在工具栏内用它包裹可插入的原有操作。下方按钮在单选或文档视图中独立显示，不强制打开原生面板。可向骨架传 `slotHidden`、`slotDisabled` 处理独占编辑或忙碌状态，监听 `@slotBusyChange` 与原有操作互斥。

### 数据类型与连接校验

`dataType` 仿照 [ComfyUI 类型](https://docs.comfy.org/custom-nodes/backend/datatypes)，使用区分大小写的大写字符串：`STRING`、`INT`、`FLOAT`、`BOOLEAN`、`IMAGE`、`MASK`、`LATENT`、`AUDIO`、`VIDEO`、`MODEL`、`CLIP`、`VAE`、`CONDITIONING`，也支持自定义类型。`*` 为通配类型，`["INT", "FLOAT"]` 表示接受多种类型，单类型仍可写 `"IMAGE"`；兼容旧的逗号字符串写法；默认两端类型有交集即可连接。图片输出类型为 `IMAGE`，通用节点使用 `*`。这只是端口兼容性声明，不负责生成或转换数据。

只允许 `source` 连接 `target`，同类端口和缺失的端口或类型始终拒绝连接。节点通过 `nodeEvent.on("canConnect", callback)` 注册连接校验回调，使用 VueFlow 的 `ValidConnectionFunc` 签名：`(connection, context) => boolean`。`connection` 包含 `source`、`target`、`sourceHandle`、`targetHandle`；`context` 包含两端节点以及当前画布的节点、连线。无论从哪端开始拖线，字段始终按实际输入输出方向提供，且**只调用 target 节点的回调，source 不参与校验**。

附加接收规则在具体节点组件的 `setup` 中注册。下例限制每个输入端口最多接收两条连线；在回调内也可读取 `sourceNode.id`、`sourceNode.type`、`sourceNode.data` 和来源端口来限制来源。图片节点只有输出，不需要接收回调。

```vue
<template>
  <nodeSkeleton v-bind="nodeProps" />
</template>

<script setup lang="ts">
import { nodeSkeleton, useNode } from "@toonflow/nodes-scaffold/runtime";

defineOptions({ inheritAttrs: false });
const { nodeProps, nodeEvent } = useNode({
  handles: [
    { id: "in", type: "target", dataType: "*" },
    { id: "out", type: "source", dataType: "*" },
  ],
});

nodeEvent.on("canConnect", (connection, { edges }) => {
  // 类型兼容由骨架统一检查，本节点只限制每个输入端口的连接数量。
  return edges.filter(edge => edge.target === connection.target && edge.targetHandle === connection.targetHandle).length < 2;
});
</script>
```

公共校验先检查端口方向、存在性和类型兼容，通过后才调用 target 的附加回调。未注册回调时允许连接；已注册的回调必须全部同步、严格返回 `true`，返回其它值或抛出异常会拒绝连接，不支持异步校验。node 内无需重复调用 `isTypeCompatible`，也不能通过返回 `true` 绕过类型限制。回调会在拖动过程中重复执行，应保持无副作用。

骨架将端口定义放在 `node.data.handles`，事件按当前 VueFlow 实例和节点 ID 共享，支持独立 UMD 节点互相连接。所有端口使用共享校验入口，以保证从 source 起拖也能调用 target 的回调。`NodeData`、`NodeHandle`、`NodeDataType` 类型以及 `isTypeCompatible`、`validateConnection` 均从 `@toonflow/nodes-scaffold/runtime` 导出；手动调用 `addEdges` 时需要自行调用校验函数，不能绕过拖线流程后仍假定已完成校验。

## 节点删除

节点通过 `nodeEvent.on("delete", callback)` 注册删除处理，可以使用异步回调。骨架按注册顺序逐个等待，全部成功后才移除节点及连线；没有处理函数则直接移除，任一处理抛错则停止、提示并保留节点。删除按钮和右键菜单共用此入口，不要在组件卸载时清理文件，否则切换画布或刷新节点也会误删资源。

```ts
import { useNode } from "@toonflow/nodes-scaffold/runtime";

const { nodeEvent, files } = useNode();
nodeEvent.on("delete", async () => {
  await files.removeNodeFiles();
});
```

图片节点在删除回调中调用 `files.removeNodeFiles()`。当前画布通过 `retainNodeFiles` 保留素材以支持撤销，该方法不会物理删除文件；未启用保留策略的宿主会清理工作区 `assets/<nodeId>/`，目录不存在视为已清理。上传期间拒绝删除，清理期间禁用上传。清理仅作用于该节点自己的目录，不根据输出 URL 删除其它节点的文件；复制节点仍可能共享原图片路径，宿主启用物理清理前须考虑这些引用。

## 输出值与读取工具

输出由 `useNode` 返回的 `outputs` ref 维护，随 `nodeProps` 传给骨架。对象的 key 是 source handle ID，每个值固定为 `{ dataType, value }`，例如图片节点准备好资源后：

```ts
import { useNode } from "@toonflow/nodes-scaffold/runtime";

const { outputs } = useNode({
  handles: [{ id: "image", type: "source", dataType: "IMAGE" }],
});
// 在节点的实际加载或生成逻辑完成后赋值。
outputs.value.image = { dataType: "IMAGE", value: { url: "assets/example.png", mimeType: "image/png" } };
```

首批输出协议如下。媒体使用文件引用，不是 ComfyUI 后端的 Python 张量；不进行数据转换。

| dataType | value |
| --- | --- |
| STRING | string |
| INT | 安全整数 number |
| FLOAT | 有限 number |
| BOOLEAN | boolean |
| IMAGE / MASK | `{ url: string, mimeType: "image/…" }` |
| VIDEO | `{ url: string, mimeType: "video/…" }` |
| AUDIO | `{ url: string, mimeType: "audio/…" }` |

输出值必须使用具体类型，不能写 `*` 或类型数组；它们仅用于端口的兼容声明。`LATENT`、`MODEL` 等其它端口类型暂未定义传值协议，新增协议时同步扩展 `NodeValueMap` 与 `isNodeOutput`。图片节点未上传时输出为空，刷新时从画布保存的 `data.outputs` 恢复。

### 图片上传与工作区文件

图片节点通过上传按钮选择图片，文件保存到当前工作区的 `assets/<nodeId>/<随机文件名>.<扩展名>`（目录名为 `assets`）。替换图片使用新文件名，保留旧文件，避免影响复制节点的已有引用。图片输出为 `{ dataType: "IMAGE", value: { url: "assets/...", mimeType: "image/..." } }`；`url` 是工作区相对路径，不是可直接放入 `<img src>` 的地址。

在节点 `setup` 中取得 `useNode()` 返回的 `files`，无需自行注入或请求接口：

```ts
import { useNode } from "@toonflow/nodes-scaffold/runtime";

const { files } = useNode();
const path = await files.uploadFile(file); // 以唯一文件名仅新建写入当前节点目录，目录随写入创建
const workspaceFiles = files.getWorkspaceFiles();
const bytes = await workspaceFiles.read(path);
```

`getWorkspaceFiles()` 返回宿主的完整文件方法：`list`、`read`、`readText`、`readJson`、`write`、`writeJson`、`rename`、`remove`、`mkdir`。每次调用绑定当时的工作目录，多步操作复用同一个返回值；`uploadFile` 内部也只取得一次，避免上传中切换项目导致文件写到另一目录。文件类型和大小校验由具体节点负责。`uploadFile`（`uploadNodeFile`）不预先建目录，`assets/<nodeId>` 由宿主的仅新建写入在空间检查通过后、落盘前创建：被 `413` 或其他检查拒绝时不留空目录，落盘本身失败（磁盘写满等）或上传成功后节点被取消时，目录可能留下，宿主不回滚删除；插件自己写新文件（`write(path, content, true)`）同样不用先建上级目录，覆盖写入仍要求上级目录已存在。

静态站点宿主通过可选的 `mediaSnapshot(path, signal)` 返回当前文件的 `File` 快照。媒体详情用同一份快照读取大小和解码尺寸、时长。单文件 HTML 版复用节点已持有的 Blob 地址。

画布通过 Vue `provide("workspaceFiles", factory)` 提供宿主文件能力，脚手架负责注入，不打包 Axios 或 Pinia。宿主通过可选的 `acquireUrl(path, mimeType)` 共享相同工作区文件的读取与 Blob URL，返回 `{ url: Promise<string>, release() }`；最后一个使用者释放后撤销 URL，文件写入、改名或删除后使缓存失效。画布 JSON 只持久化相对路径与 MIME 类型。

`files.useFileUrl(media, onError)` 在 `setup` 中接收 `{ url, mimeType }` 的 ref、computed 或 getter，返回可绑定到图片、音视频 `src` 的 URL ref。它在节点首次靠近视口后读取文件，忽略过期请求，并在替换或卸载时释放资源引用；旧宿主未提供 `acquireUrl` 时仍使用普通读取。错误交给 `onError` 处理。图片节点只需 `const previewUrl = files.useFileUrl(image, error => showError(error, "图片读取失败"))`。

媒体详情可通过宿主的 `mediaSnapshot(path, signal)` 读取浏览器文件快照，服务端宿主可选提供 `mediaReadUrl(path, options)` 取得指定版本、摘要或分段探测的地址。`imageSize(path, true, signal)` 要求只读文件头，浏览器工作区不支持时拒绝。分段响应可附带 `totalSize`、`modified` 和 `etag`，用于排除版本冲突。

画布上的媒体按需读取：宿主可选提供 `thumbnailUrl(path, size)`，返回最长边不超过 `size` 的缩略图地址（视频为封面帧），缩略图由宿主保存在原文件所在目录；可选提供 `imageSize(path)`，返回图片的像素尺寸。`useZoomLevel()` 返回 `{ level, nearby, zooming }`：`level` 是画布停下来时的缩放（已乘设备像素比），`nearby` 是那时视口附近的节点数，`zooming` 表示画布正在缩放；同一画布的所有节点（包括不同插件的）共用一个监听，视口停下约 0.2 秒后才更新（设备像素比变了也一样，例如窗口拖到另一块屏幕、改了系统或浏览器的缩放），连续放大缩小的过程中节点不换缩略图、不读文件，由已有的画面拉伸显示。节点骨架通过 `provide("nodeVisible")` 告诉节点内容自己是否在视口附近，缩放过程中这个值同样不变，停下后和 `level` 一起更新。显示图片、视频的节点用 `@toonflow/node-shared/mediaThumbnail`：`useMediaThumbnail(file)` 按节点在屏幕上的大小取刚好够用的一档缩略图，放大到最大一档也不够时仍用最大一档；视口附近的节点很多时整体少用高档位（几百张高档位的图同时显示会超出浏览器的图片解码缓存，画面会停住），视口外的节点不换档；返回的 `coarse` 表示现在用的这一档不够清晰；`useMediaSize(file)` 把媒体的像素尺寸记在 `node.data.mediaSize`（随画布保存），节点一挂载就按最终大小排版并显示分辨率，图片的尺寸向宿主查询，视频的尺寸在第一次加载后由 `mediaNodePreview` 的 `size` 事件报告给 `remember`。原图和视频本身只在需要时读取：节点在视口附近且没有缩略图可用（读不到、宿主不提供）、缩略图不够清晰而指针移到了这个节点上、选中、编辑、指针移到视频上或挂到文档时，不再需要就放掉；缩略图不够清晰时不为视口里的每个节点都读一份原文件；只为读尺寸、截封面而加载视频要经 `acquireMediaLoad()` 排队，同时最多两个；视频用完就放掉、回到封面，用户亲手播放、暂停、定位或全屏过的才保留，指针悬停自动播放的不算。节点里可滚动的内容在画布上平时不要可滚动：像素比达到 1.5 时浏览器给每个可滚动区域单独建合成层，同屏的可滚动区域一多，平移缩放每帧光安排图层就要几十毫秒。文本节点的做法：正文预览只在指针停在节点上、选中或节点里有焦点时 `overflow: auto`，其余时候 `overflow: hidden`，并用 `scrollbar-gutter: stable` 预留滚动条的位置，切换时排版不变。

在节点 `setup` 中使用工具集读取指定 target：

```ts
import { computed } from "vue";
import { useNode, useNodeInputs } from "@toonflow/nodes-scaffold/runtime";

const { id } = useNode();
const { getTargetSources, getTargetValues } = useNodeInputs();
const sources = computed(() => getTargetSources(id, "in"));
// 每项为 { node, handle }：上游节点对象、与该输入连接的 source 端口。
const inputValues = computed(() => getTargetValues(id, "in"));
// 也可传其它目标节点 ID：getTargetValues("otherNodeId", "imageInput")。
// 每项为 { source, sourceHandle, dataType, value }。
```

一个输入可连接多个 source，因此返回数组，按画布连线顺序排列。断开的、端口不存在的、类型不兼容的连接不返回结果；尚未输出的连接仍保留来源和端口声明的 `dataType`，`value` 为 `undefined`，参考列表显示类型图标。合法的 `0`、`false`、空字符串会保留。读取内容或发起生成前须检查 `value`，不能把空引用作为附件发送。输出结构或输出类型不符合 source 声明时抛出错误。放入 `computed` 后，连线、端口及输出值变化会自动更新读取结果。工具只读取当前值，不执行上游节点或请求媒体文件。

`getTargetSources` 按连线顺序返回该 target handle 的来源，不要求上游已有输出。缺失节点、端口、方向错误或端口类型不兼容的连接不会返回；同一上游不同端口分别保留。只查询连接时使用它，需要实际输出值时使用 `getTargetValues`。

纯函数 `getTargetSources(targetId, targetHandleId, nodes, edges)` 和 `getTargetValues(targetId, targetHandleId, nodes, edges)` 也从 `@toonflow/nodes-scaffold/runtime` 导出，可在已有画布数据的逻辑中直接使用。

### 节点事件

在节点组件的 `setup` 中取得 `useNode()` 返回的 `nodeEvent`，也可单独调用 `useNodeEvent()`；不传参数默认使用当前节点，`useNodeEvent(nodeId)` 则使用指定节点。统一通过 `nodeEvent.on(name, callback)` 注册，只有事件名和回调两个参数。`input:<handleId>` 监听 target handle 的上游输入，`output:<handleId>` 监听 source handle 的输出，同名的输入、输出端口分别监听；删除处理和连接校验使用前文的 `delete`、`canConnect` 事件。`useNodeInputs()` 保留即时读取工具，不负责事件注册。

`save` 回调应等待节点文件写入完成；抛错会阻止当前切换或刷新。普通保存不传参数，强制刷新时传入 `"reload"`，生成或导出尚未结束的节点可据此拒绝卸载，避免新实例读到未完成的内容。

```ts
import { useNode, useNodeEvent } from "@toonflow/nodes-scaffold/runtime";

const { nodeEvent } = useNode();
const stopInput = nodeEvent.on("input:in", values => {
  // values: NodeInputValue[]，每项包含 source、sourceHandle、dataType、value。
});
const stopOutput = nodeEvent.on("output:text", output => {
  // output: NodeOutput | undefined，包含 dataType、value。
});

useNodeEvent("otherNodeId").on("output:text", output => {
  // 监听其它节点的指定输出端口。
});
// 需要提前停止时调用 stopInput() / stopOutput()。
```

输入、输出监听注册后立即回调当前值；此后输入随连线、端口和上游输出变化而通知，输出随端口及输出值变化而通知，包含媒体对象内的 URL 等嵌套字段。输入无有效值时为 `[]`，输出不存在时为 `undefined`；删除节点、移除端口或清空输出也会通知，合法的 `0`、`false`、空字符串会保留。类型校验沿用读取工具，非法输出会抛错。

输入、输出监听使用共享 Vue 的深度 `watch`，同一轮同步修改按 Vue 调度合并，不执行上游节点；不要在回调里无条件修改正在监听的输出，以免循环触发。所有 `on` 注册均返回取消函数，在 `setup` 中同步注册会随组件作用域销毁自动清理，也可提前调用返回的函数取消。

## 构建和加载

在仓库根目录运行：

```powershell
bun install
bun run dev:plugins
bun run dev
```

只构建或监听一个节点：

```powershell
bun run --filter '@toonflow/node-image' build
bun run --filter '@toonflow/node-image' dev
```

节点监听命令与根目录 `bun run dev` 分别在两个终端运行；修改源码后刷新宿主页面。默认构建只输出到根目录 `build/nodes`；`dev:plugins` 设置 `NODE_ENV=dev`，节点监听或 Vite `--mode development` 也会同步当前节点到 `data/nodes`。同步先写临时文件，再替换正式文件，避免服务读取到未写完的脚本；同步失败会报告构建错误。

单包构建不清空这两个目录，避免删掉其它节点的产物。根目录 `bun run build:nodes` 先清空 `build/nodes` 再构建全部节点，不改动 `data/nodes`。已安装但不再需要的节点通过设置页卸载。

server 从 `data/nodes` 提供节点列表 `/api/nodes/get`，并通过 `/api/nodes/files?name=<节点名>` 提供脚本。画布加载对应的 `window.toonflowNodes[节点名]`，汇总已启用插件的槽位按钮，只将可创建的节点注册到 VueFlow。无需配置 `VITE_NODES_URL` 或单独启动产物服务。

已安装列表支持启用、禁用和卸载。禁用状态存为 `data/nodes/<节点名>.disabled` 标记，开发同步不会重置；禁用包仍显示在已安装列表，后端停止提供它的脚本。卸载只删除 `data/nodes` 中对应的 UMD 和状态标记，保留源码及 `build/nodes` 产物；重新安装或开发同步会再次添加该节点。操作后画布添加菜单立即同步，当前画布已有实例和连线保留，刷新页面后仅加载已启用包。

## 新增节点

1. 参考 `packages/nodes/imageNode`，在尚不存在的目录（例如 `packages/nodes/exampleNode`）创建源码与配置，按新节点需求编写内容，修改 `package.json` 的包名，例如 `@toonflow/node-example`，并把 `vite.config.ts` 的节点名改为 `exampleNode`。
2. 修改 `src/index.vue`，在这个子包的 `dependencies` 中声明自己使用的 UI 框架和第三方库。需要 Sass 或其它构建插件时，加入该子包的 `devDependencies`。
3. 根目录运行 `bun install` 和 `bun run dev:plugins`，得到 `build/nodes/exampleNode.umd.js` 并同步到 `data/nodes/exampleNode.umd.js`；启动 `bun run dev` 或刷新已打开的首页即可加载，浏览器导出为 `window.toonflowNodes.exampleNode`。仅生成发布产物使用 `bun run build:nodes`。

节点名必须唯一且使用小驼峰；显式指定名字可避免 Windows 工具链路径大小写变化影响导出名。各包的 Vite 配置只需：

```ts
import { createNodeConfig } from "@toonflow/nodes-scaffold";

export default createNodeConfig({
  name: "exampleNode",
  displayName: "示例节点",
  author: "", // 填写作者名称
  github: "", // 填写作者或项目的 https://github.com/... 地址
}, import.meta.url);
```

`name` 是节点的唯一标识，决定文件名和 VueFlow 注册名；`displayName` 是插件市场显示的名称。`author` 和 `github` 可以留空，市场只显示已填写的信息。

版本由每个节点子包的 `package.json.version` 维护，例如 `"version": "2.0.0"`，发布新版本时修改该字段，无需在 Vite 配置重复填写。构建要求版本为非空字符串，并监听 `package.json` 的变化。

构建会把三个展示字段、`version`、`readme` 和 `configRules` 写入 UMD 第一行的 `/*! toonflowNode:{JSON} */` 注释，无需额外清单文件。server 只解析这段 JSON，不执行节点代码，并通过 `/api/nodes/get` 返回元数据。设置中的已安装列表显示插件名称、版本和作者，名称末尾的小图标用于打开 GitHub；没有元数据的旧 UMD 继续显示节点标识，缺少版本时接口返回空字符串。修改配置或版本并开发同步后，重新打开市场即可刷新。

需要额外 alias、插件等配置时，在该节点的 `vite.config.ts` 中用 Vite 的 `mergeConfig` 合并。保持共享配置中的 UMD 格式、输出目录和所有共享依赖的 external/globals 设置。

宿主也可调用 `createNodeConfig(metadata, configUrl, { outDir, syncToData: false })`，将产物写入指定目录后交给现有安装流程。`outDir` 为绝对路径或相对节点项目的路径；不传选项时保持原构建目录与开发同步行为。显式关闭同步后，即使使用开发模式或监听构建，也不会写入 `data/nodes`。构建只允许一个 UMD 脚本，资源内联，不能依赖额外安装文件。

### 节点插件配置

节点可在 `createNodeConfig` 中声明 `configRules`，类型直接使用 `@form-create/element-ui` 的 `Rule[]`，与工具共用同一套格式和前端 `<form-create>` 渲染。`type`、`field`、`title`、`value`、`props`、`options`、`validate` 等均遵循库的原生规则，不另定义表单格式。规则随插件元数据以 JSON 传输，最多 100 项，不能包含函数或其它非 JSON 值。未声明或为空时隐藏配置按钮；必填字段使用 `validate` 声明：

```ts
export default createNodeConfig({
  name: "exampleNode",
  displayName: "示例节点",
  author: "",
  github: "",
  configRules: [{
    type: "input",
    field: "apiKey",
    title: "API Key",
    props: { type: "password", showPassword: true },
    validate: [{ required: true, whitespace: true, message: "请填写 API Key" }],
  }],
}, import.meta.url);
```

用户在设置的插件市场中打开节点的“配置”表单并保存；缺少必填配置时，配置按钮显示小红点。配置按节点类型保存，同类型的所有节点实例共用，不写入 `node.data` 或画布 JSON。

```ts
const { config } = useNode();
// 在实际执行时读取，保留配置保存后的响应式更新。
const apiKey = computed(() => String(config.value.apiKey ?? ""));
```

`config` 是只读 computed，仅包含当前节点类型自己的配置，不提供全局 settings。宿主通过 Vue `provide("nodeConfig", (nodeType: string) => config)` 提供响应式读取能力；脚手架传入当前节点的完整类型（例如 `remote-exampleNode`）。用户保存后，已有节点会取得新配置；未保存的字段使用 `configRules` 中声明的 `value` 默认值，未提供宿主能力时返回 `{}`。

## HTTP 与 WebSocket 服务

在节点同步 setup 中取得 `const { server } = useNode()`，也可从 `@toonflow/nodes-scaffold/nodeServer` 导入 `useNodeServer()`。`server.get/post/put/patch/delete/head/options(path, handler)` 注册当前实例的 HTTP 路由，`server.ws(path, handler)` 注册 WebSocket；注册本身不联网，在用户操作中调用 `await server.start()` 后取得访问地址。

HTTP 回调接收 `{ request, params, query, signal }`：`request` 为重建的 Web Request，读取 JSON 使用 `await request.json()`，业务参数仍须由插件校验；`params` 包含 `:id` 等路径参数，`query` 为 `URLSearchParams`。返回对象或数组会转为 JSON，字符串为纯文本，`server.html(content)` 为 HTML；也可返回 `Response` 明确设置状态、响应头和内容。无需声明页面或静态文件清单。

WebSocket 回调收到桥接 socket，提供 `id`、`request`、`params`、`query`、`signal`、`send(data)`、`onMessage(callback)`、`onClose(callback)` 和 `close()`。对象消息自动编解码，文本与二进制支持由共同协议处理，`send()` 不代表对端已经完成业务执行。

`server.url`、`status`、`error` 是可响应式读取的只读属性；`stop()` 可主动关闭后再次启动。组件卸载自动销毁服务，后台画布仍保留实例时不关闭。路由和连接不写入节点数据或画布 JSON，每次启动由服务端分配独立服务 ID，相同路径不会在节点间冲突。同一服务重复注册相同方法及路径会报错，路由须在启动前完成注册。

服务通过宿主共享连接转发，回调仍在当前节点前端实例执行。关闭创作页面、服务断线或节点卸载后不能继续处理请求；断线不重放业务请求，重新启动取得新地址。请求和响应正文有 8 MB 上限，WS 单条消息为 1 MB，HTTP 处理超时为 30 秒，不支持无限流式响应。

访问端从 `@toonflow/nodes-scaffold/serverClient` 导入 `createServerClient(serviceUrl)`，也可使用独立的 `@toonflow/plugin-server/client`。客户端绑定完整服务地址，提供 `get/post/put/patch/delete`、`request` 和 `ws`，自动保持路径、凭据与 WS 地址在当前服务范围内。完整通用契约见 `packages/pluginServer/readme.md`。

## 依赖和样式边界

- `vue` 和 `@vue-flow/core` 是节点的 peer dependency，UMD 直接使用宿主提供的 `window.toonflowNodeHost.vue`、`.vueFlow`；节点内不创建 Vue app，`useVueFlow()` 继承所在画布。
- `element-plus` 同样声明为 peer dependency，复用 `window.toonflowNodeHost.elementPlus`。组件从根入口按需导入，例如 `import { ElButton } from "element-plus"`，模板使用 `<el-button>`；不要导入 `element-plus/es/...` 或其 CSS。宿主统一加载 Element Plus 组件与样式，节点产物不重复打包。
- `three` 核心通过 external 复用 `window.toonflowNodeHost.three`，宿主提供完整 API。节点继续声明与宿主一致的 `three` 版本（当前 `0.184.0`），正常使用 `import { WebGLRenderer, Vector3 } from "three"`，无需直接访问全局对象。`three/addons/*`、`three/examples/jsm/*` 扩展仍按需打入节点，扩展内部的 `three` 引用同样复用宿主核心；不要从 `three/src/*` 深层导入核心。节点 UMD 与宿主需要使用配套版本。
- 文本 AI 使用的 Pi SDK 同样通过现有 external 机制复用 `window.toonflowNodeHost.ai`，包含 `runAgentLoop` 和 `createAssistantMessageEventStream`；不在各节点 UMD 中重复打包，不新增运行时或服务。节点 UMD、宿主与后端需要使用配套版本。
- 第三方库直接引用 `@vue/runtime-core` 或 `@vue/runtime-dom` 时，也使用宿主的 Vue 导出。各节点的 Vue/VueFlow 版本必须与宿主兼容；不要引入自行内嵌 Vue 的库或直接导入 Vue 的 `dist` 产物。
- 其它依赖随各节点独立打包；不同节点可以使用不同 UI 框架和第三方库版本，同一个库也可能重复出现在不同 UMD 中。
- 其它 UI 库的组件优先局部 import，所需 CSS 也在节点源码中 import。Vite 的 UMD 模式配合 `cssCodeSplit: true` 将 CSS 注入同一个 JS。需要 provider 的组件库，在节点根组件内包裹它自己的 provider。
- 独立子包提供依赖管理边界，不提供页面样式隔离；全局 CSS、reset 或依赖 `app.use()` 全局安装的库需要单独适配。节点自有样式优先使用 `<style scoped>`。
- 节点的样式表注入到整个页面，写成全局的规则必须限定在节点自己的元素之内，例如 `.promptInput ::highlight(promptSearch)`。不带限定的 `::highlight()` 对页面上每个元素都成立，每次样式计算都要给每个元素多算一遍；同屏几百个节点时，整页样式计算会慢到三四倍，而且每个打包了这段样式的插件各带一份。
