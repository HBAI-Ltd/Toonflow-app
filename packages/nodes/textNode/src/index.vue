<template>
  <nodeSkeleton
    v-bind="nodeProps"
    :processing="task"
    :bottomVisible="node.selected && !task"
    :topVisible="node.selected && !task"
    :slotDisabled="generating || textReloading"
    topWidth="max-content"
    :downloadUrl="downloadUrl"
    :downloadName="`${nodeProps.label || '文本'}.${extension}`"
    :bottomWidth="660"
    @fullscreen="fullscreen = true; editing = true">
    <div class="textContent" :class="{ empty: !previewText.trim(), resized }">
      <el-alert v-if="documentState.error" :title="documentState.error" type="error" :closable="false" showIcon>
        <el-button v-if="retryable && documentState.dirty" text size="small" :disabled="generating || textReloading" :loading="retrying" @click="retrySave">重试保存</el-button>
        <el-button text size="small" :disabled="generating || textReloading" @click="editing = true">查看并复制当前正文</el-button>
        <el-button text size="small" :disabled="generating || retrying" :loading="textReloading" @click="reloadText">重新读取磁盘</el-button>
      </el-alert>
      <div v-if="previewText.trim() && previewReady" class="textPreview nopan nowheel" aria-label="文本内容">
        <pre v-if="extension !== 'md'" class="subtitlePreview">{{ previewText }}</pre>
        <markdownPreview v-else :modelValue="previewText" :files="textReady ? textFiles : undefined" :path="textPath" :active="previewReady" />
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
              <el-button class="sendButton" :icon="IconArrowUp" :loading="generating" :disabled="!prompt.trim() || !selectedModel || generating || !textReady || !!documentState.error" title="生成" aria-label="生成" @click="generateText" />
            </div>
          </div>
        </teleport>
      </el-card>
    </template>
  </nodeSkeleton>
  <el-dialog v-if="editorMounted" v-model="editing" :title="extension === 'md' ? '编辑文本' : '编辑字幕'" width="min(860px, calc(100vw - 32px))" :fullscreen="fullscreen" alignCenter appendToBody @closed="fullscreen = false">
    <div class="textEditor" :class="{ fullscreen }" @compositionstart.capture="setComposing(true)" @compositionend="setComposing(false)" @focusout="setComposing(false)">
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
import { useNodeCollab, useNodeDocumentState, useNodePersistence, type NodeDocumentContext } from "@toonflow/nodes-scaffold/nodeDocument";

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
const streaming = ref("");
const previewText = computed(() => streaming.value || outputs.value.text.value);
const selectedModel = useNodeModelSelection(models, model);
const modelGroups = computed(() => groupNodeModels(models.value));
const textReady = ref(false);
const textReloading = ref(false);
const retryable = ref(false);
const retrying = ref(false);
const textPath = `assets/${node.id}/content.md`;
// 挂载时就声明正文由节点维护，避免读取文件期间协作快照里的空 outputs 清掉文本端口。
// 新建或复制的正文落盘前仍随画布保存。
Object.defineProperty(outputs.value, "toJSON", { value: () => data.value.textPath === textPath ? {} : { ...outputs.value } });
let textFiles: ReturnType<typeof files.getWorkspaceFiles>;
let textLoading: Promise<void> | undefined;
let textSaving = Promise.resolve();
let textSnapshot: Awaited<ReturnType<typeof textFiles.readTextSnapshot>> | undefined;
let queuedText: string | undefined;
// 断线重试同一正文时仍要知道它已有独立存档。任何手工输入立即解除关联。
let generatedPath: string | undefined;
let applyingRemote = false;
const documentState = useNodeDocumentState(() => outputs.value.text.value);
const collab = useNodeCollab();
const persistence = useNodePersistence();
const remoteNode = collab?.isRemoteNode?.(node.id) === true;
function displaySavedText(text: string) {
  applyingRemote = true;
  try { outputs.value.text.value = text; }
  finally { applyingRemote = false; }
}
function saveText(value: string) {
  documentState.dirty = true;
  // 已发出的请求保留原修订号和操作号。后续输入只保留最新全文，等待者共享这次落盘结果。
  const queued = queuedText !== undefined;
  queuedText = value;
  if (queued) return textSaving;
  textSaving = textSaving.catch(() => {}).then(async () => {
    const text = queuedText!;
    queuedText = undefined;
    if (!textSnapshot) throw new Error("文本尚未加载，无法保存");
    const base = textSnapshot.revision;
    try {
      textSnapshot.revision = await textFiles.writeTextSnapshot(textPath, text, textSnapshot);
      textSnapshot.text = text;
    } catch (error) {
      // 两人提交相同正文，或上次写入成功却丢了回执。仅在磁盘正文和编码都一致时接受当前版本。
      if ((error as { response?: { data?: { data?: { code?: string } } } }).response?.data?.data?.code !== "ESTALE") throw error;
      const disk = await textFiles.readTextSnapshot(textPath);
      if (disk.identity !== textSnapshot.identity) throw error;
      if (disk.text !== text || disk.encoding !== textSnapshot.encoding) {
        // 只有已经按请求独立存档的生成结果可以让位。手工输入及其排队中的修改仍保留原稿。
        if (!generatedPath || queuedText || composing || outputs.value.text.value !== text) throw error;
        textSnapshot = disk;
        displaySavedText(disk.text);
        documentState.dirty = false;
        documentState.error = "";
        ElMessage.warning(`正文已变化，生成结果已单独保存在 ${generatedPath}`);
        generatedPath = undefined;
        return;
      }
      textSnapshot = disk;
    }
    collab?.send(node.id, { text, revision: textSnapshot.revision, identity: textSnapshot.identity, base });
    if (queuedText === undefined && outputs.value.text.value === text) {
      generatedPath = undefined;
      documentState.dirty = false;
      documentState.error = "";
    }
  }).catch(error => {
    const response = (error as { response?: { status?: number; data?: { data?: { code?: string } } } }).response;
    retryable.value = !response || response.data?.data?.code === "EBUSY" || [502, 503, 504].includes(response.status ?? 0);
    documentState.error = (error as { response?: { data?: { message?: string } } })?.response?.data?.message
      || (error instanceof Error ? error.message : "文本保存失败");
    throw error;
  });
  return textSaving;
}
async function retrySave() {
  if (!textReady.value || !documentState.dirty || !retryable.value || retrying.value || textReloading.value || generating.value) return;
  retrying.value = true;
  try { await nodeEvent.emit("save"); }
  catch (error) { ElMessage.error(error instanceof Error ? error.message : "文本保存失败"); }
  finally { retrying.value = false; }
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
  // 多租户流式片段只用于预览，普通画布保存也不能把它当作完整正文。
  if (generating.value && !collab?.sharedProject && documentState.dirty) saveText(outputs.value.text.value);
  let pending: Promise<void>;
  do {
    pending = textSaving;
    try { await pending; }
    catch (error) {
      if (!retryable.value) throw error;
      await saveText(outputs.value.text.value);
    }
  } while (pending !== textSaving);
  if (reason === "reload" && generating.value) throw new Error("文本正在生成，请完成后再刷新节点");
});
onMounted(() => {
  if (task.value) return;
  if (collab && !data.value.textPath) documentState.initializing = true;
  if (!remoteNode || data.value.textPath) {
    textLoading = loadText();
    return;
  }
  // 新建、复制节点的消息可能先于正文到达。接收方等创建者发布路径，不能抢建空文件。
  // ACT: 5 秒未收到路径时只补读一次；若写入更慢，收到路径后仍可恢复。
  const timer = setTimeout(() => { if (!textReady.value && !textReloading.value) textLoading = loadText(); }, 5000);
  onScopeDispose(() => clearTimeout(timer));
  watch(() => data.value.textPath, async path => {
    if (!path) return;
    clearTimeout(timer);
    // 创建方已确认路径，画布可以保存，接收方读取正文无需阻塞它。
    documentState.initializing = false;
    await textLoading;
    if (!textReady.value && !documentState.dirty) textLoading = loadText();
  }, { once: true });
});
watch(task, (current, previous) => { if (!current && previous && data.value.textPath) textLoading = loadText(); });
function showReadError(error: unknown) {
  textReady.value = false;
  documentState.error = (error as { response?: { data?: { message?: string } } })?.response?.data?.message
    || (error instanceof Error ? error.message : "文本加载失败");
  ElMessage.error(documentState.error);
}
async function loadText(discardDraft = false) {
  textReloading.value = true;
  textReady.value = false;
  try {
    if (!node.id || /[\\/]/.test(node.id) || node.id === "." || node.id === "..") throw new Error("节点 ID 不能作为文件夹名称");
    if (data.value.textPath !== undefined && data.value.textPath !== textPath) throw new Error("文本文件路径无效");
    textFiles = files.getWorkspaceFiles();
    // 只有本地新建和粘贴才创建文件。附带快照没有修订号，不能拿刚读到的版本覆盖已有正文。
    const create = !remoteNode && !data.value.textPath && !discardDraft;
    const attached = discardDraft ? undefined : data.value.textSnapshot;
    const draft = create && attached === undefined ? outputs.value.text.value : attached;
    if (draft !== undefined) {
      if (typeof draft !== "string") throw new Error("文本内容无效");
      outputs.value.text.value = draft;
    }
    if (create && draft !== undefined) {
      await textFiles.write(textPath, draft, true).catch((error: { response?: { data?: { data?: { code?: string } } } }) => {
        if (error.response?.data?.data?.code !== "EEXIST") throw error;
      });
    }
    textSnapshot = await textFiles.readTextSnapshot(textPath);
    if (draft !== undefined && textSnapshot.text !== draft) {
      throw new Error("画布中的正文与磁盘内容不同，未覆盖磁盘。请先复制当前正文，再重新读取磁盘");
    }
    outputs.value.text.value = textSnapshot.text;
    data.value.textPath = textPath;
    delete data.value.textSnapshot;
    textSaving = Promise.resolve();
    generatedPath = undefined;
    textReady.value = true;
    documentState.dirty = false;
    documentState.error = "";
  } catch (error) {
    showReadError(error);
  } finally {
    documentState.initializing = false;
    textReloading.value = false;
  }
}

async function reloadText() {
  if (generating.value || textReloading.value) return;
  const confirmed = await ElMessageBox.confirm("重新读取将用磁盘内容替换当前正文。未保存的修改会被放弃，请先复制需要保留的内容。", "重新读取文本", {
    confirmButtonText: "重新读取", cancelButtonText: "取消", type: "warning", closeOnClickModal: false,
  }).then(() => true, () => false);
  if (!confirmed || generating.value || textReloading.value) return;
  const fromDisk = remoteNode || textReady.value || !!textSnapshot || !!data.value.textPath;
  textReloading.value = true;
  textReady.value = false;
  await textSaving.catch(() => {});
  textLoading = loadText(fromDisk);
  await textLoading;
}

// 多人协同：对方保存正文后发来内容与版本号，这里只更新界面和本地快照，不再写盘。
function receiveText(payload: unknown) {
  const { text, revision, base, identity } = (payload ?? {}) as Record<string, unknown>;
  if (identity !== textSnapshot?.identity) return;
  if (typeof text !== "string" || typeof revision !== "string" || typeof base !== "string") return;
  if (!textReady.value && !textReloading.value && !documentState.dirty && !task.value) {
    textLoading = loadText();
    return;
  }
  syncText({ text, revision, base });
}
// 输入法组字期间，编辑器里已有未提交的文字。此时替换修订号会让旧文本在组字结束时覆盖对方的正文。
let composing = false;
let syncDeferred = false;
function deferSync() {
  if (!composing && !generating.value) return false;
  syncDeferred = true;
  return true;
}
function setComposing(value: boolean) {
  composing = value;
  if (!composing && syncDeferred) void syncText();
}
function syncText(update?: { text: string; revision: string; base: string }) {
  if (deferSync()) return;
  syncDeferred = false;
  if (documentState.dirty) {
    // 本地写入可能已落盘、响应还没到。等它成功后再核对对方的版本，失败的写入仍由保存事件重试。
    void textSaving.then(() => { if (!documentState.dirty) syncText(update); }, () => {});
    return;
  }
  textSaving = textSaving.catch(() => {}).then(async () => {
    await textLoading;
    if (!textReady.value || deferSync() || documentState.error || !textSnapshot || textSnapshot.revision === update?.revision) return;
    // 版本接不上（漏收或本人已写过）时以磁盘为准。
    const snapshot = textSnapshot;
    const next = update && snapshot.revision === update.base ? update : await textFiles.readTextSnapshot(textPath);
    if ("identity" in next && next.identity !== snapshot.identity) return;
    // 本地有未保存的修改时不覆盖，交给本人保存时的版本校验提示冲突。
    if (textSnapshot !== snapshot || !textReady.value || deferSync() || documentState.dirty || outputs.value.text.value !== snapshot.text || next.revision === snapshot.revision) return;
    textSnapshot.text = next.text;
    textSnapshot.revision = next.revision;
    if ("encoding" in next) textSnapshot.encoding = next.encoding;
    displaySavedText(next.text);
  }).catch(error => {
    // 补读失败保留原文供复制，下一次通知或重连会再次读盘。
    if (textReady.value && !generating.value && !documentState.dirty) showReadError(error);
  });
  return textSaving;
}
if (collab) {
  onScopeDispose(collab.on(node.id, receiveText));
  onScopeDispose(collab.onReconnect(async () => {
    await textLoading;
    if (task.value || deferSync()) return;
    if (!textReady.value) {
      if (!textReloading.value && !documentState.dirty) textLoading = loadText();
      return textLoading;
    }
    if (documentState.dirty) {
      // 在途请求还没有失败标记。等队列完成，只有保存事件认定可重试的错误才补存。
      try { await nodeEvent.emit("save"); }
      catch { return; } // 错误及草稿已保留，不能用磁盘正文覆盖。
    }
    return syncText();
  }));
}

watch(() => outputs.value.text.value, async (value) => {
  if (!textReady.value || applyingRemote) return;
  generatedPath = undefined;
  documentState.dirty = true;
  if (generating.value) return;
  try { await saveText(value); }
  catch (error) { if (value === outputs.value.text.value) ElMessage.error(error instanceof Error ? error.message : "文本保存失败"); }
}, { flush: "sync" });
nodeEvent.on("copy", async () => {
  await textLoading;
  if (!textReady.value && typeof data.value.textSnapshot === "string") return { textPath: undefined, textSnapshot: data.value.textSnapshot };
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
    // 创建方会同步默认模型，接收方异步补写默认值可能把尚无正文路径的旧节点发回去。
    if (!remoteNode && !model.value) {
      const first = modelGroups.value[0]?.models[0];
      if (first) model.value = getNodeModelKey(first);
    }
  } catch (error) {
    if (error instanceof Error && error.name !== "AbortError") ElMessage.error(error.message);
  } finally {
    modelsLoading.value = false;
  }
}

// 服务端只在生成完整结束后写结果文件。刷新、断线和撤销删除只读原请求的文件，不再发起模型调用。
const pendingKey = computed(() => {
  const context = collab?.sharedProject && persistence?.();
  const owner = collab?.peer();
  return context && owner ? JSON.stringify(["toonflow.textGeneration", owner, context.directory, context.canvasPath, node.id]) : "";
});
const pendingSchema = z.object({ requestId: z.uuid(), revision: z.string().regex(/^[a-f0-9]{64}$/), startedAt: z.number() });
type PendingText = z.infer<typeof pendingSchema>;
let disposed = false;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
onScopeDispose(() => { disposed = true; clearTimeout(retryTimer); });

function pendingText(key: string) {
  try { return pendingSchema.safeParse(JSON.parse(sessionStorage.getItem(key) ?? "null")).data; }
  catch { return; }
}

function forgetText(key: string, requestId: string) {
  if (pendingText(key)?.requestId === requestId) sessionStorage.removeItem(key);
}

const resultPath = (requestId: string) => `assets/${node.id}/generated/${requestId}.md`;

async function applyResult(key: string, pending: PendingText, text: string) {
  if (disposed || pendingKey.value !== key) return;
  const path = resultPath(pending.requestId);
  if (text !== outputs.value.text.value) {
    if (!textReady.value || documentState.dirty || composing || textSnapshot?.revision !== pending.revision) {
      ElMessage.warning(`正文已变化，生成结果已单独保存在 ${path}`);
    } else {
      displaySavedText(text);
      generatedPath = path;
      await saveText(text);
    }
  }
  forgetText(key, pending.requestId);
}

async function recoverText() {
  clearTimeout(retryTimer);
  const key = pendingKey.value;
  const pending = key && pendingText(key);
  if (!pending || disposed || !textReady.value || generating.value) return;
  const { requestId, startedAt } = pending;
  const path = resultPath(requestId);
  let text: string;
  try { text = (await textFiles.readTextSnapshot(path)).text; }
  catch (error) {
    if (disposed || pendingText(key)?.requestId !== requestId) return;
    const status = (error as { response?: { status?: number } }).response?.status;
    // ACT: 网关每次尝试最多等待五分钟。超过自动复查窗口后保留原文，不重发请求。
    if ((!status || status === 404 || status === 429 || status >= 500) && Date.now() - startedAt < 360000) {
      retryTimer = setTimeout(recoverText, 3000);
      return;
    }
    forgetText(key, requestId);
    ElMessage.warning(`未能确认生成结果，已保留原文。可在项目中核对 ${path}`);
    return;
  }
  if (pendingText(key)?.requestId !== requestId || generating.value) return;
  try { await applyResult(key, pending, text); }
  catch { /* 保存队列已保留草稿和错误，重新加载后仍按原编号核对。 */ }
}

watch([pendingKey, textReady], ([key, ready]) => { if (key && ready) void recoverText(); }, { flush: "post" });

async function generateText() {
  const choice = selectedModel.value;
  if (!textReady.value || documentState.error || generating.value || !choice || !prompt.value.trim()) return;
  generating.value = true;
  let text = "";
  let pending: PendingText | undefined;
  const key = pendingKey.value;
  try {
    if (refList.value.some(item => item.value === undefined)) throw new Error("引用节点暂无内容，请先补充引用内容");
    const references = refList.value
      .filter(item => item.value !== undefined && (item.dataType === "STRING" || item.dataType === "IMAGE" || item.dataType === "VIDEO" || item.dataType === "FILE"))
      .map(item => item.dataType === "STRING" ? { dataType: item.dataType, value: item.value } : { dataType: item.dataType, value: { ...item.value } });
    const input = { ...getNodeModelIdentity(choice), prompt: prompt.value.trim(), references };
    let directory: string | undefined;
    if (collab?.sharedProject) {
      await textSaving;
      directory = persistence?.()?.directory;
      if (!directory || !key || key !== pendingKey.value || !textSnapshot || documentState.dirty || disposed) throw new Error("正文尚未保存，请稍后重试");
      pending = { requestId: crypto.randomUUID(), revision: textSnapshot.revision, startedAt: Date.now() };
      try { sessionStorage.setItem(key, JSON.stringify(pending)); }
      catch { ElMessage.warning("浏览器无法暂存生成编号，刷新后请在节点目录中查看生成结果"); }
    } else if (references.some(item => item.dataType !== "STRING")) directory = (await textFiles.list()).directory;
    const result = await ai.generate({
      ...input,
      directory,
      textTask: pending && { nodeId: node.id, requestId: pending.requestId, onRejected() {
        if (pending) forgetText(key, pending.requestId);
        pending = undefined;
      } },
      onEvent(event) {
        if (event.type !== "text") return;
        text += event.delta;
        if (pending) streaming.value = text;
        else outputs.value.text.value = text;
      },
    });
    if (pending) {
      await applyResult(key, pending, result.text);
      pending = undefined;
    } else outputs.value.text.value = result.text;
  } catch (error) {
    if (error instanceof Error && error.name !== "AbortError") ElMessage.error(error.message);
  } finally {
    try { if (!collab?.sharedProject && documentState.dirty) await saveText(outputs.value.text.value); }
    catch (error) { ElMessage.error(error instanceof Error ? error.message : "文本保存失败"); }
    streaming.value = "";
    generating.value = false;
    if (pending && !disposed) void recoverText();
    if (syncDeferred) void syncText();
  }
}
const promptModel = computed({ get: () => data.value.promptModel ?? [], set: (value: PromptModel) => { data.value.promptModel = value; } });

nodeTools.register({
  name: "setText",
  description: "修改此节点的文本输出",
  parameters: z.strictObject({ text: z.string(), expectedText: z.string().optional() }),
  async execute({ text, expectedText }, { signal }) {
    await textLoading;
    signal?.throwIfAborted();
    if (!textReady.value) throw new Error("文本尚未加载");
    if (documentState.error) throw new Error(documentState.error);
    if (generating.value || composing) throw new Error("正在生成或输入文本，请稍后修改");
    if (expectedText !== undefined && outputs.value.text.value !== expectedText) throw new Error("文档内容已变化，请重新读取后编辑");
    const before = textSnapshot;
    const canRestore = expectedText !== undefined && before?.text === expectedText && !documentState.dirty;
    generatedPath = undefined;
    displaySavedText(text);
    const pending = saveText(text);
    try { await pending; }
    catch (error) {
      // 搜索替换失败时，只有磁盘仍是原稿且期间没有新输入，才撤回本次替换。写入结果不明时继续保留草稿。
      if (canRestore && textSaving === pending) {
        const disk = await textFiles.readTextSnapshot(textPath).catch(() => undefined);
        if (disk && disk.identity === before.identity && disk.revision === before.revision && disk.text === expectedText
          && textSaving === pending && textSnapshot === before && !composing && !generating.value && outputs.value.text.value === text) {
          displaySavedText(expectedText);
          textSaving = Promise.resolve();
          documentState.dirty = false;
          documentState.error = "";
        }
      }
      throw error;
    }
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
