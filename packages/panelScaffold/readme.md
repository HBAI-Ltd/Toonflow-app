# Home 侧栏面板

每个面板在 `packages/panel/<名称>/` 下独立开发、构建和发布。Home 根据已安装且已启用的面板生成导航，不再扫描源码目录。

## 创建与构建

在仓库根目录执行以下命令。目录名用小驼峰，显示名可省略，默认与目录名相同。命令不会覆盖已有目录。

```sh
bun run create:panel myPanel "我的面板"
bun install
bun run --cwd packages/panel/myPanel typecheck
bun run --cwd packages/panel/myPanel build
```

- `viteConfig.ts` 通过 `createPanelConfig` 声明名称、显示名、作者和 GitHub 地址。名称必须与目录名一致，作者和地址可留空。
- `package.json` 的 `version` 和 `readme.md` 中的插件说明会随产物发布。
- `src/index.vue` 是面板入口，初始内容为空。使用 `<style scoped>` 限定样式范围，不直接引用宿主内部文件。

产物为 `build/panel/myPanel.panel.js`，包括元数据、脚本与样式，最大 20 MB。UMD 通过 `window.toonflowPanels.myPanel` 导出 Vue 组件，Vue 和 Element Plus 由宿主提供。在仓库根目录运行 `bun run build:panel` 可分别构建所有面板。

`bun run --cwd packages/panel/myPanel dev` 持续构建，并将脚本原子写入开发数据目录下的 `panel/`。数据目录默认是仓库的 `data/`，可用 `TOONFLOW_DATA_DIR` 设置绝对路径。修改 `viteConfig.ts` 后需重启构建。

## 面板运行时

在面板或其子组件的同步 `setup` 中调用 `usePanel()`。同一个面板实例共用插件数据。全屏标签可以单独绑定项目目录。根入口只供 Vite 配置使用，组件从 `@toonflow/panel-scaffold/runtime` 导入。

```ts
import { usePanel } from "@toonflow/panel-scaffold/runtime";

const { db, files, ai, components: { conversation } } = usePanel();
```

### 全屏工作区

在面板入口调用 `usePanel().openWorkspace`，让详情组件占满应用顶栏下方的区域。桌面端和浏览器沿用画布的项目标签栏。手机端没有顶栏，宿主在左上角提供返回按钮。

```ts
import { usePanel } from "@toonflow/panel-scaffold/runtime";
import projectDetail from "./projectDetail.vue";
import projectIcon from "./projectIcon.vue";

const { files, openWorkspace } = usePanel();

async function openProject(project: { directory: string; name: string }, event: MouseEvent) {
  const trigger = event.currentTarget as HTMLButtonElement;
  const workspace = await files.bindDirectory(project.directory);
  openWorkspace({
    id: workspace.directory,
    title: project.name,
    workspace,
    icon: projectIcon,
    component: projectDetail,
    props: { project },
    trigger,
  });
}
```

- `id` 在当前面板内标识一个工作区。相同标识和相同目录会复用已有标签。已打开的标签不能换绑目录，也不能在绑定和未绑定之间切换。地址栏只记录临时标签标识。
- 传入 `workspace` 后，详情页的 `usePanel().files` 和共享对话固定使用该项目目录。其他标签或面板入口选择新目录不会影响它。省略 `workspace` 时，详情页继续共用面板入口的目录选择。
- `icon` 可传入插件自带的 Vue 图标组件，顶栏标签和窄窗口的更多菜单共用该图标。建议用带 `viewBox` 的单根 SVG，颜色使用 `currentColor`。省略时显示拼图图标。
- 宿主传入 `props` 和布尔值 `active`。详情组件可以继续调用 `usePanel()`，切到后台时应按 `active` 暂停快捷键等交互。发出 `back` 事件可关闭当前标签并返回面板。可选的 `trigger` 用于恢复焦点。
- 顶栏的首页按钮保留已打开的标签。刷新窗口、停用、卸载或更新插件会释放对应标签。打开工作区不会选择文件目录，也不会写入画布项目列表或 `pluginDB`。
- `await closeWorkspace(id)` 只关闭本面板内相同标识的标签。没有该标签时无需处理。详情组件可通过 `defineExpose({ beforeClose })` 暴露异步函数，关闭标签前等待保存。返回 `false` 时保留标签，此时 `closeWorkspace` 会抛出错误。刷新窗口和卸载插件仍需自行处理。

### 项目卡片

`components.projectLaunchCard` 默认合并新建和打开入口，`create` 事件提供按钮元素。面板在 setup 中调用 `const { draft, selectProject } = useProjectLaunch("project.json")`，传入自己的清单文件名。点击卡片时调用 `await selectProject(trigger)`。选中含清单的目录会返回绑定的工作区，由面板读取并校验清单。没有清单时，`draft` 提供新建弹窗的目录、显示名称和入口元素。取消选择会保留当前草稿，关闭弹窗时清空 `draft`。点击最近项目时传入 `selectProject(trigger, project)`，只打开该项目。

通过 `usePanel().components.projectCard` 复用项目页卡片。传入 `project`（包含 `name`、`directory` 和 `directoryLabel`），可传 `icon` 自定义封面图标和 `disabled` 暂停操作。

- `select` 事件提供卡片入口元素，可以传给 `openWorkspace` 的 `trigger`。
- 宿主负责导出整个项目目录的 ZIP，在本地桌面端提供「打开文件夹」。可传 `beforeExport` 在打包前校验项目，抛出错误会中止导出并显示原因。
- 「移除项目」只触发 `remove`。由面板自行确认并保存列表，保存成功后可调用 `closeWorkspace`。卡片不会删除项目文件或变更普通项目列表。

### 面板数据

宿主按面板名称绑定 `db`，无需选择工作目录。单机版保存在数据目录下的 `pluginDB/panel/{面板名}.json`。多租户版按成员隔离，单网页版保存在当前浏览器的 IndexedDB。

`await db.read()` 返回完整 JSON 对象。未保存时返回 `{}`，首次调用 `await db.write(value)` 才创建文件。面板自行管理字段、默认值和校验。写入替换整个对象，修改部分字段前应先读取并合并。若其他实例在读取后保存了新版本，写入会报冲突，需要重新读取再处理。

接口不接受插件名、账号或路径。关闭面板会使该实例的接口失效。禁用、卸载和重新安装面板都保留已有数据。

### 工作区文件

面板初始没有工作目录。在用户点击时调用 `await files.chooseDirectory()` 打开宿主选择器。选中后返回校验过的目录，取消返回 `null` 并保留原选择。已绑定目录的标签内调用该方法会报错，需要返回面板入口选择其他目录。

新建或重新打开项目时，调用 `const workspace = await files.bindDirectory(directory)` 让宿主重新校验目录。绑定不会改变当前选择。可在打开标签前通过 `workspace.files` 读写项目文件，例如用 `await workspace.files.readJson("project.json")` 读取已有项目。校验失败时应提示用户检查权限或重新选择目录，不能改用上一次选择的目录。

返回的 `PanelDirectory` 包含规范目录 `directory`、显示名称 `directoryLabel` 和固定目录的文件接口 `files`。持久化时只记录目录标识等项目数据。打开标签时将当前面板实例取得的绑定对象原样传给 `openWorkspace`，副本、其他面板的绑定和重新加载前的绑定均无效。

`files.directory.value` 是当前目录。单机版、云端存储、多租户和单网页版的目录含义由宿主决定，请原样传给模型。文件路径统一相对该目录。未选择目录时 `files.getWorkspaceFiles()` 会抛错。跨越 `await` 或安排延迟保存前先取一次文件接口，后续操作始终使用这一份。

```ts
async function updateText(path: string, edit: (text: string) => string) {
  const workspace = files.getWorkspaceFiles();
  const snapshot = await workspace.readTextSnapshot(path);
  return workspace.writeTextSnapshot(path, edit(snapshot.text), snapshot);
}
```

- `list`、`read`、`readText` 和 `readJson` 用于列出目录、读取二进制、文本和 JSON。插件自行校验 JSON 结构。
- `write` 和 `writeJson` 默认允许覆盖，第三个参数传 `true` 只新建且自动创建缺少的父目录。也可以用 `mkdir` 创建目录。修改已有文本时使用上面的快照方法保留编码和检测冲突，冲突时提示用户处理。
- `acquireUrl(path)` 返回媒体地址租约。通过 `await lease.url` 取得地址，预览结束时调用 `lease.release()`。
- `saveAs(path, fileName, signal?)` 保存单个文件。`saveZip([{ path, name }], fileName, signal?)` 按顺序打包，包内使用不重复的单层文件名，当前上限为 512 MB。用户取消系统保存时返回 `false`。
- `writeWav(path, audioBuffer, frameCount)` 将开头指定数量的采样帧写入新的 WAV 文件，保留原件。

### 视频拆镜

先用 `files.getWorkspaceFiles().write(path, file, true, signal)` 导入不超过 `media.maxSourceBytes` 的视频。调用 `usePanel().media.analyzeVideo({ source: path, signal, onProgress })` 获取原片宽高、时长、画面起始偏移和各镜头的起止秒数、缩略图及采样图路径。采样图保存在当前项目独立的素材目录内。播放原片时给镜头时间加上 `sourceVideoOffset`。单网页版在浏览器处理，其他模式由服务端执行。

需要视频参考时调用 `media.clipVideo({ source: path, start: shot.start + sourceVideoOffset, end: shot.end + sourceVideoOffset, signal })`。起止秒数相对于原文件，包含起点，排除终点。返回的 `{ path, mimeType }` 指向项目 `assets/clips/` 中新建的静音 MP4。不足一秒的镜头仅使用本镜头画面放慢到一秒。报价和生成使用同一个片段，重复生成可复用该路径。

合成成片时调用 `media.composeVideo({ clips, signal, onProgress })`。`clips` 按播放顺序传入 1 至 `media.maxComposeClips` 个 `{ path }`，路径必须来自当前项目的 `assets/videos/`。按各片段实际时长拼接，以第一段画幅等比缩放、补边，混合有声和无声片段时补静音。返回的 `{ path, mimeType }` 指向 `assets/exports/` 中新建的 MP4。每段和成片各限 100 MB，输入合计限 500 MB，服务端处理限时 120 秒。

### 工作区显示

使用 `components.videoPlayer` 播放视频，传入 `src`、`label` 和工作区的 `active`。在组件实例上调用 `pause()` 暂停，`getVideoElement()` 可取得当前画面来源用于截图。弹窗关闭时卸载播放器并释放媒体地址。

没有宿主顶栏时，宿主会在工作区左上角提供返回按钮。自带返回按钮的面板可给按钮设置 `display: var(--panelBackDisplay, inline-flex)`，给工具栏设置 `padding-inline-start: var(--panelBackInset, 12px)`，避免重复或遮挡。

### 文本与媒体模型

`usePanel().components.modelPicker` 复用宿主的模型目录和选择控件。传入 `label`、`kind`（`text`、`image` 或 `video`）和当前 `modelValue`。监听 `change` 保存返回的 `providerId`、`modelId`，图像和视频还会返回可用的 `size` 和 `ratio`。视频生成前可用 `ai.getVideoRatios(model.durationResolutionMap, duration, size)` 核对当前时长和分辨率支持的比例。

文本模型按 `reasoningLevels` 列出可选的思考强度。将选择结果中的 `thinkingLevel` 传给 `ai.generate`。默认档省略该字段，显式关闭使用模型支持的 `off`。

图像和视频选择器传入 `resetSizeOnModelChange` 后，切换模型时选择新模型支持的最低分辨率。只调整画幅或重新打开原项目时保留原分辨率。

`usePanel().components.promptInput` 复用视频生成节点的输入框。传入 `ariaLabel` 和 `references`，用 `v-model` 绑定 `PanelPromptPart[]`。文本可含换行，引用以 `{ referenceId }` 保留。素材项包含 `id`、`name` 和 `dataType`，可用 `avatar` 提供预览图。提供 `category` 后，@ 菜单按分类首次出现的顺序分组，未分类项归入「其他」。全部省略时显示平铺列表。面板负责保存正文、提供编辑区高度和释放预览地址。

先用 `ai.getModels()` 或 `ai.getMediaModels()` 读取可用模型。由用户选择后传入对应的 `providerId` 和 `modelId`。纯文本生成可以不选目录，引用文件、生成媒体时使用选定的目录。

用户确认生成后，用 `await ai.confirmMediaCost({ ...request, mediaType: "video" }, signal)` 检查宿主的费用提醒。返回 `false` 或调用失败就停止。确认和提交使用同一份参数，只有返回 `true` 后才调用 `ai.generateVideo(request, signal, { taskId })`。发单前保存任务编号，断线后用 `ai.resumeMedia(directory, taskId, signal)` 查询原任务。

要求每次都确认的面板，可先用 `ai.getMediaPrice(input, signal, true)` 获取报价。无报价时明确提示费用未知。同一工作目录、同一模型的批量任务用 `ai.getMediaPriceTotal(prices)` 显示合计，无法合计时展示原始明细。确认后传入 `ai.confirmMediaCost(inputs, signal, prices)`，请求和报价逐项对应。宿主会核对最新报价，变价时中断，超过提醒金额时按批次提醒。

```ts
async function generateText(providerId: string, modelId: string, prompt: string, signal: AbortSignal) {
  const result = await ai.generate({ providerId, modelId, prompt, directory: files.directory.value, signal });
  return result.text;
}

async function generateImage(providerId: string, modelId: string, prompt: string, signal: AbortSignal) {
  const directory = files.directory.value;
  if (!directory) throw new Error("请先选择工作目录");
  return ai.generateImage({ providerId, modelId, prompt, directory, outputDirectory: "assets/myPanel" }, signal);
}
```

- `ai.generate` 支持 `systemPrompt`、`references`、`tools` 和 `onEvent`。需要流式显示时，在 `onEvent` 中处理 `event.type === "text"` 对应的 `event.delta`。
- 按媒体模型的 `type` 调用 `generateImage`、`generateVideo` 或 `generateAudio`。参考文件和输出目录使用工作区相对路径。返回的每一项包含 `path`、`mimeType` 和 `mediaType`。可用 `getMediaPrice` 询价。
- 面板卸载会中止当前等待。绑定目录的详情页有独立的模型接口，关闭标签时会中止该页的等待。要在重新打开后继续查询媒体任务，提交前保存目录和任务编号，通过第三个参数 `{ taskId }` 发起生成，再用 `ai.resumeMedia(directory, taskId)` 恢复查询或 `ai.cancelMedia(directory, taskId)` 取消。模型参数和事件沿用[节点模型接口](../nodeScaffold/readme.md#ai-模型调用)。

### 共享对话组件

`components.conversation` 是计算属性。选好目录且宿主支持 Agent 时，提供该项目的对话组件，包含历史记录和输入框。未选目录、使用单网页版或多租户缺少对话或模型目录权限时，值为 `undefined`。将它解构到模板顶层，给父容器设置高度。关闭对话会将 `visible` 改为 `false`。

工作区内的固定对话栏可用 `<component v-if="conversation" :is="conversation" :modelValue="active" embedded />` 隐藏关闭按钮和画布引导。将宿主传入的 `active` 绑定到 `modelValue`，切换标签时保留对话实例。

传入 `:panelPresets="presets"` 后，面板对话显示「新建对话」按钮和会话历史。按 `PanelConversationPresets` 提供选择组件 `picker` 和预设清单 `options`。点击「新建对话」才会弹出选择组件。组件接收 `disabled`，选定后发出 `select` 事件并传入预设 ID，宿主此时才创建会话。

每个 `PanelConversationPreset` 的 `id` 以英文字母开头，仅含字母和数字，最长 64 个字符。`title` 是默认对话名，限单行 80 个字符。`instructions` 最多 16000 个字符，作为用户创作指引随会话保存。可用 `icon`、`category` 和 `description` 提供缩略图组件、分类和描述。历史对话和分支按 ID 使用该预设的可选 `tool`，不使用面板统一的 `panelTool`。

可用 `:panelTool="panelTool"` 为主会话提供一个 `PanelConversationTool`。工具名 `name` 以 `panel` 和一个大写字母开头，只能包含英文字母和数字，最长 60 个字符，例如 `panelGenerateProductVideo`。标题 `title` 限单行 80 个字符，工具说明 `description` 最多 2000 个字符。发送消息时只向服务端传递这三个工具字段。工具发起询问后，宿主在工具消息中挂载面板的 `component`，组件可继续使用 `usePanel()` 和父面板提供的依赖。

组件接收 `PanelToolProps`。其中 `callId` 标识本次询问，`prompt` 是工具提交的正文，`images` 仅包含该轮用户消息已保存图片的相对路径 `path`、文件名 `name` 和 `mimeType`。用户确认参数和费用后，先等待 `claim()` 成功再提交任务。用户拒绝时可直接用 `answer(text)` 回复。领取后应在项目中保留本次 `answer` 回调，任务结束后即使组件已卸载，也可以向原会话回传结果。回复失败时应保留任务结果，避免重复提交生成。

```vue
<template>
  <button type="button" @click="selectProject">选择工作目录</button>
  <button v-if="conversation && !visible" type="button" @click="visible = true">打开对话</button>
  <div v-if="conversation" style="height: 70vh">
    <component :is="conversation" v-model="visible" />
  </div>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { ElMessage } from "element-plus";
import { usePanel } from "@toonflow/panel-scaffold/runtime";

const { files, components: { conversation } } = usePanel();
const visible = ref(true);

async function selectProject() {
  try {
    if (await files.chooseDirectory()) visible.value = true;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "无法打开工作目录");
  }
}
</script>
```

## 安装与使用

在「插件市场 → 已安装 → 安装插件」选择生成的 `.panel.js`，保留原文件名。面板与宿主在同一页面执行，仅安装来源可信的脚本。

随应用发布的「电商工作室」和「短剧工作室」是内置面板，首次启动自动安装并启用。应用升级或内置构建发生变化时，随包脚本会覆盖同名面板，即使插件版本号相同或本地版本更高。已禁用的面板保持禁用。卸载内置面板后，同一构建重启不会重装，换包后会自动恢复并启用。

从市场或本地文件单独新装的面板默认禁用，更新已安装的面板会保留启停状态。在「已安装 → 面板」打开开关后，入口会追加到 Home 左侧导航末尾的「拓展」下，点击时加载组件。禁用或卸载会移除入口，已打开该面板的页面会返回首页。

单机版在服务端数据目录的 `panel/` 下保存脚本和状态。多租户由管理员统一管理，成员只能使用已启用的面板。单网页版将本地安装的脚本和状态保存在当前站点的 IndexedDB 中。

旧的聚合包 `@toonflow/panel` 和 `definePanel` 声明已移除。已有源码需要按上述独立包结构调整。
