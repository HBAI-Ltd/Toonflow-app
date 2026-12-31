<template>
  <el-tooltip v-if="changedParameters && !running" :content="`当前结果沿用修改前的${promptChanged ? '提示词、' : ''}${changedParameters}`"
    :trigger="['hover', 'focus', 'click']" :persistent="false" placement="top">
    <button type="button" class="promptChanged nodrag nopan" @pointerdown.stop @click.stop @dblclick.stop>
      {{ promptChanged ? '提示词和参数已改' : '参数已修改' }}
    </button>
  </el-tooltip>
  <span v-else-if="promptChanged && !running" class="promptChanged">提示词已修改</span>
  <el-tooltip :disabled="!disabledReason" :content="disabledReason" :trigger="['hover', 'focus', 'click']" :persistent="false" placement="top">
    <span class="buttonTarget" :tabindex="disabledReason ? 0 : undefined" :aria-label="disabledReason || undefined">
      <el-button
        v-bind="$attrs"
        class="sendButton"
        :disabled="!!disabledReason"
        :class="{ generateTrigger: !actionLabel }"
        :icon="actionLabel ? undefined : IconArrowUp"
        :title="disabledReason || (running ? '停止等待后，已提交的任务仍可能继续生成并扣费' : actionLabel || title)"
        :aria-label="disabledReason || actionLabel || title"
        :aria-haspopup="running && !disabledReason ? 'dialog' : undefined">
        <template v-if="actionLabel" #default>{{ actionLabel }}</template>
      </el-button>
    </span>
  </el-tooltip>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { ElButton, ElTooltip } from "element-plus";
import { IconArrowUp } from "@tabler/icons-vue";

defineOptions({ inheritAttrs: false });
const props = defineProps<{ running: boolean; pendingRecovery: boolean; title: string; disabledReason: string; promptChanged?: boolean; changedParameters?: string }>();
const actionLabel = computed(() => props.running ? "停止等待" : props.pendingRecovery ? "复查任务" : "");
</script>

<style scoped lang="scss">
.promptChanged { font-size: 12px; color: var(--el-text-color-secondary); white-space: nowrap; }
button.promptChanged {
  padding: 3px 0;
  background: transparent;
  border: none;
  cursor: help;
  &:hover, &:focus-visible { color: var(--el-text-color-primary); }
}
.buttonTarget {
  display: inline-flex;
  border-radius: var(--el-border-radius-base);
  &:focus-visible { outline: 2px solid var(--el-color-primary); }
  .sendButton:disabled { pointer-events: none; }
}
.sendButton {
  height: 32px;
  margin-left: 0;
  padding: 0 12px;
  --el-button-bg-color: var(--el-text-color-primary);
  --el-button-border-color: transparent;
  --el-button-text-color: var(--el-bg-color);
  --el-button-hover-bg-color: var(--el-text-color-regular);
  --el-button-hover-border-color: transparent;
  --el-button-hover-text-color: var(--el-bg-color);

  &.generateTrigger {
    width: 32px;
    padding: 0;
  }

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
