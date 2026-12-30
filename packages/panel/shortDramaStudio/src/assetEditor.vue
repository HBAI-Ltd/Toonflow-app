<template>
  <el-dialog class="dramaEditorDialog" v-model="visible" :title="title" :width="generateMode && assetId ? 'min(760px, 94vw)' : 'min(94vw, max(480px, 40vw))'"
    alignCenter appendToBody :closeOnClickModal="false" :beforeClose="close" @closed="emit('closed')">
    <div class="assetEditor">
      <label for="dramaAssetName">名称</label>
      <el-input id="dramaAssetName" v-model="draft.name" placeholder="资产名称" :disabled="ctx.busy" />
      <label for="dramaAssetDescription">描述</label>
      <el-input id="dramaAssetDescription" v-model="draft.description" placeholder="资产描述" type="textarea"
        :autosize="{ minRows: 2, maxRows: 4 }" :disabled="ctx.busy" />
      <template v-if="generateMode || assetId">
        <div class="actions">
          <label for="dramaAssetPrompt">{{ generateMode ? '提示词' : '图片提示词' }}</label>
          <el-button v-if="generateMode && !assetId" type="primary" :disabled="ctx.busy || !draft.name.trim()" @click="fillPrompt">
            <studioIcon name="magic" />AI 生成
          </el-button>
        </div>
        <el-radio-group v-if="generateMode && assetId" v-model="auto" :disabled="ctx.busy" aria-label="提示词生成方式">
          <el-radio-button :value="true">自动生成</el-radio-button>
          <el-radio-button :value="false">手动输入</el-radio-button>
        </el-radio-group>
        <template v-if="!auto || generatedPrompt !== undefined">
          <el-input id="dramaAssetPrompt" v-model="prompt" type="textarea" :autosize="{ minRows: 3, maxRows: 6 }"
            placeholder="描述想要生成的画面效果、风格、内容等" :disabled="ctx.busy" />
          <div v-if="generateMode && assetId" class="actions">
            <el-button :disabled="ctx.busy || !draft.name.trim()" @click="fillPrompt">
              <studioIcon name="magic" />AI 填入提示词
            </el-button>
          </div>
        </template>
      </template>
      <label>{{ generateMode ? '参考图（可选）' : '图片' }}</label>
      <div class="imageArea" @dragover.prevent @drop.prevent="drop">
        <el-image v-if="imageUrl" :src="imageUrl" alt="待保存的图片" fit="contain" />
        <mediaImage v-else-if="picture?.path" :path="picture.path" :alt="draft.name" preview />
        <div class="actions">
          <input ref="picker" type="file" hidden :accept="imageTypes" @change="choose" />
          <template v-if="generateMode">
            <el-button :disabled="ctx.busy" @click="picker?.click()">
              <studioIcon name="upload" />{{ imageUrl || picture?.path ? '更换参考图' : '上传参考图' }}
            </el-button>
            <el-button v-if="available.length" :disabled="ctx.busy" @click="openPicker">从文件夹选择</el-button>
          </template>
          <el-dropdown v-else trigger="click" :disabled="ctx.busy">
            <el-button :disabled="ctx.busy"><studioIcon name="upload" />{{ imageUrl || picture?.path ? '更换图片' : '上传图片' }}</el-button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item @click="picker?.click()">本地上传</el-dropdown-item>
                <el-dropdown-item @click="openPicker">历史图片</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
          <el-button v-if="imageUrl || picture?.path" text type="danger" :disabled="ctx.busy" @click="select()">移除</el-button>
        </div>
      </div>
    </div>
    <template #footer>
      <el-button v-if="filling" @click="ctx.stopEdit">停止生成</el-button>
      <el-button v-else :disabled="ctx.busy" @click="close">取消</el-button>
      <el-button type="primary" :loading="ctx.busy && !filling" :disabled="filling" @click="save">{{ generateMode ? '生成' : assetId ? '保存' : '创建' }}</el-button>
    </template>
    <el-dialog class="dramaEditorDialog" v-if="showPicker" v-model="showPicker" :title="generateMode ? '选择参考图' : '历史图片'" alignCenter appendToBody width="min(720px, 94vw)">
      <div class="imageBrowser" :class="{ searchable: available.length > 4 }">
        <el-input v-if="available.length > 4" v-model="imageQuery" clearable :placeholder="generateMode ? '搜索资产名称' : '搜索日期或时间'"
          :aria-label="generateMode ? '搜索参考图' : '搜索历史图片'">
          <template #prefix><studioIcon name="search" /></template>
        </el-input>
        <div ref="imageList" class="assetPicker">
          <button v-for="image in images" :key="image.key" type="button" :aria-pressed="currentImage === image"
            @click="select(image)">
            <mediaImage :path="image.path" alt="" /><span class="imageName" :title="image.name">{{ image.name }}</span>
          </button>
          <div v-if="!matches.length" class="empty" role="status">未找到匹配的图片</div>
        </div>
        <el-pagination v-if="matches.length > pageSize" v-model:currentPage="page" :total="matches.length" :pageSize="pageSize"
          :pagerCount="5" layout="prev, pager, next" size="small" aria-label="图片分页" />
      </div>
    </el-dialog>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { ElButton, ElDialog, ElDropdown, ElDropdownItem, ElDropdownMenu, ElImage, ElInput, ElMessageBox, ElPagination, ElRadioButton, ElRadioGroup } from "element-plus";
import { useAssetPage } from "./assetLists";
import { notify } from "./notify";
import { imageModelHint, textModelHint, type StudioContext } from "./studioTypes";
import { assetEntries, assetFolders, confirmAssetImage, drawPrompt, isAssetImage, saveAsset, type Asset, type AssetImage } from "./assets";
import { imageTypes, uploadAssetFile } from "./assetUploads";
import mediaImage from "./mediaImage.vue";
import studioIcon from "./studioIcon.vue";

const props = defineProps<{
  ctx: StudioContext; kind: Asset["kind"]; assetId: number; roleName?: string; generateMode?: boolean;
}>();
const emit = defineEmits<{ closed: []; saved: [id: number] }>();
const title = props.generateMode ? (props.assetId ? "生成资产图片" : "生成新增资产") : props.assetId ? "编辑资产" : "新增资产";
const visible = ref(true);
const filling = ref(false);
const showPicker = ref(false);
const entry = assetEntries(props.ctx.pool).find(item => item.asset.id === props.assetId);
const role = entry?.role ?? props.ctx.pool.characters.find(item => item.name === props.roleName);
const root = role?.outfits.find(asset => asset.id === role.rootId);
const draft = ref<Asset>(entry ? { ...entry.asset } : { id: props.assetId, name: "", description: "", kind: props.kind });
if (props.generateMode && !entry && isAssetImage(root)) draft.value.reference = { path: root.path, mimeType: root.mimeType };
const auto = ref(!!(props.generateMode && entry && !draft.value.prompt?.trim()));
// 两种模式各保留一份草稿。取消图片报价后可复用已付费生成的文本，也可切回原来的手工词。
const generatedPrompt = ref<string>();
const prompt = computed({
  get: () => auto.value ? generatedPrompt.value : draft.value.prompt,
  set(value: string) {
    if (auto.value) generatedPrompt.value = value;
    else draft.value.prompt = value;
  },
});
const initial = JSON.stringify(draft.value);
const picker = ref<HTMLInputElement>();
const file = ref<File>();
const imageUrl = ref("");
const picture = computed(() => props.generateMode ? draft.value.reference : draft.value);
const available = computed(() => {
  if (!props.generateMode) return props.ctx.pool.imageHistory.filter(item => item.assetId === props.assetId)
    .map(item => ({ key: item.path, path: item.path, mimeType: item.mimeType, name: new Date(item.createdAt).toLocaleString() }));
  const group = role?.outfits ?? (props.kind === "scene" ? props.ctx.pool.scenes : props.ctx.pool.props);
  return group.flatMap(item => isAssetImage(item) ? [{ key: item.id, name: item.name, path: item.path, mimeType: item.mimeType }] : []);
});
const imageQuery = ref("");
const currentImage = computed(() => !imageUrl.value && picture.value?.path
  ? available.value.find(image => image.path === picture.value?.path) : undefined);
const matches = computed(() => {
  if (!showPicker.value) return [];
  const keyword = imageQuery.value.trim().toLowerCase();
  return keyword ? available.value.filter(image => image.name.toLowerCase().includes(keyword)) : available.value;
});
const pageSize = 16;
const { list: imageList, page, items: images, reveal } = useAssetPage(matches, pageSize, () => imageQuery.value);

watch(file, (upload, _, cleanup) => {
  const url = upload ? URL.createObjectURL(upload) : "";
  imageUrl.value = url;
  if (url) cleanup(() => URL.revokeObjectURL(url));
});

function choose(event: Event) {
  const input = event.target as HTMLInputElement;
  if (input.files?.[0]) file.value = input.files[0];
  input.value = "";
}

function drop(event: DragEvent) {
  if (!props.ctx.busy && event.dataTransfer?.files[0]) file.value = event.dataTransfer.files[0];
}

function openPicker() {
  if (!available.value.length) return notify("warning", "当前资产暂无历史图片记录");
  imageQuery.value = "";
  showPicker.value = true;
  void reveal(currentImage.value);
}

function select(image?: AssetImage) {
  file.value = undefined;
  if (props.generateMode) draft.value.reference = image && { path: image.path, mimeType: image.mimeType };
  else Object.assign(draft.value, { path: image?.path, mimeType: image?.mimeType, imageError: undefined });
  showPicker.value = false;
}

function useGeneratedPrompt(value: string) {
  if (entry) auto.value = true;
  prompt.value = value;
}

async function fillPrompt() {
  const { ctx } = props;
  if (ctx.busy) return;
  if (!ctx.models.prompt) return notify("warning", textModelHint);
  filling.value = true;
  try {
    await ctx.run(async job => {
      const warning = entry ? (generatedPrompt.value ? "成功后会替换上次自动生成的提示词。" : "手动输入的内容会保留。")
        : draft.value.prompt ? "成功后会替换当前提示词。" : undefined;
      if (!await job.confirmText("生成图片提示词", draft.value.name, warning)) return;
      useGeneratedPrompt(await drawPrompt(job, draft.value, role, !!(draft.value.reference || file.value)));
    });
  } finally {
    filling.value = false;
  }
}

async function close() {
  if (props.ctx.busy) return;
  if ((file.value || generatedPrompt.value || initial !== JSON.stringify(draft.value)) && !await ElMessageBox.confirm("资产信息尚未保存，确定放弃修改吗？", "放弃修改", {
    confirmButtonText: "放弃修改", cancelButtonText: "继续编辑",
  }).then(() => true, () => false)) return;
  visible.value = false;
}

function save() {
  const { ctx, generateMode } = props;
  if (!draft.value.name.trim()) return notify("warning", "请输入资产名称");
  if (!generateMode && !entry && !file.value && !draft.value.path) return notify("warning", "请上传资产图片");
  if (generateMode) {
    const needsPrompt = auto.value && generatedPrompt.value === undefined;
    if (!needsPrompt && !prompt.value?.trim()) return notify("warning", "请输入提示词");
    if (!ctx.models.image) return notify("warning", imageModelHint);
    if (needsPrompt && !ctx.models.prompt) return notify("warning", textModelHint);
  }
  return ctx.run(async job => {
    const asset = { ...draft.value, prompt: prompt.value?.trim() };
    if (file.value) {
      const image = await uploadAssetFile(job, file.value, generateMode ? "references" : assetFolders[asset.kind]);
      if (generateMode) {
        asset.reference = image;
        select(image);
      } else Object.assign(asset, image, { imageError: undefined });
    }
    const submit = generateMode ? await confirmAssetImage(job, asset, role, useGeneratedPrompt) : undefined;
    if (generateMode && !submit) return;
    job.signal.throwIfAborted();
    await saveAsset(ctx, asset, role);
    emit("saved", asset.id);
    visible.value = false;
    void submit?.();
  });
}
</script>

<style scoped lang="scss">
.assetEditor {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  label { color: var(--el-text-color-regular); line-height: 20px; }
  > label:not(:first-child), > .actions { margin-top: 8px; }
  .imageArea {
    display: grid;
    gap: 8px;
    .el-image {
      width: min(160px, 100%);
      height: 120px;
      border-radius: var(--ui-radius-large);
      background: var(--el-fill-color-lighter);
      border: 1px solid var(--el-border-color-lighter);
    }
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    .el-button { margin: 0; svg { margin-inline-end: 6px; } }
    label { margin-inline-end: auto; }
  }
}
.imageBrowser {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: calc(var(--appContentHeight, 100dvh) - 128px);
  &.searchable {
    height: min(64dvh, 580px);
    .assetPicker { flex: 1; }
  }
  .el-pagination { align-self: center; max-width: 100%; overflow-x: auto; }
  .el-input, .el-pagination { flex: none; }
}
.assetPicker {
  display: grid;
  align-content: start;
  grid-template-columns: repeat(auto-fill, minmax(min(132px, 100%), 1fr));
  gap: 12px;
  overflow: auto;
  .empty { grid-column: 1 / -1; text-align: center; padding: 32px 0; color: var(--el-text-color-secondary); }
  button {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
    padding: 8px;
    cursor: pointer;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: var(--ui-radius-large);
    color: var(--el-text-color-regular);
    background: var(--el-fill-color-lighter);
    font: inherit;
    &:hover { border-color: var(--el-border-color); background: var(--el-fill-color-light); }
    &[aria-pressed="true"] { color: var(--el-color-primary); border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
    .el-image { width: 100%; height: 100px; border-radius: var(--ui-radius); }
    .imageName { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  }
}
</style>
