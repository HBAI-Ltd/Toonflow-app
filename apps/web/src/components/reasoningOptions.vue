<template>
  <div class="reasoningSettings">
    <div class="reasoningGrid" role="radiogroup" aria-label="思考强度" :aria-describedby="hintId"
      :style="{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }">
      <label v-for="value in options" :key="value" class="reasoningOption">
        <input type="radio" :name="groupId" :value="value" :checked="modelValue === value" :disabled="disabled"
          @change="emit('update:modelValue', value)" />
        <span class="reasoningOptionLabel">{{ reasoningLabels[value] }}</span>
      </label>
    </div>
    <div :id="hintId" class="reasoningHint">默认由模型决定</div>
  </div>
</template>

<script lang="ts">
import type { ThinkingLevel } from "@toonflow/contracts/modelReasoning";

export const reasoningLabels: Record<ThinkingLevel | "", string> = {
  "": "默认", off: "关闭", minimal: "最小", low: "低", medium: "中", high: "高", xhigh: "极高", max: "最高",
};
</script>

<script setup lang="ts">
import { computed, useId } from "vue";

const props = defineProps<{ modelValue: string; levels: readonly ThinkingLevel[]; disabled?: boolean }>();
const emit = defineEmits<{ "update:modelValue": [level: ThinkingLevel | ""] }>();
const groupId = useId();
const hintId = `${groupId}Hint`;
const options = computed<(ThinkingLevel | "")[]>(() => ["", ...props.levels]);
const columns = computed(() => options.value.length > 4 ? Math.ceil(options.value.length / 2) : options.value.length);
</script>

<style scoped lang="scss">
.reasoningSettings {
  width: 100%;

  .reasoningGrid {
    display: grid;
    gap: 6px;

    .reasoningOption {
      position: relative;
      min-width: 0;

      input {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);

        &:checked + .reasoningOptionLabel {
          border-color: var(--el-color-primary-light-5);
          background: var(--el-color-primary-light-9);
          color: var(--el-color-primary);
          font-weight: 600;
        }
        &:focus-visible + .reasoningOptionLabel {
          outline: 2px solid var(--el-color-primary);
          outline-offset: 2px;
        }
        &:disabled + .reasoningOptionLabel {
          opacity: .5;
          cursor: not-allowed;
        }
      }
      .reasoningOptionLabel {
        display: flex;
        align-items: center;
        justify-content: center;
        min-height: 32px;
        padding: 4px 8px;
        border: 1px solid var(--el-border-color-lighter);
        border-radius: var(--el-border-radius-base);
        background: var(--el-fill-color-light);
        color: var(--el-text-color-regular);
        font-size: 12px;
        line-height: 20px;
        cursor: pointer;
        transition: background-color .15s, border-color .15s, color .15s;
      }
      &:hover input:not(:disabled) + .reasoningOptionLabel {
        border-color: var(--el-color-primary-light-5);
        color: var(--el-color-primary);
      }
    }
  }
  .reasoningHint {
    margin-top: 8px;
    color: var(--el-text-color-secondary);
    font-size: 12px;
    line-height: 18px;
  }
}
</style>
