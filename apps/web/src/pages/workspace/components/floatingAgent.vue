<template>
  <teleport to="body">
    <aside
      v-bind="$attrs"
      v-show="visible"
      id="agentPanel"
      class="floatingAgent"
      :class="{ docked, dragging: interaction?.mode === 'move' }"
      :style="panelStyle"
      aria-label="AI 对话"
      @pointerdown="startMenuMove"
      @pointermove="moveInteraction"
      @pointerup="stopInteraction"
      @pointercancel="stopInteraction"
      @lostpointercapture="stopInteraction">
      <div
        v-for="handle in resizeHandles"
        :key="handle.edge"
        class="resizeHandle"
        :class="handle.edge"
        role="separator"
        :aria-label="handle.label"
        :aria-orientation="handle.edge === 'bottom' ? 'horizontal' : 'vertical'"
        :aria-valuemin="Math.min(handle.edge === 'bottom' ? 240 : 320, resizeLimit(handle.edge))"
        :aria-valuemax="resizeLimit(handle.edge)"
        :aria-valuenow="handle.edge === 'bottom' ? height : width"
        tabindex="0"
        @pointerdown.stop="startInteraction($event, handle.edge)"
        @keydown="resizeWithKeyboard($event, handle.edge)" />
      <component :is="agentComponent" v-if="agentComponent" v-model="visible">
        <template #menuActions>
          <el-button
            text
            circle
            :aria-label="docked ? '切换为悬浮' : '停靠到右侧'"
            :title="docked ? '切换为悬浮' : '停靠到右侧'"
            @click="docked = !docked">
            <icon-app-window-bottom-right v-if="docked" :size="17" aria-hidden="true" />
            <icon-layout-sidebar-right v-else :size="17" aria-hidden="true" />
          </el-button>
        </template>
      </component>
      <div v-else-if="visible" class="agentLoading" role="status" aria-live="polite">
        {{ agentLoadError || translate("正在加载 AI 对话…") }}
      </div>
    </aside>
  </teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, shallowRef, watch, type Component } from "vue";
import { IconLayoutSidebarRight, IconAppWindowBottomRight } from "@tabler/icons-vue";
import { translate } from "@toonflow/i18n/vue";

const visible = defineModel<boolean>({ default: false });
// ACT: 对话组件按首次打开懒加载，避免工作区首屏承担完整聊天与编辑器体积。
const agentComponent = shallowRef<Component>();
const agentLoadError = ref("");
watch(visible, async value => {
  if (!value || agentComponent.value) return;
  agentLoadError.value = "";
  try {
    const module = await import("@/components/agent/index.vue");
    agentComponent.value = module.default;
  } catch {
    agentLoadError.value = translate("AI 对话加载失败，请重试");
  }
}, { immediate: true });
const emit = defineEmits<{ resize: [width: number]; overlay: [width: number] }>();
const docked = ref(false);
const viewport = reactive({ width: window.innerWidth, height: window.innerHeight });
const gap = computed(() => Math.min(15, viewport.width / 2, viewport.height / 2));
const maxWidth = computed(() => Math.max(0, docked.value ? viewport.width * 0.45 : viewport.width - gap.value * 2));
const preferredWidth = ref(420);
const width = computed(() => Math.min(preferredWidth.value, maxWidth.value));
const preferredHeight = ref<number>();
const height = computed(() =>
  docked.value ? viewport.height : Math.min(preferredHeight.value ?? viewport.height * 0.8, viewport.height - gap.value * 2)
);
const resizeHandles = computed(
  () =>
    [
      { edge: "left", label: "从左侧调整对话宽度" },
      ...(docked.value
        ? []
        : [
            { edge: "right", label: "从右侧调整对话宽度" },
            { edge: "bottom", label: "从下方调整对话高度" },
          ]),
    ] as { edge: ResizeEdge; label: string }[]
);
const right = ref(15);
const bottom = ref(15);
const left = computed(() => Math.max(gap.value, Math.min(viewport.width - width.value - right.value, viewport.width - gap.value - width.value)));
const top = computed(() => Math.max(gap.value, Math.min(viewport.height - height.value - bottom.value, viewport.height - gap.value - height.value)));
const panelStyle = computed(() => ({
  left: `${docked.value ? viewport.width - width.value : left.value}px`,
  top: `${docked.value ? 0 : top.value}px`,
  width: `${width.value}px`,
  height: `${height.value}px`,
}));
const interaction = shallowRef<{
  mode: "move" | ResizeEdge;
  pointerId: number;
  element: HTMLElement;
  x: number;
  y: number;
  left: number;
  top: number;
  right: number;
  width: number;
  height: number;
}>();
type ResizeEdge = "left" | "right" | "bottom";

function movePanel(x: number, y: number) {
  right.value = viewport.width - width.value - Math.max(gap.value, Math.min(x, viewport.width - gap.value - width.value));
  bottom.value = viewport.height - height.value - Math.max(gap.value, Math.min(y, viewport.height - gap.value - height.value));
}

function resizeAnchor(edge: ResizeEdge) {
  if (docked.value) return viewport.width;
  return edge === "left" ? left.value + width.value : edge === "right" ? left.value : top.value;
}

function resizeLimit(edge: ResizeEdge, anchor = resizeAnchor(edge)) {
  if (edge === "left") return Math.min(maxWidth.value, anchor - (docked.value ? 0 : gap.value));
  return Math.max(0, (edge === "right" ? viewport.width : viewport.height) - gap.value - anchor);
}

function resizePanel(edge: ResizeEdge, value: number, anchor = resizeAnchor(edge)) {
  const x = left.value;
  const y = top.value;
  const limit = resizeLimit(edge, anchor);
  const size = Math.min(limit, Math.max(Math.min(edge === "bottom" ? 240 : 320, limit), value));
  if (edge === "bottom") preferredHeight.value = size;
  else preferredWidth.value = size;
  if (!docked.value) movePanel(edge === "left" ? anchor - width.value : edge === "right" ? anchor : x, edge === "bottom" ? anchor : y);
}

function resizeWithKeyboard(event: KeyboardEvent, edge: ResizeEdge) {
  const keys = edge === "bottom" ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
  const direction = keys.indexOf(event.key);
  if (direction < 0) return;
  event.preventDefault();
  const delta = (direction === 0 ? -16 : 16) * (edge === "left" ? -1 : 1);
  resizePanel(edge, (edge === "bottom" ? height.value : width.value) + delta);
}

function startMenuMove(event: PointerEvent) {
  const target = event.target as HTMLElement;
  if (!target.closest(".agentMenu") || target.closest("button, input, textarea, select, a, [contenteditable], .el-input, .conversationTitle")) return;
  startInteraction(event, "move");
}

function startInteraction(event: PointerEvent, mode: "move" | ResizeEdge) {
  if (event.button !== 0 || interaction.value || (docked.value && mode !== "left")) return;
  event.preventDefault();
  const element = event.currentTarget as HTMLElement;
  element.setPointerCapture(event.pointerId);
  interaction.value = {
    mode,
    pointerId: event.pointerId,
    element,
    x: event.clientX,
    y: event.clientY,
    left: left.value,
    top: top.value,
    right: docked.value ? viewport.width : left.value + width.value,
    width: width.value,
    height: height.value,
  };
}

function moveInteraction(event: PointerEvent) {
  const current = interaction.value;
  if (!current || current.pointerId !== event.pointerId) return;
  if (current.mode === "move") movePanel(current.left + event.clientX - current.x, current.top + event.clientY - current.y);
  else if (current.mode === "left") resizePanel("left", current.width + current.x - event.clientX, current.right);
  else if (current.mode === "right") resizePanel("right", current.width + event.clientX - current.x, current.left);
  else resizePanel("bottom", current.height + event.clientY - current.y, current.top);
}

function stopInteraction(event?: PointerEvent) {
  const current = interaction.value;
  if (event && current?.pointerId !== event.pointerId) return;
  interaction.value = undefined;
  if (current?.element.hasPointerCapture(current.pointerId)) current.element.releasePointerCapture(current.pointerId);
  if (current?.element === document.activeElement) current.element.blur();
}

function resizeViewport() {
  stopInteraction();
  viewport.width = window.innerWidth;
  viewport.height = window.innerHeight;
}

watch([visible, docked], () => stopInteraction());
watch(
  () => (visible.value && docked.value ? width.value : 0),
  (value) => emit("resize", value),
  { immediate: true }
);
// 悬浮模式下面板仍固定在工作区右侧，非画布面板按此宽度预留空间，避免遮挡其操作按钮
// ACT: 若用户把悬浮面板拖离右侧，预留区域仍留在右边，绝不会遮挡只是留白，后续按需改为跟随位置
watch(
  () => (visible.value ? width.value + (docked.value ? 0 : gap.value) : 0),
  (value) => emit("overlay", value),
  { immediate: true }
);
// 任务中心等全局悬浮按钮避让对话面板，避免压在输入区上；窄屏空间不足时不外移，由层级保证面板在上。
watch(
  () => {
    if (!visible.value) return 0;
    return viewport.width - width.value - gap.value * 2 >= 80 ? width.value + (docked.value ? 0 : gap.value) : 0;
  },
  inset => {
    if (inset > 0) document.documentElement.style.setProperty("--agentPanelInset", `${inset}px`);
    else document.documentElement.style.removeProperty("--agentPanelInset");
  },
  { immediate: true }
);
window.addEventListener("resize", resizeViewport);
onBeforeUnmount(() => {
  stopInteraction();
  window.removeEventListener("resize", resizeViewport);
  document.documentElement.style.removeProperty("--agentPanelInset");
});
</script>

<style scoped lang="scss">
.floatingAgent {
  position: fixed;
  z-index: 1001;
  box-sizing: border-box;
  max-width: 100vw;
  max-height: 100dvh;
  border: 1px solid var(--el-border-color-light);
  border-radius: var(--ui-radius-large, 12px);
  background: color-mix(in srgb, var(--el-bg-color-overlay) 70%, transparent);
  backdrop-filter: blur(6px);
  box-shadow: var(--el-box-shadow-light);

  .agentLoading {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    min-height: 160px;
    padding: 24px;
    color: var(--el-text-color-secondary);
    font-size: 13px;
  }

  &.docked {
    border-width: 0 0 0 1px;
    border-radius: 0;
    background: var(--el-bg-color-overlay);
    box-shadow: none;
  }

  :deep(.agent) {
    border-radius: inherit;
  }
  &:not(.docked) :deep(.agentMenu) {
    cursor: grab;
    touch-action: none;
  }

  &.dragging {
    user-select: none;
    :deep(.agentMenu) {
      cursor: grabbing;
    }
  }

  .resizeHandle {
    position: absolute;
    z-index: 1;
    touch-action: none;

    &.left,
    &.right {
      top: 0;
      bottom: 5px;
      width: 5px;
      cursor: ew-resize;
    }

    &.left {
      left: 0;
    }
    &.right {
      right: 0;
    }
    &.bottom {
      right: 0;
      bottom: 0;
      left: 0;
      height: 5px;
      cursor: ns-resize;
    }

    &:hover,
    &:focus-visible {
      background: var(--el-color-primary-light-5);
    }
  }
}
</style>
