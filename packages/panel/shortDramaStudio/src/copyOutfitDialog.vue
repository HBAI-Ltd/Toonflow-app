<template>
  <el-dialog class="dramaEditorDialog" v-model="visible" title="复制到人物文件夹" width="min(524px, 94vw)" alignCenter appendToBody
    :closeOnClickModal="false" :beforeClose="close" @opened="focusSearch" @closed="emit('closed', destination)">
    <div class="copyOutfit">
      <div class="route">
        <div class="thumb">
          <mediaImage v-if="asset.path" :path="asset.path" :alt="asset.name" fit="cover" />
          <studioIcon v-else name="characters" />
        </div>
        <div class="endpoint">
          <span>复制来源</span>
          <strong :title="sourceName + ' · ' + asset.name">{{ sourceName }} · {{ asset.name }}</strong>
        </div>
        <studioIcon name="arrow" />
        <div class="endpoint" role="status">
          <span>目标文件夹</span>
          <button v-if="target && folders.length > 1" type="button" class="locate" :title="'定位目标文件夹 ' + target.name"
            :aria-label="'定位目标文件夹 ' + target.name" @click="locate">
            <strong>{{ target.name }}</strong><studioIcon name="locate" />
          </button>
          <strong v-else>{{ target?.name || "未选择" }}</strong>
        </div>
      </div>
      <template v-if="folders.length">
        <el-input v-if="folders.length > 1" ref="search" v-model="query" :disabled="ctx.busy" placeholder="搜索人物、描述或资产名" clearable
          containerRole="combobox" aria-label="搜索目标人物" :aria-controls="listId" aria-expanded="true" aria-autocomplete="list"
          :aria-activedescendant="cursor >= 0 ? listId + '-' + cursor : undefined" @keydown="navigate" @blur="cursor = -1">
          <template #prefix><studioIcon name="search" /></template>
          <template #suffix><span class="count">{{ matches.length }} 个</span></template>
        </el-input>
        <div :id="listId" role="listbox" aria-label="目标文件夹" class="copyFolders" :style="{ maxHeight: folders.length * rowHeight + 'px' }">
          <el-auto-resizer v-slot="{ height }">
            <fixed-size-list v-if="height && matches.length" ref="list" :height="height" :itemSize="rowHeight" :total="matches.length" :data="matches"
              @itemRendered="onScroll">
              <template #default="{ data, index, style }">
                <div :style="style" class="row">
                  <button :id="listId + '-' + index" type="button" role="option" tabindex="-1" :disabled="ctx.busy"
                    :aria-selected="target === data[index]" :aria-posinset="index + 1" :aria-setsize="matches.length"
                    :class="{ active: cursor === index }" @mousedown.prevent @click="choose(index)">
                    <span class="portrait" aria-hidden="true">
                      <mediaImage v-if="portrait(data[index])" :path="portrait(data[index])!" alt="" fit="cover" />
                      <studioIcon v-else name="characters" />
                    </span>
                    <span class="identity">
                      <strong :title="data[index].name">{{ data[index].name }}</strong>
                      <span v-if="detail(data[index])" :title="detail(data[index])">{{ detail(data[index]) }}</span>
                    </span>
                    <span v-if="data[index].audioPath" title="已绑定音频" aria-label="已绑定音频"><studioIcon name="music" /></span>
                    <span class="total">{{ data[index].outfits.length }} 项资产</span>
                    <span class="mark"><studioIcon v-if="target === data[index]" name="check" /></span>
                  </button>
                </div>
              </template>
            </fixed-size-list>
            <div v-else-if="!matches.length" class="empty" role="status">未找到匹配的人物</div>
          </el-auto-resizer>
        </div>
        <div class="nameLabel">
          <label for="copyAssetName">副本名称</label>
          <el-button v-if="customName !== undefined && name !== suggested" link type="primary" :disabled="ctx.busy"
            @click="customName = undefined">使用建议名称</el-button>
        </div>
        <el-input id="copyAssetName" v-model="name" :disabled="ctx.busy" :aria-invalid="!!error" clearable />
        <span v-if="error" class="error" role="alert">{{ error }}</span>
        <span v-else-if="target && name === suggested && suggested !== asset.name.trim()" class="hint" role="status">目标文件夹已有同名资产，已自动填入新名称。</span>
      </template>
      <p v-else class="empty">暂无其他人物文件夹，请先在资产池新增文件夹。</p>
    </div>
    <template #footer>
      <div class="copyActions">
        <el-checkbox v-if="folders.length" v-model="viewCopy" :disabled="ctx.busy">复制后查看</el-checkbox>
        <el-button :disabled="ctx.busy" @click="close">取消</el-button>
        <el-button type="primary" :loading="ctx.busy" :disabled="!target || !!error" @click="save">确认复制</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from "vue";
import { ElAutoResizer, ElButton, ElCheckbox, ElDialog, ElInput, FixedSizeList, type FixedSizeListInstance } from "element-plus";
import { notify } from "./notify";
import { copyOutfit, type Asset, type Character } from "./assets";
import { useFolderSearch } from "./assetLists";
import type { StudioContext } from "./studioTypes";
import mediaImage from "./mediaImage.vue";
import studioIcon from "./studioIcon.vue";

const props = defineProps<{ ctx: StudioContext; asset: Asset; sourceName: string }>();
type Destination = { folder: string; name: string };
const emit = defineEmits<{ closed: [destination?: Destination] }>();
const visible = ref(true);
const viewCopy = ref(false);
const destination = ref<Destination>();
const folders = computed(() => props.ctx.pool.characters.filter(role => role.name !== props.sourceName));
const { query, matches, detail } = useFolderSearch(folders);
const listId = useId();
const search = ref<InstanceType<typeof ElInput>>();
const list = ref<FixedSizeListInstance>();
const rowHeight = 56;
const cursor = ref(-1);
const targetName = ref(folders.value.length === 1 ? folders.value[0]?.name : undefined);
const target = computed(() => folders.value.find(role => role.name === targetName.value));
const targetIndex = computed(() => target.value ? matches.value.indexOf(target.value) : -1);
const taken = computed(() => new Set(target.value?.outfits.map(item => item.name.trim())));
const customName = ref<string>();
const suggested = computed(() => {
  const original = props.asset.name.trim();
  let value = original;
  for (let i = 1; taken.value.has(value); i++) value = original + " 副本" + (i > 1 ? " " + i : "");
  return value;
});
const name = computed({
  get: () => customName.value ?? suggested.value,
  set(value: string) { customName.value = value; },
});
const error = computed(() => {
  if (!name.value.trim()) return "请输入副本名称";
  if (taken.value.has(name.value.trim())) return "目标文件夹已有同名资产，请修改副本名称";
  return "";
});

function portrait(role: Character) {
  return role.outfits.find(item => item.id === role.rootId)?.path ?? role.outfits.find(item => item.path)?.path;
}

function focusSearch() {
  if (window.matchMedia("(pointer: fine)").matches) search.value?.focus();
}

watch(query, () => {
  cursor.value = -1;
  list.value?.scrollTo(0);
});

function onScroll(_start: number, _end: number, first: number, last: number) {
  if (cursor.value < first || cursor.value > last) cursor.value = -1;
}

function choose(index: number) {
  const role = matches.value[index];
  if (!role || props.ctx.busy) return;
  targetName.value = role.name;
  cursor.value = -1;
  focusSearch();
}

async function locate() {
  if (!target.value) return;
  if (targetIndex.value < 0) query.value = "";
  await nextTick();
  if (targetIndex.value < 0) return;
  list.value?.scrollToItem(targetIndex.value, "start");
  focusSearch();
}

function moveCursor(key: string) {
  const viewport = list.value?.windowRef;
  if (!viewport) return;
  const { scrollTop, clientHeight } = viewport;
  const end = matches.value.length - 1;
  const first = Math.max(0, Math.floor(scrollTop / rowHeight));
  const last = Math.min(end, Math.ceil((scrollTop + clientHeight) / rowHeight) - 1);
  const current = cursor.value >= 0 ? cursor.value : targetIndex.value;
  const inView = current >= first && current <= last;
  if (key === "PageDown" || key === "PageUp") {
    // 翻页时维持光标在列表内的位置，避免只滚动一行。
    const size = Math.max(1, Math.floor(clientHeight / rowHeight));
    const anchor = inView ? current : first;
    const offset = Math.min(anchor - first, size - 1);
    cursor.value = Math.min(end, Math.max(0, anchor + (key === "PageDown" ? size : -size)));
    list.value?.scrollToItem(Math.max(0, cursor.value - offset), "start");
    return;
  }
  if (inView) cursor.value = Math.min(end, Math.max(0, current + (key === "ArrowDown" ? 1 : -1)));
  else if (key === "ArrowDown") cursor.value = first;
  else cursor.value = scrollTop > 0 ? last : end;
  list.value?.scrollToItem(cursor.value);
}

function navigate(event: Event) {
  if (!(event instanceof KeyboardEvent) || event.isComposing || props.ctx.busy) return;
  const { key } = event;
  if (key === "Escape" && query.value) query.value = "";
  else if (key === "Enter") {
    const exact = matches.value[0]?.name.toLowerCase() === query.value.trim().toLowerCase();
    choose(cursor.value < 0 && (matches.value.length === 1 || exact) ? 0 : cursor.value);
  } else if (matches.value.length && ["ArrowDown", "ArrowUp", "PageDown", "PageUp"].includes(key)) {
    moveCursor(key);
  } else return;
  event.preventDefault();
  event.stopPropagation();
}

function close() {
  if (!props.ctx.busy) visible.value = false;
}

function save() {
  const role = target.value;
  const copyName = name.value.trim();
  if (props.ctx.busy || !role || error.value) return;
  return props.ctx.run(async () => {
    await copyOutfit(props.ctx, props.asset.id, role.name, copyName);
    if (viewCopy.value) destination.value = { folder: role.name, name: copyName };
    notify("success", "已将「" + copyName + "」复制到「" + role.name + "」");
    visible.value = false;
  });
}
</script>

<style scoped lang="scss">
.copyActions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  .el-checkbox { margin-inline-end: auto; }
  .el-button { margin: 0; }
}
.copyOutfit {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  color: var(--el-text-color-regular);
  .route {
    display: grid;
    grid-template-columns: auto minmax(0, 1.2fr) auto minmax(0, 1fr);
    align-items: center;
    gap: 10px;
    margin-bottom: 4px;
    font-size: 12px;
    color: var(--el-text-color-secondary);
    > svg { margin-inline: 4px; font-size: 18px; }
    .thumb {
      display: grid;
      place-items: center;
      width: 42px;
      height: 42px;
      overflow: hidden;
      border-radius: var(--ui-radius);
      background: var(--el-fill-color);
      svg { font-size: 21px; }
      :deep(.el-image) { width: 100%; height: 100%; }
    }
    strong {
      display: -webkit-box;
      overflow: hidden;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      margin-top: 3px;
      overflow-wrap: anywhere;
      font-size: 14px;
      font-weight: 500;
      color: var(--el-text-color-primary);
    }
    .locate {
      display: flex;
      align-items: center;
      gap: 6px;
      max-width: 100%;
      cursor: pointer;
      background: transparent;
      padding: 0;
      border: 0;
      font: inherit;
      text-align: start;
      color: var(--el-color-primary);
      strong { color: inherit; }
      svg { flex: none; margin-top: 3px; font-size: 14px; }
      &:hover { color: var(--el-color-primary-light-3); }
      &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
    }
  }
  .count { margin-inline-start: 6px; font-size: 12px; color: var(--el-text-color-secondary); }
  .nameLabel { display: flex; align-items: center; justify-content: space-between; margin-top: 4px; line-height: 20px; }
  .hint, .error { font-size: 13px; color: var(--el-text-color-secondary); }
  .error { color: var(--el-color-danger); }
  .empty { display: grid; place-items: center; height: 100%; margin: 0; text-align: center; color: var(--el-text-color-secondary); }
  .copyFolders {
    min-width: 0;
    height: clamp(84px, calc(var(--appContentHeight, 100dvh) - 396px), 280px);
    border-radius: var(--ui-radius-large);
    box-shadow: inset 0 0 0 1px var(--el-border-color-light);
    padding: 4px;
    box-sizing: content-box;
    overflow: hidden;
    :deep(.el-vl__window) { overscroll-behavior: contain; }
    .row { padding: 2px 0; box-sizing: border-box; }
    button {
      display: flex;
      align-items: center;
      gap: 10px;
      width: 100%;
      height: 100%;
      padding: 0 12px;
      border: 0;
      border-radius: var(--ui-radius);
      font: inherit;
      font-size: 13px;
      text-align: start;
      color: var(--el-text-color-secondary);
      background: transparent;
      cursor: pointer;
      svg { flex: none; vertical-align: middle; font-size: 16px; }
      .portrait {
        display: grid; place-items: center; position: relative; overflow: hidden; flex: none;
        width: 36px; height: 36px; border-radius: var(--ui-radius); background: var(--el-fill-color);
        :deep(.el-image) { position: absolute; inset: 0; }
      }
      .identity {
        flex: 1;
        min-width: 0;
        line-height: 20px;
        > * { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        strong { color: var(--el-text-color-primary); font-size: 14px; font-weight: 500; }
      }
      .total { flex: none; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .mark { flex: none; width: 16px; }
      @media (max-width: 440px) {
        gap: 6px; padding-inline: 6px 10px;
        .portrait { width: 30px; height: 30px; }
        .identity, .total { font-size: 12px; }
      }
      @media (hover: hover) and (pointer: fine) {
        &:enabled:hover { background: var(--el-fill-color-light); }
      }
      &:enabled:active { background: var(--el-fill-color); }
      &[aria-selected="true"] {
        background: var(--el-color-primary-light-9);
        .portrait, strong, .mark { color: var(--el-color-primary); }
      }
      &.active, &:focus-visible {
        outline: 2px solid var(--el-color-primary);
        outline-offset: -2px;
        &:not([aria-selected="true"]) { background: var(--el-fill-color-light); }
      }
    }
  }
}
</style>
