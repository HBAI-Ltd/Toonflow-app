<template>
  <span v-if="promptChanged && !running" class="promptChanged">提示词已修改</span>
  <el-tooltip :disabled="!disabledReason" :content="disabledReason" :trigger="['hover', 'focus', 'click']" :persistent="false" placement="top">
    <span class="buttonTarget" :tabindex="disabledReason ? 0 : undefined" :aria-label="disabledReason || undefined">
      <el-button
        v-bind="$attrs"
        class="sendButton"
        :disabled="!!disabledReason"
        :class="{ generateTrigger: !running && !pendingRecovery }"
        :icon="running ? IconPlayerStopFilled : IconArrowUp"
        :title="disabledReason || title"
        :aria-label="disabledReason || title" />
    </span>
  </el-tooltip>
</template>

<script setup lang="ts">
import { ElButton, ElTooltip } from "element-plus";
import { IconArrowUp, IconPlayerStopFilled } from "@tabler/icons-vue";

defineOptions({ inheritAttrs: false });
defineProps<{ running: boolean; pendingRecovery: boolean; title: string; disabledReason: string; promptChanged?: boolean }>();
</script>

<style scoped lang="scss">
.promptChanged { font-size: 12px; color: var(--el-text-color-secondary); white-space: nowrap; }
.buttonTarget {
  display: inline-flex;
  border-radius: var(--el-border-radius-base);
  &:focus-visible { outline: 2px solid var(--el-color-primary); }
  .sendButton:disabled { pointer-events: none; }
}
.sendButton {
  width: 32px;
  height: 32px;
  margin-left: 0;
  padding: 0;
  --el-button-bg-color: var(--el-text-color-primary);
  --el-button-border-color: transparent;
  --el-button-text-color: var(--el-bg-color);
  --el-button-hover-bg-color: var(--el-text-color-regular);
  --el-button-hover-border-color: transparent;
  --el-button-hover-text-color: var(--el-bg-color);

  @media (prefers-reduced-motion: no-preference) {
    :deep(.el-icon) {
      transition: transform 160ms var(--pressEase, cubic-bezier(0.34, 1.56, 0.64, 1));
    }

    &.generateTrigger:enabled:active:not(:focus-visible) :deep(.el-icon) {
      transform: translateY(1px) scale(0.92);
      transition: transform 45ms ease-out;
    }
  }
}
</style>
