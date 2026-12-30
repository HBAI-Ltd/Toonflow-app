<template>
  <section class="elementEditor" aria-label="镜头元素">
    <div class="categories">
      <nav aria-label="元素分类">
        <button v-for="(label, kind) in elementLabels" :key="kind" type="button" :aria-pressed="kind === tab"
          @click="tab = kind">{{ label }}<span v-if="count(kind)">({{ count(kind) }})</span></button>
      </nav>
      <el-button text :disabled="disabled || elements.length >= maxElements" @click="add">
        <studioIcon name="plus" />添加{{ elementLabels[tab] }}
      </el-button>
    </div>
    <div v-if="visible.length" class="entries">
      <article v-for="item in visible" :key="item.name" @dragover.prevent @drop.prevent="drop(item, $event)">
        <div v-if="canUseImage(item.kind)" class="imageSlot">
          <button type="button" :disabled="disabled" class="replace" :title="'替换' + item.name + '的图片'"
            :aria-label="'替换' + item.name + '的图片'" @click="pick(item)">
            <mediaView v-if="item.image" :path="item.image" :label="item.name" />
            <template v-else><studioIcon name="upload" />替换图</template>
          </button>
          <el-dropdown v-if="materials?.length" trigger="click" :disabled="disabled" @command="bindImage(item, $event)">
            <el-button link size="small" type="primary" :disabled="disabled">选用素材</el-button>
            <template #dropdown>
              <el-dropdown-menu class="remakeMaterials">
                <el-dropdown-item v-for="(asset, index) in materials" :key="asset.path" :command="asset.path" :disabled="asset.path === item.image">
                  <mediaView :path="asset.path" label="" />图 {{ index + 1 }} · {{ asset.name }}
                </el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
          <el-button v-if="item.image" link size="small" :disabled="disabled" @click="clearImage(item)">移除图片</el-button>
        </div>
        <div class="description">
          <div class="entryHeader">
            <strong :title="item.name">{{ item.name }}</strong>
            <span v-if="item.image">图片{{ images.indexOf(item) + 1 }}</span>
            <span v-else-if="item.text !== item.original">{{ item.text.trim() ? "已修改" : "已移除" }}</span>
            <div class="entryTools">
              <el-checkbox v-if="!changed(item) && item.original && optionalReference(shot.mode ?? 'edit', !!shot.targetVideo, item.kind)"
                v-model="item.keep" :disabled="disabled" size="small" @change="emit('change')">保留原设定</el-checkbox>
              <el-button v-if="changed(item) && targets.length" link size="small" type="primary" :disabled="disabled" @click="chooseTargets(item)">
                应用到其他镜头
              </el-button>
              <el-button v-if="item.original && changed(item)" link size="small" :disabled="disabled" @click="reset(item)">还原</el-button>
              <el-button v-else link size="small" :disabled="disabled" @click="remove(item)">移除</el-button>
            </div>
          </div>
          <el-input :modelValue="item.text" type="textarea"
            :maxlength="maxElementTextLength" :rows="2" resize="vertical" :aria-label="item.name + '描述'" :disabled="disabled"
            @input="edit(item, $event)" @blur="emit('flush')" />
          <details v-if="item.original && changed(item)">
            <summary>原始描述</summary>
            <p>{{ item.original }}</p>
          </details>
        </div>
      </article>
    </div>
    <input ref="picker" type="file" hidden accept="image/jpeg,image/png,image/webp" @change="picked" />
    <el-dialog v-if="source && active" :modelValue="true" title="应用到其他镜头" width="min(600px, 92vw)"
      alignCenter appendToBody @close="source = undefined">
      <div class="targetList">
        <p>将「{{ source.name }}」的修改应用到勾选的{{ elementLabels[source.kind] }}，替换已有设定。各镜头的原始描述会保留。</p>
        <el-checkbox-group v-model="selection" aria-label="选择需要替换的元素">
          <el-checkbox v-for="(entry, index) in targets" :key="index" :value="index">
            <mediaView :path="entry.shot.image" label="" />
            <span>镜头 {{ entry.shot.index }} · {{ entry.item.name }}<small>{{ entry.item.original || entry.item.text }}</small></span>
          </el-checkbox>
        </el-checkbox-group>
      </div>
      <template #footer>
        <el-button text @click="source = undefined">取消</el-button>
        <el-button type="primary" :disabled="disabled || !selection.length" @click="apply">应用（{{ selection.length }}）</el-button>
      </template>
    </el-dialog>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, watch } from "vue";
import { ElButton, ElCheckbox, ElCheckboxGroup, ElDialog, ElDropdown, ElDropdownItem, ElDropdownMenu, ElInput, ElMessage, ElMessageBox } from "element-plus";
import { canUseImage, changed, elementLabels, maxElements, maxElementTextLength, optionalReference, type ShotElement, type ElementKind } from "./elements";
import type { RemakeBrief, Shot } from "./projects";
import mediaView from "./mediaView.vue";
import studioIcon from "./studioIcon.vue";

const props = defineProps<{ shot: Shot; shots: Shot[]; materials?: RemakeBrief["images"]; disabled: boolean; active: boolean }>();
const emit = defineEmits<{
  change: []; typing: []; flush: []; replace: [file: File, item: ShotElement];
}>();
const tab = ref<ElementKind>("character");
const elements = computed(() => props.shot.elements ?? []);
const visible = computed(() => elements.value.filter(item => item.kind === tab.value));
const images = computed(() => elements.value.filter(item => item.image));
const count = (kind: ElementKind) => elements.value.filter(item => item.kind === kind).length;
const picker = ref<HTMLInputElement>();
let pickedItem: ShotElement | undefined;

watch(() => props.shot.elements, list => {
  if (list?.length && !count(tab.value)) tab.value = list[0].kind;
}, { immediate: true });

function add() {
  if (props.disabled || elements.value.length >= maxElements) return;
  let index = 1;
  const label = elementLabels[tab.value];
  while (elements.value.some(item => item.name === label + index)) index++;
  const list = props.shot.elements ??= [];
  list.push({ kind: tab.value, name: label + index, original: "", text: "" });
  emit("change");
}

function edit(item: ShotElement, text: string) {
  item.text = text;
  emit("typing");
}

function reset(item: ShotElement) {
  item.text = item.original;
  item.image = undefined;
  emit("change");
}

async function remove(item: ShotElement) {
  if (item.original) item.text = "";
  else {
    if (changed(item) && !await ElMessageBox.confirm("移除该元素及其替换设置？素材文件会保留。", "移除元素",
      { confirmButtonText: "移除", cancelButtonText: "取消" }).then(() => true, () => false)) return;
    const index = elements.value.indexOf(item);
    if (props.disabled || !props.active || index < 0) return;
    elements.value.splice(index, 1);
  }
  emit("change");
}

function pick(item: ShotElement) {
  pickedItem = item;
  picker.value?.click();
}

function picked(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (file && pickedItem) emit("replace", file, pickedItem);
  pickedItem = undefined;
}

function drop(item: ShotElement, event: DragEvent) {
  if (props.disabled || !canUseImage(item.kind)) return;
  const files = event.dataTransfer?.files;
  if (files?.length !== 1) return ElMessage.warning("请一次拖入一张替换图");
  emit("replace", files[0], item);
}

function bindImage(item: ShotElement, path: string) {
  if (props.disabled || !canUseImage(item.kind) || !props.materials?.some(asset => asset.path === path)) return;
  if (item.text === item.original) item.text = "";
  item.image = path;
  emit("change");
}

function clearImage(item: ShotElement) {
  item.image = undefined;
  if (!item.text.trim()) item.text = item.original;
  emit("change");
}

const source = shallowRef<ShotElement>();
const selection = ref<number[]>([]);
const targets = computed(() => props.shots.flatMap(shot =>
  shot === props.shot || shot.pending ? [] : (shot.elements ?? []).filter(item => item.kind === tab.value).map(item => ({ shot, item }))));

function chooseTargets(item: ShotElement) {
  source.value = item;
  selection.value = [];
}

function apply() {
  const from = source.value;
  if (!from || props.disabled || !elements.value.includes(from)) return;
  for (const index of selection.value) {
    const { item } = targets.value[index];
    item.image = from.image;
    item.text = from.image && from.text === from.original ? "" : from.text;
  }
  source.value = undefined;
  emit("change");
}
</script>

<style scoped lang="scss">
.elementEditor {
  container-type: inline-size;
  min-width: 0;
  .categories {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 8px;
    nav {
      display: flex;
      gap: 2px;
      padding: 2px;
      max-width: 100%;
      overflow-x: auto;
      scrollbar-width: thin;
      background: var(--el-fill-color-lighter);
      border: 1px solid var(--el-border-color-lighter);
      border-radius: var(--ui-radius);
      button {
        display: inline-flex;
        flex: none;
        align-items: center;
        gap: 3px;
        min-height: 26px;
        padding-inline: 7px;
        font: inherit;
        font-size: 13px;
        color: var(--el-text-color-regular);
        border: 0;
        border-radius: var(--ui-radius-small);
        background: transparent;
        cursor: pointer;
        &:hover { background: var(--el-fill-color); }
        &[aria-pressed="true"] { background: var(--el-fill-color-darker); color: var(--el-text-color-primary); font-weight: 500; }
        &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
        @media (any-pointer: coarse) { min-height: 34px; }
      }
    }
    .el-button { margin-inline-start: auto; padding-inline: 6px; svg { font-size: 16px; margin-inline-end: 4px; } }
  }
  .entries {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 365px), 1fr));
    align-items: start;
    gap: 14px;
    margin-top: 12px;
    article {
      display: flex;
      gap: 10px;
      align-items: flex-start;
      .imageSlot {
        display: grid;
        gap: 6px;
        justify-items: center;
        .replace {
          width: 80px;
          aspect-ratio: 1;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 5px;
          border: 1px dashed var(--el-border-color);
          border-radius: var(--ui-radius-large);
          padding: 0;
          color: var(--el-text-color-secondary);
          background: var(--el-fill-color-lighter);
          font: inherit;
          font-size: 12px;
          cursor: pointer;
          svg { font-size: 20px; }
          .mediaView { width: 100%; height: 100%; border-radius: inherit; }
          &:hover:enabled { border-color: var(--el-color-primary); color: var(--el-color-primary); }
          &:focus-visible { outline: 2px solid var(--el-color-primary); }
          &:disabled { cursor: default; }
          @container (max-width: 395px) { width: 64px; }
        }
      }
      .description {
        flex: 1;
        min-width: 0;
        .entryHeader {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 4px 8px;
          font-size: 13px;
          margin-bottom: 6px;
          strong { font-weight: 500; min-width: 0; overflow-wrap: anywhere; }
          span { font-size: 12px; color: var(--el-color-primary); }
          .entryTools {
            display: flex;
              flex-wrap: wrap;
            align-items: center;
            gap: 8px;
            margin-inline-start: auto;
            .el-button { margin: 0; min-height: 22px; @media (any-pointer: coarse) { min-height: 32px; } }
          }
        }
        :deep(.el-textarea__inner) { font-size: 14px; line-height: 1.6; background: var(--el-fill-color-lighter); }
        details {
          margin-top: 6px;
          font-size: 12px;
          line-height: 1.6;
          color: var(--el-text-color-secondary);
          summary { cursor: pointer; }
          p { margin: 4px 0; white-space: pre-wrap; overflow-wrap: anywhere; }
        }
      }
    }
  }
}
.remakeMaterials {
  max-width: min(320px, 86vw);
  max-height: 42vh;
  overflow: auto;
  overflow-wrap: anywhere;
  .mediaView { flex: none; width: 40px; height: 40px; margin-inline-end: 8px; }
}
.targetList {
  max-height: calc(var(--appContentHeight, 100dvh) * 0.58);
  overflow: auto;
  p { margin: 0 0 10px; line-height: 1.6; overflow-wrap: anywhere; }
  .el-checkbox {
    width: 100%;
    height: auto;
    margin: 0;
    padding-block: 8px;
    :deep(.el-checkbox__label) { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; white-space: normal; }
    .mediaView { flex: none; width: 64px; height: 40px; }
    span {
      overflow-wrap: anywhere;
      line-height: 1.5;
      small { display: block; color: var(--el-text-color-secondary); }
    }
  }
}
</style>
