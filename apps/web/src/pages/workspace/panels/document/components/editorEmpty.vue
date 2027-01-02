<template>
  <div class="editorEmpty" role="status" aria-label="文档空状态">
    <icon-file-text class="emptyIcon" :size="48" stroke="1.2" aria-hidden="true" />
    <p class="emptyTitle">尚未打开文档</p>
    <p class="emptyDescription">{{ canCreate ? "从左侧文件树选择文件或画布节点" : "请先选择工作目录，再新建文档" }}</p>
    <div class="emptyActions">
      <el-button type="primary" :disabled="!canCreate" title="在工作区新建文档" @click="createEntry(false)">新建文档</el-button>
      <el-button :disabled="!canCreate" title="在工作区新建文件夹" @click="createEntry(true)">新建文件夹</el-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, type ShallowRef } from "vue";
import { IconFileText } from "@tabler/icons-vue";

const createEntryRef = inject<ShallowRef<((folder: boolean) => void) | undefined>>("documentCreateEntry");
const canCreate = computed(() => !!createEntryRef?.value);

function createEntry(folder: boolean) {
  createEntryRef?.value?.(folder);
}
</script>

<style scoped lang="scss">
.editorEmpty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  padding: 16px 8px;
  text-align: center;
  color: var(--el-text-color-secondary);

  .emptyIcon { color: var(--el-text-color-placeholder); }
  .emptyTitle { margin: 18px 0 8px; font-size: 16px; font-weight: 500; color: var(--el-text-color-regular); }
  .emptyDescription { margin: 0; font-size: 13px; line-height: 1.6; }
  .emptyActions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
    max-width: 100%;
    margin-top: 18px;

    :deep(.el-button) {
      max-width: 100%;
      margin-left: 0;
    }
  }
}
</style>
