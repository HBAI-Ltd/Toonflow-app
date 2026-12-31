<template>
  <span class="assetLoading" :class="{ compact }" role="status" :aria-label="job ? undefined : '图片加载中'">
    <el-icon class="is-loading"><studioIcon name="loader" /></el-icon>
    <span v-if="job">{{ labels[job] }}</span>
  </span>
</template>

<script setup lang="ts">
import { ElIcon } from "element-plus";
import studioIcon from "./studioIcon.vue";
import type { ImageJob } from "./studioTypes";

const labels = { queued: "排队中", generating: "生成中", checking: "查询中", prompt: "生成提示词" };
defineProps<{ job?: ImageJob; compact?: boolean }>();
</script>

<style scoped lang="scss">
.assetLoading {
  display: flex; align-items: center; justify-content: center; flex-direction: column; gap: 6px;
  width: 100%; height: 100%; pointer-events: none; white-space: nowrap;
  font-size: 13px; line-height: 20px; color: var(--el-text-color-regular);
  .el-icon {
    color: var(--el-color-primary); font-size: 20px;
    svg { font-size: inherit; }
    @media (prefers-reduced-motion: reduce) { animation: none; }
  }
  &.compact {
    position: absolute; bottom: 4px; left: 50%; transform: translateX(-50%);
    flex-direction: row; gap: 4px; width: max-content; height: auto; padding: 2px 6px;
    background: var(--el-overlay-color-light); color: var(--el-color-white); border-radius: var(--ui-radius-small);
    .el-icon { color: inherit; font-size: 14px; }
  }
}
</style>
