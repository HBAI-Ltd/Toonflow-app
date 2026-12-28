<template>
  <el-popover v-model:visible="settingsVisible" trigger="click" placement="top-start" width="min(340px, calc(100vw - 24px))" :disabled="disabled" :showArrow="false" :popperStyle="{ padding: '14px' }">
    <template #reference>
      <el-button class="settingsButton" text size="small" :disabled="disabled" :aria-expanded="settingsVisible" aria-label="视频生成设置" :title="adjustment || undefined">
        <span class="ratioShape" :style="ratioStyle(ratio)" aria-hidden="true" />
        <span class="parameters" :class="{ adjusted: adjustment }" aria-live="polite">{{ adjustment || [ratio, resolution, duration && !retake ? `${duration}秒` : ''].filter(Boolean).join(' · ') }}</span>
        <component :is="settingsVisible ? IconChevronDown : IconChevronUp" :size="14" aria-hidden="true" />
      </el-button>
    </template>
    <div class="generationSettings nodrag nopan nowheel" @pointerdown.stop @mousedown.stop @dblclick.stop @keydown.stop @wheel.stop>
      <div v-if="modes.length" class="sectionLabel">生成模式</div>
      <el-select v-if="modes.length" v-model="mode" :disabled="disabled" :teleported="false" aria-label="视频生成模式"
        @pointerdown="inlineReasons = $event.pointerType !== 'mouse'" @keydown.capture="inlineReasons = true">
        <el-option v-for="item in modes" :key="item.value" class="modeOption" :value="item.value" :label="item.label"
          :disabled="!!item.reason" :aria-label="item.reason ? `${item.label}，${item.reason}` : item.label" @pointerdown.stop>
          <el-tooltip v-if="item.reason && !inlineReasons" :content="item.reason" placement="right" :fallbackPlacements="['left', 'top', 'bottom']"
            :showArrow="false" :enterable="false" :hideAfter="0" :popperStyle="modeTooltipStyle">
            <span class="modeLabel">{{ item.label }}</span>
          </el-tooltip>
          <span v-else class="modeLabel">{{ item.label }}<span v-if="item.reason" class="modeReason">{{ item.reason }}</span></span>
        </el-option>
      </el-select>
      <div v-if="durations.length || resolutions.length" class="outputOptions">
        <div v-if="durations.length" class="outputField">
          <div class="sectionLabel">时长</div>
          <el-select v-model="duration" :disabled="disabled" :teleported="false" aria-label="视频时长">
            <el-option v-for="item in durations" :key="item" :value="item" :label="`${item}秒`" />
          </el-select>
        </div>
        <div v-if="resolutions.length" class="outputField">
          <div class="sectionLabel">分辨率</div>
          <el-select v-model="resolution" :disabled="disabled" :teleported="false" aria-label="视频分辨率">
            <el-option v-for="item in resolutions" :key="item" :value="item" :label="item" />
          </el-select>
        </div>
      </div>
      <div v-if="ratios.length && !retake" class="sectionLabel">视频比例</div>
      <mediaRatioOptions v-if="ratios.length && !retake" v-model:ratio="ratio" :ratios="ratios" :disabled="disabled"
        :ratioStyle="ratioStyle" aria-label="视频比例" />
      <div v-if="model?.audio === 'optional'" class="audioOption">
        <span class="sectionLabel">生成音频</span>
        <el-switch v-model="generateAudio" :disabled="disabled" aria-label="生成音频" />
      </div>
      <modelForm v-model="other" :rules="model?.rules" :disabled="disabled" />
    </div>
  </el-popover>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { ElButton, ElPopover, ElSelect, ElOption, ElSwitch, ElTooltip } from "element-plus";
import { IconChevronDown, IconChevronUp } from "@tabler/icons-vue";
import type { NodeMediaModel } from "@toonflow/nodes-scaffold/runtime";
import modelForm from "@toonflow/node-shared/modelForm";
import mediaRatioOptions from "@toonflow/node-shared/mediaRatioOptions";

// 片段重拍的时长由选区决定、比例跟随原视频，不提供这两项选择。
const props = defineProps<{
  model?: NodeMediaModel;
  adjustment?: string;
  disabled?: boolean;
  ratios: string[];
  retake?: boolean;
  getModeDisabledReason: (mode: string | string[]) => string;
}>();
const settingsVisible = ref(false);
// 方向键会跳过禁用项，键盘和触屏操作时在选项内直接说明原因。
const inlineReasons = ref(true);
const modeTooltipStyle = {
  maxWidth: "min(280px, calc(100vw - 24px))",
  background: "var(--el-color-black)",
  color: "var(--el-color-white)",
  border: "none",
};
const duration = defineModel<number | undefined>("duration", { required: true });
const resolution = defineModel<string>("resolution", { required: true });
const ratio = defineModel<string>("ratio", { required: true });
const mode = defineModel<string>("mode", { required: true });
const generateAudio = defineModel<boolean>("generateAudio", { required: true });
const other = defineModel<Record<string, unknown>>("other", { required: true });
const modeLabels: Record<string, string> = {
  text: "文生视频", singleImage: "单图参考", startEndRequired: "首尾帧必填", endFrameOptional: "尾帧可选", startFrameOptional: "首帧可选",
};
const modes = computed(() => (props.model?.mode ?? []).map(item => ({
  value: JSON.stringify(item),
  label: Array.isArray(item) ? "混合参考" : modeLabels[item] ?? item,
  reason: props.getModeDisabledReason(item),
})));
const mappings = computed(() => props.model?.durationResolutionMap ?? []);
const durations = computed(() => props.retake ? [] : [...new Set(mappings.value.flatMap(item => item.duration))].sort((a, b) => a - b));
const resolutions = computed(() => resolutionsFor(duration.value));

function resolutionsFor(value: number | undefined) {
  return [...new Set(mappings.value.filter(item => value !== undefined && item.duration.includes(value)).flatMap(item => item.resolution))];
}

function ratioStyle(value: string) {
  const [width, height] = value.split(":").map(Number);
  const aspect = width / height;
  if (!Number.isFinite(aspect) || aspect <= 0) return { display: "none" };
  return { width: `${16 * Math.min(aspect, 1)}px`, height: `${16 * Math.min(1 / aspect, 1)}px` };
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
  min-width: 0;
  flex-shrink: 0;
  max-width: min(100%, 48vw);
  :deep(> span) { min-width: 0; gap: 6px; }
  .parameters {
    overflow: hidden;
    text-overflow: ellipsis;
    &.adjusted { color: var(--el-color-primary); font-weight: 600; }
  }
}

.generationSettings {
  text-align: left;

  .sectionLabel {
    margin-bottom: 8px;
    color: var(--el-text-color-secondary);
    font-size: 12px;
    font-weight: 500;
  }

  > .el-select { margin-bottom: 14px; }

  .modeOption {
    height: auto;
    padding: 0;

    .modeLabel {
      display: block;
      padding: 0 20px;
      white-space: normal;
      overflow-wrap: anywhere;

      .modeReason {
        display: block;
        padding-bottom: 8px;
        color: var(--el-text-color-regular);
        font-size: 12px;
        font-weight: 400;
        line-height: 1.5;
      }
    }
  }

  .outputOptions {
    display: flex;
    gap: 12px;
    margin-bottom: 14px;
    .outputField { flex: 1; min-width: 0; }
  }

  .ratioOptions {
    grid-template-columns: repeat(5, minmax(0, 1fr));
  }

  .audioOption {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-top: 14px;
    .sectionLabel { margin: 0; }
  }
}
</style>
