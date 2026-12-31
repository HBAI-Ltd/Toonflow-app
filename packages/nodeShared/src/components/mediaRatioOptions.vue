<template>
  <div class="ratioOptions" role="group">
    <el-button v-for="item in ratios" :key="item" class="ratioButton" :disabled="disabled"
      :aria-label="`比例 ${item}`" :aria-pressed="ratio === item" @click="selectRatio(item)">
      <span class="ratioContent">
        <span class="ratioShape" :style="ratioStyle(item)" aria-hidden="true" :class="{ popping: animatedRatio === item }"
          @animationend="finishPop(item)" @animationcancel="finishPop(item)" />
        <span>{{ item }}</span>
      </span>
    </el-button>
  </div>
</template>

<script setup lang="ts">
import { nextTick, ref, type CSSProperties } from "vue";
import { ElButton } from "element-plus";

defineProps<{ ratios: string[]; disabled?: boolean; ratioStyle: (value: string) => CSSProperties }>();
const ratio = defineModel<string>("ratio", { required: true });
const animatedRatio = ref<string>();

async function selectRatio(item: string) {
  if (ratio.value === item) return;
  ratio.value = item;
  await nextTick();
  if (ratio.value === item && matchMedia("(prefers-reduced-motion: no-preference)").matches) animatedRatio.value = item;
}

function finishPop(item: string) {
  if (animatedRatio.value === item) animatedRatio.value = undefined;
}
</script>

<style scoped lang="scss">
.ratioOptions {
  display: grid;
  gap: 8px;

  .ratioButton {
    height: 60px;
    margin: 0;
    padding: 8px 4px;
    color: var(--el-text-color-secondary);
    --el-button-bg-color: var(--el-fill-color-light);
    --el-button-hover-bg-color: var(--el-fill-color);
    --el-button-hover-text-color: var(--el-text-color-primary);
    --el-button-hover-border-color: var(--el-border-color-darker);

    &[aria-pressed="true"] {
      color: var(--el-text-color-primary);
      border-color: var(--el-text-color-regular);
      background: var(--el-fill-color);

      @media (prefers-reduced-motion: no-preference) {
        .ratioShape.popping { animation: iconPop 180ms ease-out; }
      }
    }

    .ratioContent {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
      font-size: 12px;

      .ratioShape {
        display: inline-block;
        flex-shrink: 0;
        border: 1px solid currentColor;
        border-radius: 2px;
        box-sizing: border-box;
      }
    }
  }
}
</style>
