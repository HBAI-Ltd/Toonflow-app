<template>
  <section class="videoQuestion" aria-label="生成商品视频">
    <div v-if="reply || record" class="videoStatus" role="status">
      <span>{{ statusText }}</span>
      <el-button v-if="!busy && !answered && !running.has(callId)" text type="primary" @click="reportResult">回传结果</el-button>
    </div>
    <div v-else class="videoFields">
      <section>
        <h3>视频提示词</h3>
        <div ref="promptEditor" class="promptEditor" tabindex="-1">
          <promptInput v-model="parts" :references="references" ariaLabel="视频提示词" :disabled="busy"
            placeholder="描述商品、场景和镜头，输入 @ 引用商品图" />
        </div>
      </section>
      <section>
        <h3>商品图<span v-if="frameHint">{{ frameHint }}</span></h3>
        <div class="images">
          <div v-for="(image, index) in products" :key="image.id" class="product">
            <img v-if="image.url" :src="image.url" :alt="image.name" :title="image.name"
              @load="image.state = 'ready'" @error="image.state = 'failed'" />
            <span>{{ index + 1 }}</span>
            <button type="button" :aria-label="'移除商品图 ' + (index + 1)" :disabled="busy" @click="removeImage(index)">×</button>
          </div>
          <button v-if="products.length < 64" class="addImage" type="button" :disabled="busy" @click="fileInput?.click()">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M5 12h14M12 5v14" /></svg>
            添加图片
          </button>
          <input ref="fileInput" type="file" accept="image/png,image/jpeg,image/webp" multiple hidden @change="addImages" />
        </div>
      </section>
      <strong>用哪个模型生成商品视频？</strong>
      <div class="parameters">
        <modelPicker kind="video" label="视频模型" :modelValue="choice" :disabled="busy" @change="selectModel" />
        <el-select v-if="durations.length" v-model="duration" aria-label="视频时长" :disabled="busy || durations.length === 1"
          @change="preferred.duration = $event">
          <el-option v-for="seconds in durations" :key="seconds" :value="seconds" :label="seconds + ' 秒'" />
        </el-select>
      </div>
      <p v-if="specHint" role="status">{{ specHint }}</p>
      <p v-if="problem" role="alert">{{ problem }}</p>
      <p v-else>确认后将提示词和所选图片提交给模型，按供应商实际用量计费。</p>
      <footer>
        <el-button :disabled="busy" @click="decline">暂不生成</el-button>
        <el-button type="primary" :disabled="!canSubmit" :loading="busy" @click="submit">确认生成</el-button>
      </footer>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, inject, nextTick, onScopeDispose, ref, shallowRef, watch } from "vue";
import { ElButton, ElMessage, ElMessageBox, ElOption, ElSelect } from "element-plus";
import { usePanel, type PanelModelChoice, type PanelPromptPart, type PanelReplyImage, type PanelToolProps } from "@toonflow/panel-scaffold/runtime";
import { imageFields, matchVideoChoice, selectedVideoModel, videoDurations, videoMode, videoPreferences, type VideoModel } from "./videoInput";
import { videoTasksKey, type VideoRequest } from "./videoTasks";

const props = defineProps<PanelToolProps>();
const { records, running, start, promptEditors } = inject(videoTasksKey)!;
const record = computed(() => records.value.find(item => item.taskId === props.callId));
const { ai, files, components: { modelPicker, promptInput } } = usePanel();
const workspace = files.getWorkspaceFiles();
const directory = files.directory.value!;
const lifetime = new AbortController();
const { signal } = lifetime;
const busy = ref(false);
const answered = ref(false);
const reply = ref("");
const statusText = computed(() => {
  if (reply.value) return reply.value;
  const item = record.value;
  if (!item || running.has(item.taskId)) return "正在生成商品视频…";
  if (item.paths?.length) return "已用 " + item.model + " 生成商品视频，项目文件为 " + item.paths.join("、");
  if (item.pending) return "任务结果尚未确认，请在生成记录中查询原任务，不要重复提交。";
  return "视频生成失败，原因见生成记录。请勿自动重新提交。";
});
const fileInput = ref<HTMLInputElement>();
const promptEditor = ref<HTMLElement>();
const parts = shallowRef<PanelPromptPart[]>([props.prompt]);
const model = shallowRef<VideoModel>();
const choice = shallowRef<PanelModelChoice>();
const preferred = videoPreferences(props.prompt);
const duration = ref<number>();
const modelError = ref("");
const durations = computed(() => model.value && choice.value ? videoDurations(ai, model.value, choice.value) : []);

type Product = PanelReplyImage & {
  id: string;
  state: "loading" | "ready" | "failed";
  url: string;
  file?: File;
  release: () => void;
};
const products = ref<Product[]>([]);
const references = computed(() => products.value.map(({ id, url }, index) => ({
  id, avatar: url, dataType: "IMAGE" as const, name: "商品图 " + (index + 1),
})));
const prompt = computed(() => parts.value.map(part => typeof part === "string" ? part
  : "{{ref " + (products.value.findIndex(item => item.id === part.referenceId) + 1) + "}}").join("").trim());
const specHint = computed(() => {
  if (!model.value || !choice.value) return "";
  const { ratio, size, duration: seconds } = videoPreferences(prompt.value);
  const differences = [];
  if (ratio && choice.value.ratio !== ratio) differences.push(ratio);
  if (size && choice.value.size?.toLowerCase() !== size) differences.push(size);
  if (seconds && duration.value !== seconds) differences.push(seconds + " 秒");
  return differences.length ? "当前规格与提示词中的 " + differences.join("、") + " 不一致，请核对后再确认。" : "";
});
const mode = computed(() => model.value && videoMode(model.value, products.value.length));
const frameHint = computed(() => {
  if (mode.value === "startFrameOptional" && products.value.length === 1) return "用作尾帧";
  if (["startFrameOptional", "endFrameOptional", "startEndRequired"].includes(String(mode.value))) {
    return products.value.length === 2 ? "第一张为首帧，第二张为尾帧" : "用作首帧";
  }
  return "";
});
const problem = computed(() => {
  if (products.value.some(item => item.state === "failed")) return "商品图读取失败，请移除后重新添加";
  if (products.value.length > 64) return "最多提交 64 张商品图，请移除多余图片";
  if (prompt.value.length > 100000) return "提示词不能超过 10 万个字符";
  for (const match of prompt.value.matchAll(/\{\{ref (\d+)\}\}/g)) {
    if (!products.value[Number(match[1]) - 1]) return "提示词引用的商品图不存在，请检查图片编号";
  }
  if (modelError.value) return modelError.value;
  if (!model.value) return "";
  if (model.value.durationResolutionMap?.length && !durations.value.length) return "请重新选择分辨率和画幅";
  if (model.value.mode?.length && !mode.value) {
    if (model.value.mode.every(item => item === "text")) return "该模型只支持文字生成，请移除商品图或更换模型";
    if (model.value.mode.every(item => item === "startEndRequired")) return "该模型需要首尾两张商品图";
    return products.value.length ? "该模型不支持当前图片数量，请调整商品图或更换模型" : "请添加商品图或选择支持纯文字生成的模型";
  }
  return "";
});
const canSubmit = computed(() => !!prompt.value && !!model.value && !busy.value && !problem.value
  && products.value.every(item => item.state === "ready"));

// 仅当前对话中仍在确认的表单可接收提示词，已提交的任务不再占用回填入口。
watch(promptEditor, (editor, _, cleanup) => {
  if (!editor) return;
  promptEditors.add(useHistoryPrompt);
  cleanup(() => promptEditors.delete(useHistoryPrompt));
});

async function useHistoryPrompt(value: string) {
  if (busy.value || !promptEditor.value) {
    ElMessage.warning("当前视频任务正在处理，请稍后重试");
    return;
  }
  const previous = prompt.value;
  if (previous && previous !== value && previous !== props.prompt.trim()) {
    const confirmed = await ElMessageBox.confirm("替换已编辑的提示词？当前商品图和模型设置会保留。", "替换视频提示词", {
      confirmButtonText: "替换", cancelButtonText: "取消",
    }).then(() => true, () => false);
    if (!confirmed || signal.aborted || !promptEditor.value || busy.value || prompt.value !== previous) return;
  }
  // 历史只保存图片序号。用当前商品图的稳定 ID 恢复引用，缺图时保留原文供提交前校验。
  const next: PanelPromptPart[] = [];
  let cursor = 0;
  for (const match of value.matchAll(/\{\{ref (\d+)\}\}/g)) {
    const image = products.value[Number(match[1]) - 1];
    if (!image) continue;
    if (match.index > cursor) next.push(value.slice(cursor, match.index));
    next.push({ referenceId: image.id });
    cursor = match.index + match[0].length;
  }
  if (cursor < value.length) next.push(value.slice(cursor));
  parts.value = next;
  await nextTick();
  promptEditor.value?.scrollIntoView({ block: "nearest" });
  promptEditor.value?.focus({ preventScroll: true });
}

onScopeDispose(() => {
  lifetime.abort();
  for (const image of products.value) image.release();
});

for (const image of props.images) {
  const id = crypto.randomUUID();
  products.value.push({ ...image, id, url: "", state: "loading", release: () => {} });
  const item = products.value.at(-1)!;
  try {
    const lease = workspace.acquireUrl(image.path);
    item.release = () => lease.release();
    void lease.url.then(url => { item.url = url; }, () => { item.state = "failed"; });
  } catch { item.state = "failed"; }
}

function addImages() {
  const input = fileInput.value!;
  const selected = Array.from(input.files ?? []);
  input.value = "";
  if (busy.value || !selected.length) return;
  if (products.value.length + selected.length > 64) return ElMessage.warning("最多添加 64 张商品图");
  const formats: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
  if (selected.some(file => !file.size || file.size > 100 * 1024 * 1024 || !Object.hasOwn(formats, file.type))) {
    return ElMessage.warning("请选择不超过 100 MB 的 JPG、PNG 或 WebP 图片");
  }
  for (const file of selected) {
    const id = crypto.randomUUID();
    const url = URL.createObjectURL(file);
    products.value.push({
      id, file, name: file.name, mimeType: file.type, url, state: "loading",
      path: "assets/products/" + id + "." + formats[file.type], release: () => URL.revokeObjectURL(url),
    });
  }
}

function removeImage(index: number) {
  const [removed] = products.value.splice(index, 1);
  removed!.release();
  parts.value = parts.value.filter(part => typeof part === "string" || part.referenceId !== removed!.id);
}

function applyModel(selected: VideoModel, next: PanelModelChoice) {
  model.value = selected;
  choice.value = next;
  const options = durations.value;
  duration.value = preferred.duration && options.includes(preferred.duration) ? preferred.duration : options[0];
}

async function initializeModel() {
  try {
    const models = await ai.getMediaModels(signal);
    if (signal.aborted || choice.value || reply.value || record.value) return;
    const initial = matchVideoChoice(ai, models, products.value.length, preferred);
    if (initial) applyModel(initial.model, initial.choice);
    else modelError.value = "暂无可用的视频模型，请检查模型配置或访问权限";
  } catch {
    if (!signal.aborted && !choice.value) modelError.value = "读取视频模型失败，请打开模型列表重试";
  }
}
if (!record.value) void initializeModel();

async function selectModel(next: PanelModelChoice) {
  const previous = choice.value;
  const changedModel = previous?.providerId !== next.providerId || previous.modelId !== next.modelId;
  // 换模型时选择器会带上上一模型的可用值，只有用户直接改规格才更新偏好。
  if (!changedModel) {
    if (previous.size !== next.size) preferred.size = next.size?.toLowerCase();
    if (previous.ratio !== next.ratio) preferred.ratio = next.ratio;
  }
  choice.value = next;
  model.value = undefined;
  modelError.value = "";
  try {
    const selected = await selectedVideoModel(ai, next, signal);
    if (choice.value !== next || signal.aborted) return;
    const matched = changedModel && matchVideoChoice(ai, [selected], products.value.length, preferred);
    applyModel(selected, matched ? matched.choice : next);
  } catch (error) {
    if (choice.value === next && !signal.aborted) modelError.value = error instanceof Error ? error.message : "读取模型失败";
  }
}

async function reportResult() {
  if (answered.value || running.has(props.callId)) return;
  busy.value = true;
  try {
    await props.answer(statusText.value.slice(0, 8000));
    answered.value = true;
  } catch (error) {
    if (!signal.aborted) ElMessage.error(error instanceof Error ? error.message : "未能回传工具结果");
  } finally { busy.value = false; }
}

async function decline() {
  if (busy.value) return;
  reply.value = "用户取消了本次视频生成，未提交任务。";
  await reportResult();
}

async function submit() {
  const selected = choice.value;
  if (!selected || !canSubmit.value || record.value || reply.value) return;
  busy.value = true;
  try {
    const current = await selectedVideoModel(ai, selected, signal);
    model.value = current;
    if (problem.value) throw new Error(problem.value);
    if (durations.value.length && !durations.value.includes(duration.value!)) {
      duration.value = durations.value[0];
      throw new Error("模型规格已更新，请重新确认时长");
    }
    const request: VideoRequest = {
      directory, outputDirectory: "assets/generated", providerId: selected.providerId, modelId: selected.modelId,
      resolution: selected.size, ratio: selected.ratio, duration: durations.value.length ? duration.value : undefined,
      prompt: prompt.value, mode: mode.value,
      generateAudio: current.audio === "optional" ? false : current.audio,
      ...imageFields(mode.value, products.value.map(({ path, mimeType }) => ({ path, mimeType }))),
    };
    for (const image of products.value) {
      if (!image.file) continue;
      signal.throwIfAborted();
      await workspace.write(image.path, image.file, true);
      image.file = undefined;
    }
    if (!await ai.confirmMediaCost({ ...request, mediaType: "video" }, signal)) return;
    signal.throwIfAborted();
    // 费用提醒期间对话可能已结束，也可能有其他窗口回答了同一提问。
    await props.claim();
    try {
      signal.throwIfAborted();
      await start(props.callId, request, current.label || current.modelId);
    } catch (error) {
      reply.value = "未能启动视频生成，请检查项目目录和记录写入权限。";
      if (!signal.aborted && error instanceof Error) ElMessage.error(error.message);
    }
    await reportResult();
  } catch (error) {
    if (!signal.aborted) ElMessage.error(error instanceof Error ? error.message : "提交视频任务失败");
  } finally { busy.value = false; }
}
</script>

<style scoped lang="scss">
.videoQuestion {
  box-sizing: border-box;
  min-width: 0;
  width: 100%;
  padding: 12px;
  margin-block: 8px;
  border-radius: var(--ui-radius-large);
  border: 1px solid var(--el-border-color-lighter);
  background: var(--el-bg-color);
  color: var(--el-text-color-primary);

  .videoStatus { font-size: 13px; line-height: 1.6; overflow-wrap: anywhere; }
  .videoFields {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
    > strong { font-weight: 600; font-size: 14px; }
    footer { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; }
    footer .el-button { margin: 0; }

    h3 {
      margin: 0 0 8px; font-size: 14px; font-weight: 500; color: var(--el-text-color-primary);
      span { margin-inline-start: 10px; font-size: 12px; color: var(--el-text-color-regular); }
    }
    .promptEditor {
      height: clamp(88px, 16dvh, 140px);
      overflow: hidden;
      border: 1px solid var(--el-border-color);
      border-radius: var(--ui-radius);
      &:focus-within { border-color: var(--el-color-primary); }
    }
    .images {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      .product, .addImage { width: 64px; height: 64px; border-radius: var(--ui-radius); background: var(--el-fill-color-light); }
      .product {
        position: relative;
        overflow: hidden;
        img { width: 100%; height: 100%; object-fit: contain; }
        button, span { position: absolute; background: #000a; color: white; border: 0; }
        button { top: 0; right: 0; width: 26px; height: 26px; font-size: 18px; cursor: pointer; border-bottom-left-radius: 8px; }
        span { bottom: 0; left: 0; padding: 1px 5px; font-size: 12px; border-top-right-radius: 5px; }
      }
      .addImage {
        display: grid; justify-items: center; align-content: center; gap: 4px; font-size: 12px;
        color: var(--el-text-color-regular); border: 1px dashed var(--el-border-color); cursor: pointer;
        svg { width: 20px; height: 20px; }
        &:hover { color: var(--el-color-primary); border-color: currentColor; }
      }
    }
    .parameters {
      display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px;
      > .el-select { width: 100%; }
    }
    p {
      margin: 0; font-size: 13px; line-height: 1.6; color: var(--el-text-color-regular);
      &[role="alert"] { color: var(--el-color-danger); }
    }
  }
}
</style>
