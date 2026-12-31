<template>
  <div v-if="viewportEmpty && !dismissed" class="canvasViewportHint" @pointerdown.stop @click.stop @dblclick.stop @wheel.stop>
    <span class="hintText" role="status">当前视窗没有节点</span>
    <el-button class="returnButton" type="primary" text @click="fitView({ duration: 250 })">返回节点</el-button>
    <el-button class="closeButton" text aria-label="关闭提示" @click="dismissed = true">
      <icon-x :size="14" aria-hidden="true" />
    </el-button>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useVueFlow } from "@vue-flow/core";
import { IconX } from "@tabler/icons-vue";
import { useFitCanvasView } from "../useCanvasView";

const props = defineProps<{ allOutside: boolean }>();
const { nodes, dimensions } = useVueFlow();
const fitView = useFitCanvasView();
const dismissed = ref(false);
const hasPendingNode = computed(() => nodes.value.some(node => !node.hidden && (node.dragging || !node.dimensions.width || !node.dimensions.height)));
const viewportEmpty = computed(() => props.allOutside && dimensions.value.width > 0 && dimensions.value.height > 0 && !hasPendingNode.value);

watch(viewportEmpty, empty => {
  if (!empty) dismissed.value = false;
});
</script>

<style scoped lang="scss">
.canvasViewportHint {
  position: absolute;
  bottom: 58px;
  left: 50%;
  z-index: 5;
  display: flex;
  align-items: center;
  gap: 6px;
  width: max-content;
  max-width: calc(100% - 32px);
  box-sizing: border-box;
  padding: 4px 4px 4px 10px;
  border: 1px solid var(--el-border-color-light);
  border-radius: var(--ui-radius-large);
  background: color-mix(in srgb, var(--el-bg-color-overlay) 70%, transparent);
  backdrop-filter: blur(6px);
  box-shadow: var(--el-box-shadow-light);
  transform: translateX(-50%);

  .hintText {
    min-width: 0;
    color: var(--el-text-color-regular);
    font-size: 12px;
    line-height: 18px;
  }

  .returnButton,
  .closeButton {
    flex-shrink: 0;
    height: 24px;
    margin: 0;
    border-radius: var(--ui-radius);

    &:focus-visible {
      outline: 2px solid var(--el-color-primary);
      outline-offset: 2px;
    }
  }

  .returnButton {
    padding: 0 6px;
    font-family: inherit;
    font-size: 12px;
    font-weight: 500;
    line-height: 18px;
  }

  .closeButton {
    width: 24px;
    padding: 0;
    color: var(--el-text-color-secondary);
  }
}

@media (any-pointer: coarse) {
  [data-canvas-layout="default"] .canvasViewportHint { bottom: 70px; }
}

.stackedControls .canvasViewportHint { bottom: 104px; }
@media (any-pointer: coarse) {
  .stackedControls .canvasViewportHint { bottom: 124px; }
}

@container canvasWorkspace (max-width: 768px) {
  .vue-flow:has(.canvasMiniMap) .canvasViewportHint { bottom: 230px; }
  .stackedControls .vue-flow:has(.canvasMiniMap) .canvasViewportHint { bottom: 284px; }
}

@container canvasWorkspace (max-width: 390px) {
  [data-agent-position="bottomRight"] .canvasViewportHint { bottom: 108px; }

  @media (max-height: 720px) {
    .sideToolbar .canvasViewportHint {
      left: calc(50% + 27px);
      max-width: calc(100% - 84px);
    }
  }
}
</style>
