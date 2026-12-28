<template>
  <el-dialog class="dramaEditorDialog" v-model="visible" title="截图" width="min(94vw, max(680px, 70vw))" top="3vh" appendToBody
    :closeOnClickModal="false" @closed="emit('closed')">
    <div class="screenshotBox">
      <div class="selection">
        <el-input v-if="ctx.pool.screenshots.length > 4 || query" v-model="query" clearable placeholder="搜索名称或时间" aria-label="搜索截图">
          <template #prefix><studioIcon name="search" /></template>
        </el-input>
        <el-checkbox :modelValue="!!items.length && items.length === pageChecked" :disabled="!items.length"
          :indeterminate="!!pageChecked && pageChecked < items.length" @change="togglePage">全选本页</el-checkbox>
        <span role="status">已选 {{ checked.size }} 张</span>
        <el-button v-if="checked.size" link @click="checked.clear()">清空选择</el-button>
        <el-button plain type="danger" :disabled="!checked.size || ctx.busy" @click="remove">删除选中</el-button>
      </div>
      <div class="imageGrid" ref="imageGrid">
        <article v-for="item in items" :key="item.id" :class="{ selected: checked.has(item.id) }">
          <button type="button" :aria-pressed="checked.has(item.id)" @click="toggle(item.id)">
            <mediaImage :path="item.path" alt="" />
            <studioIcon v-if="checked.has(item.id)" class="check" name="check" />
            <span class="imageName" :title="item.name">{{ item.name }}</span>
            <time>{{ new Date(item.id).toLocaleString() }}</time>
          </button>
          <el-button text :aria-label="'预览 ' + item.name" @click="preview = item">预览</el-button>
        </article>
        <p v-if="!items.length" class="empty">{{ query.trim() ? "未找到匹配的截图" : "暂无截图" }}</p>
      </div>
      <div v-if="filtered.length > pageSize" class="pagination">
        <el-pagination v-model:currentPage="page" :total="filtered.length" :pagerCount="5"
          :pageSize="pageSize" layout="prev, pager, next" size="small" aria-label="截图分页" />
      </div>
    </div>
    <el-dialog class="dramaEditorDialog" v-if="preview" :modelValue="true" :title="preview.name" width="min(92vw, 1100px)" appendToBody alignCenter @close="preview = undefined">
      <div class="screenshotPreview"><mediaImage :path="preview.path" :alt="preview.name" /></div>
    </el-dialog>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, shallowReactive } from "vue";
import { ElButton, ElCheckbox, ElDialog, ElInput, ElMessageBox, ElPagination } from "element-plus";
import { useAssetPage } from "./assetLists";
import studioIcon from "./studioIcon.vue";
import { notify } from "./notify";
import mediaImage from "./mediaImage.vue";
import { hasMention } from "./mentions";
import type { StudioContext } from "./studioTypes";
import type { Screenshot } from "./video";

const { ctx } = defineProps<{ ctx: StudioContext }>();
const emit = defineEmits<{ closed: [] }>();
const visible = ref(true);
const pageSize = 10;
const checked = shallowReactive(new Set<number>());
const query = ref("");
const preview = ref<Screenshot>();
const filtered = computed(() => {
  const keyword = query.value.trim().toLowerCase();
  if (!keyword) return ctx.pool.screenshots;
  return ctx.pool.screenshots.filter(item => item.name.toLowerCase().includes(keyword)
    || new Date(item.id).toLocaleString().toLowerCase().includes(keyword));
});
const { list: imageGrid, page, items } = useAssetPage(filtered, pageSize, () => query.value);
const pageChecked = computed(() => items.value.filter(item => checked.has(item.id)).length);

function togglePage(value: boolean | string | number) {
  for (const { id } of items.value) {
    if (value) checked.add(id);
    else checked.delete(id);
  }
}

function toggle(id: number) {
  if (checked.has(id)) checked.delete(id);
  else checked.add(id);
}

async function remove() {
  const ids = new Set(checked);
  const hidden = ids.size - pageChecked.value;
  const used = ctx.episodes.find(episode => episode.clips.some(clip =>
    hasMention(clip.prompt, id => id.startsWith("S") && ids.has(Number(id.slice(1))))));
  if (used) return notify("warning", "「" + used.name + "」的提示词仍在使用所选截图，请先移除引用");
  const range = hidden ? "其中 " + hidden + " 张不在当前页。" : "";
  const confirmed = await ElMessageBox.confirm("从截图库移除选中的 " + ids.size + " 张截图？" + range + "原图文件会保留。", "删除选中", {
    confirmButtonText: "删除", cancelButtonText: "取消", type: "warning",
  }).then(() => true, () => false);
  if (!confirmed) return;
  await ctx.run(async () => {
    await ctx.savePool(() => ({ screenshots: ctx.pool.screenshots.filter(item => !ids.has(item.id)) }));
    checked.clear();
  });
}
</script>

<style scoped lang="scss">
.screenshotBox {
  .selection {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    .el-input { flex: 1 0 160px; max-width: 260px; }
    .el-checkbox, .el-button { margin: 0; }
    span { font-size: 13px; color: var(--el-text-color-secondary); }
    .el-button--danger { margin-inline-start: auto; }
    @media (max-width: 560px) { .el-input { flex-basis: 100%; max-width: none; } }
  }
  .imageGrid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(180px, 100%), 1fr));
    grid-auto-rows: max-content;
    gap: 12px;
    max-height: min(66dvh, max(180px, calc(var(--appContentHeight, 100dvh) - 228px)));
    overflow: auto;
    margin-block: 16px;
    .empty { grid-column: 1 / -1; padding: 40px 0; text-align: center; color: var(--el-text-color-secondary); }
    article {
      position: relative;
      border: 1px solid var(--el-border-color-lighter);
      border-radius: var(--ui-radius-large);
      text-align: end;
      padding-bottom: 4px;
      &:hover { background: var(--el-fill-color-lighter); border-color: var(--el-border-color); }
      &.selected { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
      button:not(.el-button) {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        width: 100%;
        text-align: start;
        gap: 4px;
        padding: 8px 8px 4px;
        cursor: pointer;
        border: 0;
        border-radius: inherit;
        background: transparent;
        color: var(--el-text-color-primary);
        font: inherit;
        &:disabled { cursor: default; }
        &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
        .el-image { width: 100%; height: 144px; background: var(--el-fill-color-lighter); border-radius: var(--ui-radius); }
        .check {
          position: absolute; inset-inline-start: 14px; top: 14px; width: 22px; height: 22px; padding: 4px;
          border-radius: 50%; background: var(--el-color-primary); color: var(--el-color-white);
        }
        .imageName { margin-top: 4px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
        time { color: var(--el-text-color-secondary); font-size: 13px; }
      }
      .el-button { margin-inline-end: 4px; }
    }
  }
  .pagination {
    display: flex;
    overflow-x: auto;
    .el-pagination { margin-inline: auto; }
  }
}
.screenshotPreview .el-image { width: 100%; height: 70dvh; }
</style>
