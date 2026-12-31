<template>
  <section class="episodeAssets" aria-label="本集资产" @dragover.prevent="dragging = !!$event.dataTransfer?.types.includes('Files')"
    @dragleave="leave" @drop.prevent="dragging = false">
    <header>
      <nav aria-label="本集资产分类">
        <button v-for="group in groups" :key="group.tab" :aria-pressed="group.tab === tab" type="button" @click="tab = group.tab">
          {{ group.label }}<span>({{ entries.filter(item => item.asset.kind === group.kind).length }})</span>
        </button>
      </nav>
      <el-input v-if="searchable" class="assetSearch" v-model="query" size="small" clearable
        :aria-label="'搜索本集' + category.label" :placeholder="tab === 'characters' ? '搜索人物或造型' : '搜索' + category.label">
        <template #prefix><studioIcon name="search" /></template>
      </el-input>
      <small v-else-if="!ctx.imageJobs.size" title="可将本地图片直接拖到资产卡片上替换图片"><studioIcon name="upload" />拖入图片可替换</small>
      <div class="actions">
        <el-button v-if="ctx.imageJobs.size" text type="danger" title="停止当前项目的所有图片生成任务" @click="ctx.stopImages">
          停止生图 ({{ ctx.imageJobs.size }})
        </el-button>
        <el-button text :disabled="ctx.busy || !candidates.length" :title="'生成本集所有缺图的' + category.label + '，不受搜索和分页影响'" @click="batch">
          <studioIcon name="magic" />批量生成（{{ searchable ? "本类 " : "" }}{{ candidates.length }} 张）
        </el-button>
        <el-button text :disabled="bindingLocked" @click="openPool()"><studioIcon name="plus" />添加{{ category.label }}</el-button>
      </div>
    </header>
    <div v-if="items.length" ref="list" class="grid">
      <article v-for="{ asset, role, label } in items" :key="asset.id"
        @dragover.prevent="over = asset.id" @dragleave="over = undefined" @drop.prevent="drop($event, asset, role)">
        <div class="thumbnail" :aria-busy="ctx.imageJobs.has(asset.id)">
          <div class="image" :class="{ missing: !asset.path }" :title="ctx.imageJobs.has(asset.id) ? label : asset.imageError || label">
            <mediaImage v-if="asset.path" :path="asset.path" :alt="label" preview />
            <button v-else-if="!imageLocked(asset)" class="choose" type="button" :aria-label="'更换 ' + label"
              :disabled="bindingLocked" @click="openPool(asset.id)">
              <span v-if="!asset.imageError">{{ Array.from(label)[0] }}</span>
            </button>
            <assetLoading v-if="ctx.imageJobs.has(asset.id)" :job="ctx.imageJobs.get(asset.id)" :compact="!!asset.path" />
            <span v-else-if="asset.imageTaskId || asset.imageError" class="status" :class="{ compact: !!asset.path }">
              {{ asset.imageTaskId ? '待查询' : '生成失败' }}
            </span>
            <studioIcon v-else-if="role?.audioPath" name="music" class="voice" />
            <span v-if="dragging && !ctx.busy && !imageLocked(asset)" class="status drop" :class="{ active: over === asset.id }">
              {{ over === asset.id ? '松开替换' : '拖入图片替换' }}
            </span>
          </div>
          <div v-if="!imageLocked(asset)" class="tools">
            <button v-if="asset.path" type="button" :disabled="bindingLocked" title="更换资产" :aria-label="'更换 ' + label" @click="openPool(asset.id)">
              <studioIcon name="replace" />
            </button>
            <button type="button" :disabled="ctx.busy" title="生成图片" :aria-label="'生成图片 ' + label" @click="generate = asset">
              <studioIcon name="magic" />
            </button>
            <button type="button" :disabled="bindingLocked" title="从本集移除" :aria-label="'从本集移除 ' + label" @click="unlink(asset, label)">
              <studioIcon name="trash" />
            </button>
          </div>
        </div>
        <div class="name">
          <span :title="label" :class="{ outfit: role }"><strong v-if="role">{{ role.name }}</strong><assetName :name="asset.name" /></span>
          <button class="rename" type="button" :disabled="ctx.busy || imageLocked(asset)" title="编辑名称" :aria-label="'编辑名称 ' + label"
            @click="rename(asset, role)"><studioIcon name="edit" /></button>
          <el-dropdown v-if="!imageLocked(asset)" class="touchMenu" trigger="click" placement="bottom-end">
            <button type="button" :aria-label="label + ' 的更多操作'"><studioIcon name="more" /></button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item :disabled="ctx.busy" @click="generate = asset">生成图片</el-dropdown-item>
                <el-dropdown-item :disabled="bindingLocked" @click="openPool(asset.id)">更换资产</el-dropdown-item>
                <el-dropdown-item :disabled="ctx.busy" @click="rename(asset, role)">编辑名称</el-dropdown-item>
                <el-dropdown-item divided :disabled="bindingLocked" @click="unlink(asset, label)">从本集移除</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </article>
    </div>
    <p v-else role="status">{{ query.trim() ? "未找到匹配的资产" : "暂无" + category.label + "资产" }}</p>
    <el-pagination v-if="matches.length > pageSize" v-model:currentPage="page" :total="matches.length"
      :pageSize="pageSize" layout="prev, pager, next" :pagerCount="5" size="small" aria-label="本集资产分页" />
    <assetPool v-if="poolVisible" :ctx="ctx" :episode="episode" :tab="tab" selectable :selectedId="selectedId" @closed="closePool" />
    <assetEditor v-if="generate" :ctx="ctx" :assetId="generate.id" :kind="generate.kind" generateMode @closed="generate = undefined" />
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { ElButton, ElDropdown, ElDropdownItem, ElDropdownMenu, ElInput, ElMessageBox, ElPagination } from "element-plus";
import { notify } from "./notify";
import { useAssetPage } from "./assetLists";
import { assetEntries, bindAssets, drawBatch, saveAsset, type Asset, type AssetTab, type Character } from "./assets";
import { replaceDroppedImage } from "./assetUploads";
import { hasMention } from "./mentions";
import { imageModelHint, textModelHint, type Episode, type StudioContext } from "./studioTypes";
import assetEditor from "./assetEditor.vue";
import assetLoading from "./assetLoading.vue";
import assetName from "./assetName.vue";
import assetPool from "./assetPool.vue";
import mediaImage from "./mediaImage.vue";
import studioIcon from "./studioIcon.vue";

const props = defineProps<{ ctx: StudioContext; episode: Episode }>();
const groups = [
  { tab: "characters", label: "人物", kind: "outfit" },
  { tab: "scenes", label: "场景", kind: "scene" },
  { tab: "props", label: "道具", kind: "prop" },
] as const;
const entries = computed(() => {
  const items = new Map(assetEntries(props.ctx.pool).map(item => [item.asset.id, item]));
  return props.episode.assetIds.flatMap(id => items.get(id) ?? []);
});
const tab = ref<AssetTab>(groups.find(group => entries.value.some(item => item.asset.kind === group.kind))?.tab ?? "characters");
const category = computed(() => groups.find(group => group.tab === tab.value)!);
const categoryAssets = computed(() => entries.value.filter(item => item.asset.kind === category.value.kind)
  .map(({ asset, role }) => ({ asset, role, label: role ? role.name + " · " + asset.name : asset.name })));
const query = ref("");
const searchable = computed(() => categoryAssets.value.length > 8);
watch([tab, searchable], () => { query.value = ""; });
const matches = computed(() => {
  const text = query.value.trim().toLowerCase();
  return text ? categoryAssets.value.filter(item => item.label.toLowerCase().includes(text)) : categoryAssets.value;
});
const pageSize = 24;
const { items, list, page, reveal } = useAssetPage(matches, pageSize, () => tab.value + ":" + query.value);
const bindingLocked = computed(() => props.ctx.busy || props.ctx.running.has(props.episode));
const candidates = computed(() => categoryAssets.value.map(item => item.asset).filter(asset => !asset.path && !imageLocked(asset)));
const poolVisible = ref(false);
const selectedId = ref<number>();
const generate = ref<Asset>();
const dragging = ref(false);
const over = ref<number>();

function imageLocked(asset: Asset) {
  return !!asset.imageTaskId || props.ctx.imageJobs.has(asset.id);
}

function openPool(id?: number) {
  selectedId.value = id;
  poolVisible.value = true;
}

function closePool(savedId?: number) {
  poolVisible.value = false;
  if (savedId === undefined) return;
  const item = categoryAssets.value.find(entry => entry.asset.id === savedId);
  if (item && !matches.value.includes(item)) query.value = "";
  void reveal(item);
}

function leave(event: DragEvent) {
  if (!(event.relatedTarget instanceof Node && (event.currentTarget as HTMLElement).contains(event.relatedTarget))) dragging.value = false;
}

function drop(event: DragEvent, asset: Asset, role?: Character) {
  over.value = undefined;
  const file = event.dataTransfer?.files[0];
  if (!file || props.ctx.busy || imageLocked(asset)) return;
  void replaceDroppedImage(props.ctx, file, asset, role);
}

async function unlink(asset: Asset, label: string) {
  const { ctx, episode } = props;
  const used = () => episode.clips.some(clip => hasMention(clip.prompt, id => id === "A" + asset.id || id === "T" + asset.id));
  const warning = "分镜提示词仍在使用该资产，请先移除引用或直接替换资产";
  if (used()) return notify("warning", warning);
  const confirmed = await ElMessageBox.confirm("确定从本集移除「" + label + "」？全局资产和素材文件会保留。",
    "从本集移除", { confirmButtonText: "移除", cancelButtonText: "取消", type: "warning" }).then(() => true, () => false);
  if (confirmed) await ctx.run(async () => {
    if (used()) throw new Error(warning);
    await bindAssets(ctx, episode, episode.assetIds.filter(id => id !== asset.id));
  });
}

async function rename(asset: Asset, role?: Character) {
  const result = await ElMessageBox.prompt("修改后会同步更新使用该资产的剧集", "编辑名称", {
    inputValue: asset.name, inputPattern: /\S/, inputErrorMessage: "请输入名称", confirmButtonText: "保存", cancelButtonText: "取消",
  }).catch(() => undefined);
  if (result && result.value.trim() !== asset.name) {
    await props.ctx.run(() => saveAsset(props.ctx, { ...asset, name: result.value.trim() }, role));
  }
}

async function batch() {
  const items = candidates.value;
  const label = category.value.label;
  if (!items.length) return notify("warning", "暂无待生成的" + label + "资产");
  if (!props.ctx.models.image) return notify("warning", imageModelHint);
  if (!props.ctx.models.prompt && items.some(asset => !asset.prompt?.trim())) return notify("warning", textModelHint);
  await drawBatch(props.ctx, items);
}
</script>

<style scoped lang="scss">
.episodeAssets {
  max-height: var(--overviewHeight, 350px); box-sizing: border-box; container-type: inline-size;
  display: flex; flex-direction: column; gap: 8px;
  button:not(.el-button) {
    border: 0; background: transparent; color: inherit; padding: 0; font: inherit; cursor: pointer;
    &:disabled { cursor: default; }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
  }
  header {
    display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px;
    .assetSearch { flex: 1 1 124px; max-width: 180px; }
    nav {
      display: flex; gap: 2px; padding: 2px; max-width: 100%; overflow-x: auto;
      background: var(--el-fill-color-lighter);
      border: 1px solid var(--panelLine);
      border-radius: var(--ui-radius);
      button:not(.el-button) {
        font-size: 13px; color: var(--el-text-color-regular); padding: 0 8px; min-height: 26px;
        display: inline-flex; flex: none; align-items: center; gap: 4px;
        border-radius: var(--ui-radius-small); line-height: 20px; font-variant-numeric: tabular-nums;
        &:hover { color: var(--el-text-color-primary); background: var(--el-fill-color); }
        &[aria-pressed="true"] { color: var(--el-text-color-primary); background: var(--el-fill-color-darker); font-weight: 500; }
        @media (any-pointer: coarse) { min-height: 32px; }
      }
    }
    small { color: var(--el-text-color-secondary); font-size: 13px; display: flex; align-items: center; gap: 4px; }
    .actions {
      display: flex; flex-wrap: wrap; margin-inline-start: auto;
      .el-button {
        --el-button-disabled-text-color: var(--el-text-color-secondary);
        padding-inline: 6px; margin: 0;
        svg { margin-inline-end: 4px; }
      }
    }
  }
  .el-pagination { flex: none; align-self: center; max-width: 100%; overflow-x: auto; }
  .grid {
    min-height: 140px; align-content: start;
    display: grid; grid-template-columns: repeat(auto-fill, 100px); gap: 12px;
    grid-auto-rows: max-content; overflow: auto; scrollbar-width: thin;
    article {
      .thumbnail {
        position: relative;
        &:has(.image :focus-visible) {
          .image .choose:focus-visible, .image :deep(img:focus-visible) { outline: none; }
          & + .name .assetName { text-decoration: underline 2px; text-underline-offset: 2px; }
        }
        .image {
          position: relative; display: grid; place-items: center; width: 100%; aspect-ratio: 1; overflow: hidden;
          border: 1px solid var(--panelLine); border-radius: var(--ui-radius-large); background: var(--el-fill-color-lighter);
          font-size: 24px; color: var(--el-text-color-secondary);
          &.missing { border: 1px dashed var(--el-border-color); }
          &:not(.missing):hover { border-color: var(--el-color-primary); }
          .choose {
            width: 100%; height: 100%; border-radius: inherit;
            &:enabled:hover { color: var(--el-color-primary); background: var(--el-fill-color-light); }
          }
          .el-image { position: absolute; inset: 0; width: 100%; height: 100%; }
          .voice { position: absolute; right: 6px; bottom: 6px; color: var(--el-color-primary); font-size: 16px; pointer-events: none; }
          .status {
            position: absolute; inset: 0; display: grid; place-items: center; pointer-events: none;
            font-size: 13px; line-height: 20px; color: var(--el-text-color-regular);
            &.compact, &.drop { color: var(--el-color-white); background: var(--el-overlay-color-light); }
            &.compact { top: auto; bottom: 4px; inset-inline: auto; padding: 2px 6px; border-radius: var(--ui-radius-small); }
            &.drop.active { background: var(--el-color-primary); }
          }
        }
        .tools {
          display: flex; gap: 4px; position: absolute; top: 4px; inset-inline-end: 4px;
          button {
            width: 28px; height: 28px; display: grid; place-items: center;
            color: var(--el-color-white); background: var(--el-overlay-color-light); border-radius: var(--ui-radius-small);
          }
          button:enabled:hover { background: var(--el-color-primary); &:last-child { background: var(--el-color-danger); } }
          opacity: 0; pointer-events: none;
          @media (hover: none), (pointer: coarse) { display: none; }
        }
      }
      &:hover .tools, &:focus-within .tools { opacity: 1; pointer-events: auto; }
      .name {
        display: flex; font-size: 13px; align-items: center; justify-content: center; gap: 4px; margin-top: 4px; min-height: 24px;
        > span {
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 18px;
          strong {
            display: block; font-size: 13px; font-weight: 500; color: var(--el-text-color-primary);
            overflow: hidden; text-overflow: ellipsis;
          }
          &.outfit { flex: 1; font-size: 12px; color: var(--el-text-color-secondary); }
        }
        .touchMenu { display: none; }
        @media (hover: none), (pointer: coarse) {
          min-height: 32px;
          .touchMenu { display: inline-flex; flex: none; }
          .touchMenu button { width: 32px; height: 32px; font-size: 18px; }
          button.rename { display: none; }
        }
        button {
          flex: none; display: grid; place-items: center; width: 24px; height: 24px; font-size: 14px;
          color: var(--el-text-color-secondary); border-radius: var(--ui-radius-small);
          &:enabled:hover { color: var(--el-text-color-primary); background: var(--el-fill-color-light); }
          @media (any-pointer: coarse) { width: 32px; height: 32px; }
        }
      }
    }
  }
  p { margin: 0; padding: 32px 0; text-align: center; color: var(--el-text-color-secondary); }
  @container (max-width: 680px) {
    header {
      small { display: none; }
      nav button:not(.el-button) { padding-inline: 6px; gap: 2px; }
      .actions .el-button { padding-inline: 4px; font-size: 13px; }
    }
  }
  @media (any-pointer: coarse) { header small { display: none; } }
  @container (max-width: 388px) {
    header { gap: 6px; }
    header nav button:not(.el-button) { padding-inline: 6px; }
  }
}
</style>
