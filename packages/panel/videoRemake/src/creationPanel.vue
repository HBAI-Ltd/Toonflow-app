<template>
  <remakeComposer v-show="visible" ref="composer" :project="project" :brief="followup ?? brief" :active="active && visible"
    :busy="busy || frozen" :reviewing="reviewing" :disabled="!canPlan || saveError" :selecting="showScope"
    :submitLabel="reviewing ? '调整方案' : '生成改编方案'"
    @files="pick" @preview="emit('preview')" @play="emit('play')" @submit="plan" @change="update" @flush="emit('flush')">
    <template #scope>
      <el-button v-if="project.shots.length" text size="small" :disabled="busy || frozen || reviewing" :aria-expanded="showScope"
        @click="showScope = !showScope">{{ showScope ? "完成选择" : scope.length === project.shots.length ? '全部镜头' : '已选 ' + scope.length + ' 镜' }}
        <studioIcon :name="showScope ? 'back' : 'next'" />
      </el-button>
    </template>
    <section v-if="showScope && !reviewing" class="selection">
      <el-checkbox :modelValue="!!available.length && selected.length === available.length"
        :indeterminate="!!selected.length && selected.length < available.length" :disabled="busy || frozen || !available.length"
        @change="scope = $event ? available.map(item => item.id) : []">全选可用镜头 ({{ selected.length }}/{{ available.length }})</el-checkbox>
      <el-checkbox-group v-model="scope" class="scope" :disabled="busy || frozen" aria-label="参考镜头">
        <el-checkbox v-for="item in project.shots" :key="item.id" :value="item.id" :disabled="!!item.pending && !scope.includes(item.id)">
          <mediaView :path="item.image" label="" />
          <span>镜头 {{ item.index }}</span>
          <span v-if="item.pending">待查询</span>
        </el-checkbox>
      </el-checkbox-group>
    </section>
    <ol v-if="!showScope && (project.history?.length || turns.length)" class="history" aria-label="改编记录">
      <li v-for="(entry, index) in project.history" :key="index">
        <p>{{ entry.request }}</p>
        <span><studioIcon name="check" />{{ modeLabels[entry.mode] }} · 已应用至 {{ entry.shots.length }} 个镜头</span>
      </li>
      <li v-for="(entry, index) in turns" :key="'turn' + index">
        <p>{{ entry.request }}</p>
        <span><studioIcon name="magic" />{{ modeLabels[entry.mode] }} · 本轮调整 {{ entry.shots.length }} 个镜头</span>
      </li>
    </ol>
    <template #hint>
      <template v-if="frozen">按当前镜头设置制作。<el-button link type="primary" @click="emit('preview')">返回整片创作</el-button></template>
      <template v-else-if="busy && status">{{ status }} <el-button link type="primary" @click="emit('stop')">停止</el-button></template>
      <template v-else-if="brief.images.some(item => !item.name.trim())">请填写每张图片的用途。</template>
      <template v-else-if="!project.shots.length">上传参考视频后自动拆镜。</template>
      <template v-else>
        <p v-if="scopeNotice" class="scopeNotice">{{ scopeNotice }}</p>
        {{ costHint }}
      </template>
    </template>
  </remakeComposer>
  <section v-if="reviewing" class="review" aria-label="核对方案">
    <header>
      <h2>改编方案</h2>
      <span>{{ approved.length }} / {{ proposals.length }} 个镜头</span>
      <el-checkbox :modelValue="approved.length === proposals.length" :disabled="busy"
        :indeterminate="!!approved.length && approved.length < proposals.length" @change="selectAll(!!$event)">全选</el-checkbox>
    </header>
    <div ref="changes" class="proposals">
      <p class="note">勾选要应用的修改。已有手动调整的镜头默认不选，历史版本会保留。</p>
      <article v-for="row in proposals" :key="row.draft.id">
        <div class="shot">
          <el-checkbox v-model="row.selected" :disabled="busy">
            <mediaView :path="row.draft.image" label="" />
            <span>镜头 {{ row.draft.index }}</span>
          </el-checkbox>
          <span v-if="row.custom" class="note">已有调整</span>
        </div>
        <div class="changes">
          <div v-for="change in row.changes" :key="change.kind + '/' + change.name" class="diff">
            <mediaView v-if="change.image" :path="change.image" :label="change.name" />
            <div>
              <strong>{{ elementLabels[change.kind] }} · {{ change.name }}</strong>
              <p v-if="change.before" class="note">原设定　{{ change.before }}</p>
              <p>{{ change.after }}</p>
            </div>
          </div>
          <p v-if="row.draft.mode === 'video' && row.draft.targetVideo">使用目标视频提供人物和场景</p>
          <details>
            <summary>查看生成提示词 · {{ row.plan.reference }}</summary>
            <p>{{ row.plan.prompt }}</p>
          </details>
        </div>
      </article>
    </div>
    <footer>
      <el-button text :disabled="busy" @click="discard">返回修改</el-button>
      <el-button :disabled="busy || !approved.length || saveError" @click="apply(false)">仅应用</el-button>
      <el-button type="primary" :disabled="busy || !approved.length || saveError" @click="apply(true)">应用并制作成片</el-button>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, shallowReactive, watch } from "vue";
import { ElButton, ElCheckbox, ElCheckboxGroup, ElMessageBox } from "element-plus";
import { usePanel } from "@toonflow/panel-scaffold/runtime";
import { changed, elementLabels, modeLabels, type ShotElement } from "./elements";
import { generationPlan, reversePrompt, type AnalysisCache } from "./generation";
import { planAdaptation } from "./adaptation";
import { maxBriefImages, maxProjectNameLength, type Manifest, type RemakeBrief, type Shot } from "./projects";
import { saveReplacement } from "./replacement";
import type { useRemake } from "./useRemake";
import mediaView from "./mediaView.vue";
import remakeComposer from "./remakeComposer.vue";
import studioIcon from "./studioIcon.vue";

const props = defineProps<{
  project: Manifest; active: boolean; run: ReturnType<typeof useRemake>["run"];
  busy: boolean; frozen: boolean; visible: boolean; saveError: boolean;
}>();
const emit = defineEmits<{
  stop: []; change: []; typing: []; flush: []; apply: [shots: Shot[], makeMovie: boolean, analyses: AnalysisCache];
  analyze: [source: File]; preview: []; play: []; plan: [];
}>();
const { ai, files } = usePanel();
const workspace = files.getWorkspaceFiles();
const directory = files.directory.value!;
const brief = ref<RemakeBrief>(props.project.brief ?? { mode: "edit", request: "", images: [] });
const followup = ref<RemakeBrief>();
const turns = ref<NonNullable<Manifest["history"]>>([]);
const composer = ref<InstanceType<typeof remakeComposer>>();
const changes = ref<HTMLElement>();
const showScope = ref(false);
watch(() => brief.value.mode, () => { showScope.value = false; });
watch(() => props.frozen, frozen => { if (frozen) showScope.value = false; });
const status = ref("");
const available = computed(() => props.project.shots.filter(item => !item.pending));
const analyses: AnalysisCache = shallowReactive(new Map());
const scope = computed({
  get: () => brief.value.scope ?? available.value.map(item => item.id),
  set(ids: string[]) {
    brief.value.scopeBefore ??= estimateScope(scope.value);
    brief.value.scope = [...ids];
    update();
  },
});
// 视频生成和查询只是暂时锁定镜头，不应改写用户保存的改编范围。
watch(() => props.project.shots.map(item => item.id), ids => {
  if (!brief.value.scope) return;
  const retained = scope.value.filter(id => ids.includes(id));
  if (retained.length !== scope.value.length) scope.value = retained;
}, { immediate: true });
const selected = computed(() => {
  const ids = new Set(scope.value);
  return available.value.filter(item => ids.has(item.id));
});
const pendingScope = computed(() => props.project.shots.filter(item => item.pending && scope.value.includes(item.id)));
watch(() => props.project.shots.map(item => item.prompt), (prompts, previous) => {
  prompts.forEach((prompt, index) => {
    if (prompt !== previous[index]) analyses.delete(props.project.shots[index].id);
  });
});
const proposals = ref<ReturnType<typeof review>[]>([]);
const reviewing = computed(() => proposals.value.length > 0);
const approved = computed(() => proposals.value.filter(row => row.selected));
const canPlan = computed(() => !!props.project.textModel && !!selected.value.length && !pendingScope.value.length
  && !!(followup.value ?? brief.value).request.trim() && brief.value.images.every(item => item.name.trim()));
function estimateScope(ids: string[]) {
  const included = new Set(ids);
  const missing = props.project.shots.filter(item => included.has(item.id) && !item.elements?.length && !analyses.has(item.id));
  const samples = missing.reduce((sum, item) => sum + (item.prompt.trim() ? 0 : item.samples.length), 0);
  return { ids: [...ids], samples, requests: ids.length ? missing.length + 1 : 0 };
}
const estimate = computed(() => estimateScope(scope.value));
const scopeNotice = computed(() => {
  const before = brief.value.scopeBefore;
  if (!before) return "";
  const shots = props.project.shots;
  const added = shots.filter(item => scope.value.includes(item.id) && !before.ids.includes(item.id)).map(item => item.index);
  const removed = shots.filter(item => before.ids.includes(item.id) && !scope.value.includes(item.id)).map(item => item.index);
  const missing = before.ids.filter(id => !shots.some(item => item.id === id)).length;
  if (!added.length && !removed.length && !missing) return "";
  // 两个范围都按当前提示词与解析结果估算。镜头已经移除时，原范围只能使用保存的估算值。
  const baseline = missing ? before : estimateScope(before.ids);
  const delta = (count: number, unit: string) => count ? `${count > 0 ? "增加" : "减少"} ${Math.abs(count)} ${unit}` : "不变";
  const details = [added.length && `新增镜头 ${added.join("、")}`, removed.length && `移除镜头 ${removed.join("、")}`,
    missing && `${missing} 个镜头已不存在，已移出选择`, `采样图${delta(estimate.value.samples - baseline.samples, "张")}`,
    `预计文本请求${delta(estimate.value.requests - baseline.requests, "次")}`];
  return details.filter(Boolean).join("，");
});
const costHint = computed(() => {
  if (pendingScope.value.length) {
    return `镜头 ${pendingScope.value.map(item => item.index).join("、")} 的任务尚未结束。请在“制作成片”查询，或取消勾选后继续。`;
  }
  if (!selected.value.length) return "请先选择要改编的镜头。";
  const { samples, requests } = estimate.value;
  if (!props.project.textModel) return `预计用 ${samples} 张采样图，共 ${requests} 次文本请求。请选择支持图片理解的文本模型。`;
  return `已选 ${selected.value.length}/${props.project.shots.length} 镜，发送 ${samples} 张采样图，含方案规划共 ${requests} 次文本模型请求，按供应商规则计费。`;
});

function update(typing = false) {
  if (props.project.shots.length) brief.value.scope ??= [...scope.value];
  props.project.brief = brief.value;
  if (typing) emit("typing");
  else emit("change");
}

function pick(kind: "source" | "images" | "video", incoming: File[]) {
  if (!incoming.length || props.frozen || (reviewing.value && kind !== "images") || props.busy) return;
  if (kind === "source" && incoming.length === 1) return emit("analyze", incoming[0]);
  const video = kind === "video";
  void props.run("replace", async signal => {
    if (kind === "source" || (video && incoming.length !== 1)) throw new Error("请一次选择一个视频");
    if (!video && incoming.length + brief.value.images.length > maxBriefImages) {
      throw new Error(`每份改编方案最多添加 ${maxBriefImages} 张图片`);
    }
    for (const [index, file] of incoming.entries()) {
      status.value = `正在导入素材 · ${index + 1}/${incoming.length}`;
      const path = await saveReplacement(workspace, file, video, signal);
      signal.throwIfAborted();
      if (video) brief.value.targetVideo = path;
      else {
        const name = file.name.replace(/\.[^.]*$/, "").slice(0, maxProjectNameLength);
        brief.value.images.push({ name, path });
      }
      update();
    }
  }).finally(() => { status.value = ""; });
}

function describe(item: ShotElement) {
  const asset = brief.value.images.find(image => image.path === item.image);
  return [item.image ? asset?.name || "已绑定替换图" : "", item.text.trim()].filter(Boolean).join(" · ") || "移除";
}

function review(draft: Shot, current: Shot) {
  const custom = !!current.elements?.some(item => changed(item) || item.keep) || !!current.instruction?.trim() || !!current.targetVideo
    || !!current.useFrames || !!current.mode && current.mode !== "edit";
  const changes = draft.elements!.flatMap((item, i) => {
    const old = current.elements![i];
    if (old.image === item.image && old.text === item.text) {
      if (item.keep && !old.keep) return [{ ...item, before: "", after: "保留原设定 · " + describe(item) }];
      return [];
    }
    return [{ ...item, before: describe(old), after: describe(item) }];
  });
  const plan = generationPlan(draft);
  if (plan.reason) throw new Error(`镜头 ${draft.index}，${plan.reason}`);
  return { draft, plan, changes, custom, selected: !custom };
}

function plan() {
  const model = props.project.textModel;
  if (!canPlan.value || !model || props.frozen || props.busy || props.saveError) return;
  const request = (followup.value ?? brief.value).request.trim();
  brief.value.scopeBefore = undefined;
  update();
  emit("plan");
  composer.value?.pause();
  void props.run("plan", async signal => {
    const targets = selected.value;
    const inputs = new Map<string, Shot>();
    for (const [index, item] of targets.entries()) {
      signal.throwIfAborted();
      if (item.elements?.length) {
        inputs.set(item.id, item);
        continue;
      }
      if (!analyses.has(item.id)) {
        status.value = `正在拆解镜头 ${item.index} · ${index + 1}/${targets.length}`;
        try {
          const result = await reversePrompt(ai, directory, model, item, signal, item.prompt.trim());
          signal.throwIfAborted();
          analyses.set(item.id, result);
        } catch (cause) {
          throw new Error(`镜头 ${item.index} 拆解失败，${cause instanceof Error ? cause.message : "请重试"}`, { cause });
        }
      }
      const { elements, prompt } = analyses.get(item.id)!;
      inputs.set(item.id, { ...item, elements, prompt: item.prompt.trim() ? item.prompt : prompt });
    }
    status.value = `正在为 ${inputs.size} 个镜头匹配素材和改编要求`;
    const previous = new Map(proposals.value.map(row => [row.draft.id, row]));
    const current = [...inputs.values()].map(item => previous.get(item.id)?.draft ?? item);
    const drafts = await planAdaptation(ai, directory, model, current, { ...brief.value, request }, signal, turns.value);
    signal.throwIfAborted();
    if (!drafts.length) throw new Error("没有找到需要改动的镜头，请调整要求、素材用途或镜头范围");
    const revised = new Map(drafts.map(draft => [draft.id, review(draft, inputs.get(draft.id)!)]));
    // 追问只替换本轮改动的镜头。未提及的草案与手动取消的勾选都保留。
    proposals.value = targets.flatMap(item => {
      const old = previous.get(item.id);
      const row = revised.get(item.id) ?? old;
      if (!row) return [];
      if (old) row.selected = old.selected;
      return [row];
    });
    turns.value.push({ request, mode: brief.value.mode, shots: drafts.map(item => item.index) });
    followup.value = { ...brief.value, request: "" };
    showScope.value = false;
    await nextTick();
    composer.value?.scrollLatest();
    changes.value?.scrollTo({ top: 0 });
    changes.value?.scrollIntoView({ block: "nearest" });
  }).finally(() => { status.value = ""; });
}

function selectAll(value: boolean) {
  for (const row of proposals.value) row.selected = value;
}

function confirmDiscard() {
  if (!reviewing.value) return Promise.resolve(true);
  return ElMessageBox.confirm("未应用的方案和本次追问会丢失，原改编要求和素材会保留。", "放弃当前方案？",
    { confirmButtonText: "放弃方案", cancelButtonText: "继续核对" }).then(() => true, () => false);
}

function resetReview() {
  proposals.value = [];
  turns.value = [];
  followup.value = undefined;
}

async function discard() {
  if (!props.busy && await confirmDiscard()) resetReview();
}

function apply(makeMovie: boolean) {
  if (props.busy || props.saveError || !approved.value.length) return;
  const drafts = approved.value.map(row => row.draft);
  const ids = new Set(drafts.map(item => item.index));
  const history = turns.value.map(turn => ({ ...turn, shots: turn.shots.filter(index => ids.has(index)) }));
  props.project.history = [...props.project.history ?? [], ...history.filter(turn => turn.shots.length)];
  brief.value.request = followup.value?.request ?? "";
  props.project.brief = brief.value;
  resetReview();
  emit("apply", drafts, makeMovie, analyses);
}

defineExpose({ reviewing, confirmDiscard, pause: () => composer.value?.pause() });
</script>

<style scoped lang="scss">
.scopeNotice { margin: 0 0 4px; font-weight: 600; color: var(--el-text-color-primary); }
.selection {
  margin-top: -8px;
  .scope {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
    gap: 8px;
    padding: 2px;
    .el-checkbox {
      display: block;
      position: relative;
      height: auto;
      margin: 0;
      :deep(.el-checkbox__input) { position: absolute; top: 4px; inset-inline-start: 4px; z-index: 1; }
      :deep(.el-checkbox__label) { display: grid; gap: 4px; padding: 0; font-size: 12px; }
      .mediaView { height: 50px; width: 100%; :deep(img) { object-fit: cover; } }
      &.is-checked .mediaView { outline: 2px solid var(--el-color-primary); }
      &.is-disabled .mediaView { opacity: 0.5; }
    }
  }
}
.history {
  display: grid;
  gap: 16px;
  list-style: none;
  margin: 18px 0 0;
  padding: 0;
  li {
    min-width: 0;
    p {
      white-space: pre-wrap;
      line-height: 1.6;
      overflow-wrap: anywhere;
      padding: 8px 12px;
      background: var(--el-fill-color);
      border-radius: var(--ui-radius-large);
      width: fit-content;
      max-width: 95%;
      margin: 0 0 8px auto;
    }
    span { display: flex; gap: 5px; align-items: center; font-size: 13px; color: var(--el-text-color-regular); }
    svg { color: var(--el-color-primary); }
  }
}
.review {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  background: var(--el-bg-color);
  line-height: 1.6;
  overflow-wrap: anywhere;
  > header, > footer {
    display: flex;
    gap: 10px;
    padding: 12px 18px;
    align-items: center;
    flex-wrap: wrap;
  }
  > header {
    border-bottom: 1px solid var(--el-border-color-lighter);
    h2 { margin: 0; font-size: 16px; font-weight: 600; }
    span { font-size: 13px; color: var(--el-text-color-secondary); }
    .el-checkbox { margin-inline-start: auto; }
  }
  > footer {
    border-top: 1px solid var(--el-border-color-lighter);
    justify-content: flex-end;
    .el-button { margin: 0; &:first-child { margin-inline-end: auto; } }
    @container (max-width: 390px) {
      gap: 5px;
      padding-inline: 8px;
      .el-button { padding-inline: 8px; font-size: 13px; }
    }
  }
  .proposals {
    overflow: auto;
    flex: 1;
    padding: 16px 18px;
    .note { font-size: 13px; color: var(--el-text-color-secondary); }
    p { margin: 0; white-space: pre-wrap; }
    > .note { margin-bottom: 12px; }
    article {
      display: grid;
      grid-template-columns: 160px minmax(0, 1fr);
      gap: 14px;
      padding: 16px 0;
      border-top: 1px solid var(--el-border-color-lighter);
      @container (max-width: 540px) { grid-template-columns: minmax(0, 1fr); }
      .shot {
        .el-checkbox {
          height: auto;
          margin: 0;
          :deep(.el-checkbox__label) { display: flex; align-items: center; gap: 8px; }
          .mediaView { width: 62px; height: 44px; }
        }
        .note { display: block; margin-inline-start: 22px; }
      }
      .changes {
        display: grid;
        gap: 10px;
        .diff { display: flex; gap: 10px; }
        .mediaView { flex: none; width: 52px; height: 52px; }
        .note { margin: 3px 0; }
        details {
          font-size: 13px;
          summary { cursor: pointer; color: var(--el-color-primary); }
          p { margin-top: 6px; line-height: 1.65; }
        }
      }
    }
  }
}
</style>
