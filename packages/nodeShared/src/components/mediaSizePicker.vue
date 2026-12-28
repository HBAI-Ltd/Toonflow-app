<template>
  <el-popover v-model:visible="settingsVisible" trigger="click" :placement="below ? 'bottom-start' : 'top-start'"
    :width="below && sizes.length < 3 && ratios.length < 4 ? 'min(228px, calc(100vw - 24px))' : 'min(340px, calc(100vw - 24px))'"
    :disabled="disabled" :showArrow="false" :popperStyle="{ padding: '14px' }">
    <template #reference>
      <el-button ref="trigger" class="settingsButton" text size="small" :disabled="disabled" :aria-expanded="settingsVisible"
        :aria-label="label + '分辨率和比例'" :title="invalid ? '请重新选择分辨率和比例' : adjustment || label + '分辨率和比例'" @keydown.esc="closePicker">
        <span v-if="invalid" class="invalid">重选规格</span>
        <template v-else>
          <span class="ratioShape" :style="ratioStyle(ratio)" aria-hidden="true" />
          <span class="parameters" :class="{ adjusted: adjustment }" aria-live="polite">{{ adjustment || [ratio, size, suffix].filter(Boolean).join(" · ") }}</span>
        </template>
        <component v-if="!below" :is="settingsVisible ? IconChevronDown : IconChevronUp" :size="14" aria-hidden="true" />
      </el-button>
    </template>
    <div class="generationSettings nodrag nopan nowheel" @pointerdown.stop @mousedown.stop @dblclick.stop @keydown.stop @keydown.esc="closePicker" @wheel.stop>
      <div v-if="sizes.length" class="sectionLabel">分辨率</div>
      <el-radio-group v-if="sizes.length" v-model="size" class="sizeOptions" :disabled="disabled" :aria-label="label + '分辨率'">
        <el-radio-button v-for="item in sizes" :key="item" :value="item">{{ item }}</el-radio-button>
      </el-radio-group>
      <div class="sectionLabel">比例</div>
      <mediaRatioOptions v-model:ratio="ratio" :ratios="ratios" :disabled="disabled"
        :ratioStyle="ratioStyle" :aria-label="label + '比例'" />
      <slot />
    </div>
  </el-popover>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { ElButton, ElPopover, ElRadioGroup, ElRadioButton, type ButtonInstance } from "element-plus";
import { IconChevronDown, IconChevronUp } from "@tabler/icons-vue";
import mediaRatioOptions from "./mediaRatioOptions.vue";

defineProps<{ label: string; sizes: string[]; ratios: string[]; suffix?: string; below?: boolean; disabled?: boolean; invalid?: boolean; adjustment?: string }>();
const trigger = ref<ButtonInstance>();
const settingsVisible = ref(false);
const size = defineModel<string>("size", { required: true });
const ratio = defineModel<string>("ratio", { required: true });

function closePicker(event: KeyboardEvent) {
  if (!settingsVisible.value) return;
  event.stopPropagation();
  settingsVisible.value = false;
  trigger.value?.ref?.focus();
}

function ratioStyle(value: string) {
  const [width = 1, height = 1] = value.split(":").map(Number);
  return { width: `${16 * Math.min(width / height, 1)}px`, height: `${16 * Math.min(height / width, 1)}px` };
}
</script>

<style scoped lang="scss">
.ratioShape {
  display: inline-block;
  flex-shrink: 0;
  border: 1px solid currentColor;
  border-radius: 2px;
  box-sizing: border-box;
}

.settingsButton {
  max-width: 100%;
  :deep(> span) { min-width: 0; gap: 6px; }
  .parameters {
    overflow: hidden;
    text-overflow: ellipsis;
    &.adjusted { color: var(--el-color-primary); font-weight: 600; }
  }
  .invalid { color: var(--el-color-warning); }
}

.generationSettings {
  text-align: start;
  max-height: min(460px, 60vh);
  overflow-y: auto;
  .sectionLabel {
    margin-bottom: 8px;
    color: var(--el-text-color-secondary);
    font-size: 12px;
    font-weight: 500;
  }

  .sizeOptions {
    display: flex;
    gap: 8px;
    margin-bottom: 14px;
    .el-radio-button {
      flex: 1;
      --el-radio-button-checked-bg-color: var(--el-fill-color);
      --el-radio-button-checked-text-color: var(--el-text-color-primary);
      --el-radio-button-checked-border-color: var(--el-text-color-regular);

      :deep(.el-radio-button__inner) {
        width: 100%;
        padding: 8px 12px;
        border: 1px solid var(--el-border-color);
        border-radius: var(--el-border-radius-base);
        box-shadow: none;

        &:hover { color: var(--el-text-color-primary); }
      }

      &.is-active :deep(.el-radio-button__inner) {
        border-color: var(--el-text-color-regular);
      }
    }
  }

  .ratioOptions {
    grid-template-columns: repeat(auto-fit, minmax(min(52px, 100%), 1fr));
  }
}
</style>
