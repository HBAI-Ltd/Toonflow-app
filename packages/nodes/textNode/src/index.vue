<template>
  <nodeSkeleton
    v-bind="nodeProps"
    :processing="task"
    :bottomVisible="node.selected && !task"
    :topVisible="node.selected && !task"
    topWidth="max-content"
    :downloadUrl="downloadUrl"
    :downloadName="`${nodeProps.label || '文本'}.${extension}`"
    :bottomWidth="660"
    @fullscreen="fullscreen = true; editing = true">
    <div class="textContent" :class="{ empty: !outputs.text.value.trim(), resized }">
      <el-alert v-if="documentState.error" :title="documentState.error" type="error" :closable="false" showIcon>
        <el-button text size="small" :disabled="generating || textReloading" @click="editing = true">查看并复制当前正文</el-button>
        <el-button text size="small" :disabled="generating" :loading="textReloading" @click="reloadText">重新读取磁盘</el-button>
      </el-alert>
      <div v-if="outputs.text.value.trim() && previewReady" class="textPreview nopan nowheel" aria-label="文本内容">
        <pre v-if="extension !== 'md'" class="subtitlePreview">{{ outputs.text.value }}</pre>
        <markdownPreview v-else :modelValue="outputs.text.value" :files="textReady ? textFiles : undefined" :path="textPath" :active="previewReady" />
      </div>
      <el-button class="editButton nodrag nopan" :icon="IconPencil" :disabled="generating || !textReady" text @dblclick.stop @click.stop="editing = true">编辑</el-button>
    </div>
    <template #bottom>
      <el-card class="promptCard" shadow="never" :bodyStyle="{ padding: '14px 16px 12px' }">
        <teleport :to="promptEditor?.headerTarget || 'body'" :disabled="!promptEditor?.headerTarget">
          <div class="promptHeader" v-if="refList.length">
            <referenceItem
              v-model="refList"
              @preview="setReferencePreview"
              @remove="removeReference" />
          </div>
        </teleport>
        <promptInput ref="promptEditor" v-model="promptModel" v-model:text="prompt" :references="referenceMentions" />
        <teleport :to="promptEditor?.footerTarget || 'body'" :disabled="!promptEditor?.footerTarget">
          <div class="promptFooter">
            <modelSelect :modelValue="selectedModel ? model : ''" :missing="!!model && !selectedModel && modelsLoaded" :empty="!models.length" class="modelSelect" filterable :loading="modelsLoading" :disabled="generating" placeholder="选择模型" aria-label="生成模型" noDataText="请先在设置中添加模型" placement="top-start" @update:modelValue="model = $event" @visibleChange="(visible: boolean) => visible && loadModels()">
              <template v-if="!selectedModel" #prefix><icon-sparkles :size="17" /></template>
              <template #label="{ label }"><modelLabel :label="label" :providerId="selectedModel?.providerId" :modelId="selectedModel?.modelId" :tags="selectedModel?.tags" :icon="selectedModel?.icon" /></template>
              <el-option-group v-for="provider in modelGroups" :key="provider.id" :label="provider.label">
                <el-option v-for="item in provider.models" :key="item.modelId" :label="item.label" :value="getNodeModelKey(item)">
                  <modelLabel :label="item.label" :providerId="item.providerId" :modelId="item.modelId" :tags="item.tags" :icon="item.icon" />
                </el-option>
              </el-option-group>
            </modelSelect>
            <div class="promptActions">
              <el-button class="sendButton" :icon="IconArrowUp" :loading="generating" :disabled="!prompt.trim() || !selectedModel || generating || !textReady" title="生成" aria-label="生成" @click="generateText" />
            </div>
          </div>
        </teleport>
      </el-card>
    </template>
  </nodeSkeleton>
  <el-dialog v-if="editorMounted" v-model="editing" :title="extension === 'md' ? '编辑文本' : '编辑字幕'" width="min(860px, calc(100vw - 32px))" :fullscreen="fullscreen" alignCenter appendToBody @closed="fullscreen = false">
    <div class="textEditor" :class="{ fullscreen }">
      <textarea v-if="extension !== 'md'" v-model="outputs.text.value" class="subtitleEditor" aria-label="编辑字幕原文" :disabled="generating || textReloading" :readonly="!!documentState.error" spellcheck="false" />
      <markdownEditor v-else v-model="outputs.text.value" :files="textReady ? textFiles : undefined" :path="textPath" :active="editing" :disabled="generating || textReloading" :readonly="!!documentState.error" ariaLabel="编辑文本内容" />
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, inject, onMounted, onScopeDispose, ref, watch } from "vue";
import { ElAlert, ElButton, ElCard, ElDialog, ElOption, ElOptionGroup, ElMessage, ElMessageBox } from "element-plus";
import { IconPencil, IconFileText, IconSparkles, IconArrowUp } from "@tabler/icons-vue";
import { getNodeModelIdentity, getNodeModelKey, nodeSkeleton, nodeTools, useNode, useNodeModelSelection, z, type NodeAiModel, type NodeHandle } from "@toonflow/nodes-scaffold/runtime";
import { groupNodeModels } from "@toonflow/node-shared/groupNodeModels";
import modelLabel from "@toonflow/node-shared/modelLabel";
import modelSelect from "@toonflow/node-shared/modelSelect";
import { useNodeReferences } from "@toonflow/node-shared/useNodeReferences";
import { useMediaToolResult } from "@toonflow/node-shared/mediaTools";
import markdownEditor from "./markdownEditor.vue";
import markdownPreview from "./markdownPreview.vue";
import referenceItem from "@toonflow/node-shared/referenceItem";
import promptInput from "@toonflow/node-shared/promptInput";
import { useNodeCollab, useNodeDocumentState, type NodeDocumentContext } from "@toonflow/nodes-scaffold/nodeDocument";

type PromptModel = NonNullable<InstanceType<typeof promptInput>["$props"]["modelValue"]>;

defineOptions({
  inheritAttrs: false,
  icon: IconFileText,
  handles: [
    { id: "in", type: "target", dataType: ["VIDEO", "IMAGE", "STRING", "FILE"], label: "视频、图片、文本、文件输入" },
    { id: "text", type: "source", dataType: "STRING", label: "文本输出" },
  ] satisfies NodeHandle[],
});
const { node, nodeProps, outputs, ai, files, nodeEvent, previewReady } = useNode({
  label: "文本",
  onModelsChanged: () => void loadModels(),
  outputs: { text: { dataType: "STRING", value: "" } },
});
const { refList, referenceMentions, setReferencePreview, removeReference } = useNodeReferences();
const { task } = useMediaToolResult(node.id, "text");
const data = computed(() => node.data as typeof node.data & { prompt?: string; promptModel?: PromptModel; model?: string; textPath?: string; textSnapshot?: string; subtitleFormat?: string });
const extension = computed(() => data.value.subtitleFormat === "srt" || data.value.subtitleFormat === "vtt" ? data.value.subtitleFormat : "md");
const editing = ref(false);
// 编辑弹窗到第一次打开时才创建：每个文本节点都带着它，几百个节点同屏时不必先各建一个。
const editorMounted = ref(false);
watch(editing, value => { if (value) editorMounted.value = true; }, { flush: "sync" });
const fullscreen = ref(false);
const downloadUrl = ref("");
const documentContext = inject<NodeDocumentContext | undefined>("nodeDocument", undefined);
const resized = computed(() => !documentContext?.targets.has(node.id) && typeof node.style === "object" && !!node.style.height);
watch([() => outputs.value.text.value, () => node.selected || !!documentContext?.targets.has(node.id)], ([text, visible], _previous, onCleanup) => {
  downloadUrl.value = "";
  if (!visible || !text.trim()) return;
  const url = URL.createObjectURL(new Blob([text], { type: extension.value === "md" ? "text/markdown;charset=utf-8" : `text/${extension.value};charset=utf-8` }));
  downloadUrl.value = url;
  onCleanup(() => URL.revokeObjectURL(url));
}, { immediate: true });
const prompt = computed({ get: () => data.value.prompt ?? "", set: (value: string) => { data.value.prompt = value; } });
const model = computed({ get: () => data.value.model ?? "", set: (value: string) => { data.value.model = value; } });
const models = ref<NodeAiModel[]>([]);
const modelsLoading = ref(false);
const modelsLoaded = ref(false);
const promptEditor = ref<InstanceType<typeof promptInput>>();
const generating = ref(false);
const selectedModel = useNodeModelSelection(models, model);
const modelGroups = computed(() => groupNodeModels(models.value));
const textReady = ref(false);
const textReloading = ref(false);
const textPath = `assets/${node.id}/content.md`;
// 挂载时就声明正文由节点维护，避免读取文件期间协作快照里的空 outputs 清掉文本端口。
// 新建或复制的正文落盘前仍随画布保存。
Object.defineProperty(outputs.value, "toJSON", { value: () => data.value.textPath === textPath ? {} : { ...outputs.value } });
let textFiles: ReturnType<typeof files.getWorkspaceFiles>;
let textLoading: Promise<void> | undefined;
let textSaving = Promise.resolve();
let textSnapshot: Awaited<ReturnType<typeof textFiles.readTextSnapshot>> | undefined;
let textRevision = 0;
let applyingRemote = false;
const documentState = useNodeDocumentState();
const collab = useNodeCollab();
function saveText(value: string) {
  const revision = ++textRevision;
  documentState.dirty = true;
  textSaving = textSaving.catch(() => {}).then(async () => {
    if (!textSnapshot) throw new Error("文本尚未加载，无法保存");
    const base = textSnapshot.revision;
    textSnapshot.revision = await textFiles.writeTextSnapshot(textPath, value, textSnapshot);
    textSnapshot.text = value;
    collab?.send(node.id, { text: value, revision: textSnapshot.revision, base });
    if (revision === textRevision && outputs.value.text.value === value) {
      documentState.dirty = false;
      documentState.error = "";
    }
  }).catch(error => {
    documentState.error = (error as { response?: { data?: { message?: string } } })?.response?.data?.message
      || (error instanceof Error ? error.message : "文本保存失败");
    throw error;
  });
  return textSaving;
}
nodeEvent.on("save", async (reason) => {
  await textLoading;
  if (!textReady.value) {
    // 未加载成功时编辑、生成和 setText 均不可用，没有可写入的正文，不阻塞画布保存、其他节点生成和本节点删除；
    // 只有加载失败前留下的未保存正文仍须报错，避免被刷新或删除丢弃。
    if (documentState.dirty) throw new Error("文本尚未加载，无法保存");
    return;
  }
  if (reason === "reload" && generating.value) throw new Error("文本正在生成，请完成后再刷新节点");
  // 普通编辑已由 watcher 入队；生成中补存当前片段，不因画布保存重复写未改动的文本。
  if (generating.value) saveText(outputs.value.text.value);
  let pending: Promise<void>;
  do {
    pending = textSaving;
    try { await pending; }
    catch { await saveText(outputs.value.text.value); }
  } while (pending !== textSaving);
  if (reason === "reload" && generating.value) throw new Error("文本正在生成，请完成后再刷新节点");
});
onMounted(() => { if (!task.value) textLoading = loadText(); });
watch(task, (current, previous) => { if (!current && previous && data.value.textPath) textLoading = loadText(true); });
async function loadText(fromDisk = false) {
  textReloading.value = true;
  textReady.value = false;
  try {
    if (!node.id || /[\\/]/.test(node.id) || node.id === "." || node.id === "..") throw new Error("节点 ID 不能作为文件夹名称");
    if (data.value.textPath !== undefined && data.value.textPath !== textPath) throw new Error("文本文件路径无效");
    textFiles = files.getWorkspaceFiles();
    if (data.value.textPath || fromDisk) textSnapshot = await textFiles.readTextSnapshot(textPath);
    const value = fromDisk ? textSnapshot!.text : data.value.textSnapshot !== undefined ? data.value.textSnapshot : textSnapshot?.text ?? outputs.value.text.value;
    if (typeof value !== "string") throw new Error("文本内容无效");
    if (!data.value.textPath && !fromDisk) {
      // 仅新建写入由写入接口在落盘前补建上级目录，被拒绝的写入不会留下空的节点目录。
      await textFiles.write(textPath, value, true).catch((error: { response?: { data?: { data?: { code?: string } } } }) => {
        if (error.response?.data?.data?.code !== "EEXIST") throw error;
      });
      textSnapshot = await textFiles.readTextSnapshot(textPath);
      if (textSnapshot.text !== value) throw new Error("文本文件已被其他编辑器修改，请重新加载节点");
    } else if (textSnapshot && textSnapshot.text !== value) {
      textSnapshot.revision = await textFiles.writeTextSnapshot(textPath, value, textSnapshot);
      textSnapshot.text = value;
    }
    outputs.value.text.value = value;
    data.value.textPath = textPath;
    delete data.value.textSnapshot;
    textSaving = Promise.resolve();
    textReady.value = true;
    documentState.dirty = false;
    documentState.error = "";
  } catch (error) {
    documentState.error = (error as { response?: { data?: { message?: string } } })?.response?.data?.message
      || (error instanceof Error ? error.message : "文本加载失败");
    ElMessage.error(documentState.error);
  } finally { textReloading.value = false; }
}

async function reloadText() {
  if (generating.value || textReloading.value) return;
  const confirmed = await ElMessageBox.confirm("重新读取将用磁盘内容替换当前正文。未保存的修改会被放弃，请先复制需要保留的内容。", "重新读取文本", {
    confirmButtonText: "重新读取", cancelButtonText: "取消", type: "warning", closeOnClickModal: false,
  }).then(() => true, () => false);
  if (!confirmed || generating.value || textReloading.value) return;
  const fromDisk = textReady.value || !!textSnapshot || !!data.value.textPath;
  textReloading.value = true;
  textReady.value = false;
  await textSaving.catch(() => {});
  textLoading = loadText(fromDisk);
  await textLoading;
}

// 多人协同：对方保存正文后发来内容与版本号，这里只更新界面和本地快照，不再写盘。
function receiveText(payload: unknown) {
  const { text, revision, base } = (payload ?? {}) as Record<string, unknown>;
  if (typeof text !== "string" || typeof revision !== "string" || typeof base !== "string") return;
  syncText({ text, revision, base });
}
function syncText(update?: { text: string; revision: string; base: string }) {
  if (documentState.dirty) {
    // 本地写入可能已落盘、响应还没到。等它成功后再核对对方的版本，失败的写入仍由保存事件重试。
    void textSaving.then(() => { if (!documentState.dirty) syncText(update); }, () => {});
    return;
  }
  textSaving = textSaving.catch(() => {}).then(async () => {
    await textLoading;
    // 出错时保留本地内容供复制；生成中由生成结束时的保存校验版本。
    if (!textReady.value || generating.value || documentState.error || !textSnapshot || textSnapshot.revision === update?.revision) return;
    // 版本接不上（漏收或本人已写过）时以磁盘为准。
    const snapshot = textSnapshot;
    const next = update && snapshot.revision === update.base ? update : await textFiles.readTextSnapshot(textPath);
    // 本地有未保存的修改时不覆盖，交给本人保存时的版本校验提示冲突。
    if (textSnapshot !== snapshot || !textReady.value || generating.value || documentState.dirty || outputs.value.text.value !== snapshot.text || next.revision === snapshot.revision) return;
    textSnapshot.text = next.text;
    textSnapshot.revision = next.revision;
    applyingRemote = true;
    try { outputs.value.text.value = next.text; }
    finally { applyingRemote = false; }
  }).catch(() => {
    // 读取磁盘失败时保留本地内容；之后本人保存仍按版本校验，不会覆盖对方。
  });
}
if (collab) {
  onScopeDispose(collab.on(node.id, receiveText));
  onScopeDispose(collab.onReconnect(() => {
    if (generating.value || task.value) return;
    if (!textReady.value && !textReloading.value && !documentState.dirty) {
      textLoading = loadText();
      return;
    }
    if (!documentState.dirty) return syncText();
    void nodeEvent.emit("save").catch(error => ElMessage.error(error instanceof Error ? error.message : "文本保存失败"));
  }));
}

watch(() => outputs.value.text.value, async (value) => {
  if (!textReady.value || applyingRemote) return;
  documentState.dirty = true;
  if (generating.value) return;
  try { await saveText(value); }
  catch (error) { ElMessage.error(error instanceof Error ? error.message : "文本保存失败"); }
}, { flush: "sync" });
nodeEvent.on("copy", async () => {
  await textLoading;
  if (!textReady.value) throw new Error("文本尚未加载");
  return { textPath: undefined, textSnapshot: outputs.value.text.value };
});

onMounted(() => { if (!task.value) void loadModels(); });

async function loadModels() {
  if (modelsLoading.value) return;
  modelsLoading.value = true;
  try {
    models.value = await ai.getModels();
    modelsLoaded.value = true;
    if (!model.value) {
      const first = modelGroups.value[0]?.models[0];
      model.value = first ? getNodeModelKey(first) : "";
    }
  } catch (error) {
    if (error instanceof Error && error.name !== "AbortError") ElMessage.error(error.message);
  } finally {
    modelsLoading.value = false;
  }
}

async function generateText() {
  const choice = selectedModel.value;
  if (!textReady.value || generating.value || !choice || !prompt.value.trim()) return;
  generating.value = true;
  let text = "";
  try {
    if (refList.value.some(item => item.value === undefined)) throw new Error("引用节点暂无内容，请先补充引用内容");
    const references = refList.value
      .filter(item => item.value !== undefined && (item.dataType === "STRING" || item.dataType === "IMAGE" || item.dataType === "VIDEO" || item.dataType === "FILE"))
      .map(item => item.dataType === "STRING" ? { dataType: item.dataType, value: item.value } : { dataType: item.dataType, value: { ...item.value } });
    const input = { ...getNodeModelIdentity(choice), prompt: prompt.value.trim(), references };
    const directory = references.some(item => item.dataType !== "STRING") ? (await textFiles.list()).directory : undefined;
    const result = await ai.generate({
      ...input,
      directory,
      onEvent(event) {
        if (event.type === "text") outputs.value.text.value = text += event.delta;
      },
    });
    outputs.value.text.value = result.text;
  } catch (error) {
    if (error instanceof Error && error.name !== "AbortError") ElMessage.error(error.message);
  } finally {
    // 卸载会取消请求并停止 watcher，生成收尾必须自行保存已收到的正文。
    try { await saveText(outputs.value.text.value); }
    catch (error) { ElMessage.error(error instanceof Error ? error.message : "文本保存失败"); }
    generating.value = false;
  }
}
const promptModel = computed({ get: () => data.value.promptModel ?? [], set: (value: PromptModel) => { data.value.promptModel = value; } });

nodeTools.register({
  name: "setText",
  description: "修改此节点的文本输出",
  parameters: z.strictObject({ text: z.string() }),
  async execute({ text }) {
    if (!textReady.value) throw new Error("文本尚未加载");
    if (generating.value) throw new Error("文本生成中，请稍后修改");
    if (outputs.value.text.value === text) await saveText(text);
    else { outputs.value.text.value = text; await textSaving; }
    return { text };
  },
});
</script>

<style lang="scss" scoped>
.textEditor {
  height: min(560px, calc(100dvh - var(--titleBarHeight, 0px) - 144px));
  min-height: 0;
  .subtitleEditor {
    width: 100%; height: 100%; box-sizing: border-box; padding: 12px; resize: none;
    color: var(--el-text-color-primary); background: var(--el-bg-color); border: 1px solid var(--el-border-color);
    font: 14px/1.8 var(--el-font-family); font-variant-numeric: tabular-nums;
  }

  &.fullscreen {
    height: calc(100dvh - var(--titleBarHeight, 0px) - 112px);
  }
}

.textContent {
  min-height: 110px;

  // 读写失败的提示占满正文宽度，按钮文字可以折行：否则最长的按钮把提示撑得比节点宽，说明和按钮被节点边缘裁掉。
  > .el-alert {
    flex: 1 0 100%;
    box-sizing: border-box;
    :deep(.el-alert__content) { min-width: 0; }
    :deep(.el-button) { height: auto; margin-left: 0; white-space: normal; text-align: left; }
  }

  &.resized {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;

    .textPreview {
      flex: 1;
      min-height: 0;
      max-height: none;
    }

    .editButton { flex-shrink: 0; }
  }

  &.empty {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;

    .editButton {
      margin: 0;
    }
  }

  .textPreview {
    min-height: 110px;
    max-height: 240px;
    overflow: auto;
    // 预留滚动条的位置：下面切换能不能滚动时，排版不变。
    scrollbar-gutter: stable;
    overflow-wrap: anywhere;
    user-select: none;
    .subtitlePreview { margin: 0; font: inherit; white-space: pre-wrap; font-variant-numeric: tabular-nums; }

    // 画布上的正文只在指针停在节点上、选中或节点里有焦点时才能滚动：像素比达到 1.5 时浏览器给每个可滚动区域单独建合成层，
    // 同屏文本节点一多，平移缩放每帧光安排图层就要几十毫秒。挂到文档里的节点不在画布节点里，照常滚动。
    .vue-flow__node:not(:hover, .selected, :focus-within) & { overflow: hidden; }
  }

  .editButton {
    display: flex;
    margin-left: auto;
  }
}

.promptHeader {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.promptFooter {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;

  .modelSelect {
    width: 190px;
    min-width: 0;

    &:deep(.el-select__wrapper) {
      gap: 6px;
      padding: 0;
      box-shadow: none;
      background: transparent;
    }
  }

  .promptActions {
    display: flex;
    align-items: center;
    gap: 12px;

    .toolButton {
      width: 28px;
      height: 28px;
      padding: 0;
    }

    .generationCount {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: var(--el-text-color-secondary);
      font-size: 12px;
    }

    .sendButton {
      width: 32px;
      height: 32px;
      margin: 0;
      padding: 0;
      --el-button-bg-color: var(--el-text-color-primary);
      --el-button-border-color: transparent;
      --el-button-text-color: var(--el-bg-color);
      --el-button-hover-bg-color: var(--el-text-color-regular);
      --el-button-hover-border-color: transparent;
      --el-button-hover-text-color: var(--el-bg-color);
    }
  }
}
</style>
