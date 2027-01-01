<template>
  <teleport to="body">
    <aside
      v-bind="$attrs"
      v-show="visible"
      ref="panelElement"
      id="agentPanel"
      class="floatingAgent"
      data-theme-part="agent"
      :class="{ docked, dragging, stacked }"
      tabindex="-1"
      :style="[panelStyle, stretch]"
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
      <agent ref="chat" v-model="visible">
        <template #menuActions>
          <el-button v-if="stacked" text circle :aria-expanded="expanded"
            :aria-label="expanded ? '缩小对话' : '展开对话'" :title="expanded ? '缩小对话' : '展开对话'" @click="expanded = !expanded">
            <icon-chevron-down v-if="expanded" :size="17" aria-hidden="true" />
            <icon-chevron-up v-else :size="17" aria-hidden="true" />
          </el-button>
          <el-button v-else
            text
            circle
            :aria-label="docked ? '切换为悬浮' : '停靠到右侧'"
            :title="docked ? '切换为悬浮' : '停靠到右侧'"
            @click="docked = !docked">
            <icon-app-window-bottom-right v-if="docked" :size="17" aria-hidden="true" />
            <icon-layout-sidebar-right v-else :size="17" aria-hidden="true" />
          </el-button>
        </template>
      </agent>
    </aside>
  </teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, shallowRef, watch } from "vue";
import { IconLayoutSidebarRight, IconAppWindowBottomRight, IconChevronDown, IconChevronUp } from "@tabler/icons-vue";
import agent from "@/components/agent/index.vue";
import useDragResistance from "@/components/agent/useDragResistance";
import { interfaceZoom } from "@/lib/appearance";
import { titleBarHeight } from "@/lib/platform";
import { uiSettings } from "@/stores/settings";

const visible = defineModel<boolean>({ default: false });
const emit = defineEmits<{ resize: [space: { width: number; height: number }] }>();
// 面板传送到 body，工作区通过它量面板压住画布的范围。
const panelElement = ref<HTMLElement>();
const chat = ref<InstanceType<typeof agent>>();
defineExpose({ panelElement, attention: computed(() => chat.value?.attention) });
const docked = ref(false);
const expanded = ref(false);
// 面板只在标题栏下方的区域里摆放：高度扣掉标题栏，样式里再整体下移同样的距离，下面的坐标都以这块区域为准。
const zoom = computed(() => interfaceZoom(uiSettings.value));
const viewport = reactive({ width: 0, height: 0 });
// 窄屏保留可输入的对话区，给画布独立的可视区域。模型是否已配置不影响显示。
const stacked = computed(() => viewport.width < 720 && !(viewport.height < 500 && viewport.width >= 620));
const gap = computed(() => Math.min(15, viewport.width / 2, viewport.height / 2));
const maxWidth = computed(() => Math.max(0, docked.value ? viewport.width * 0.45 : viewport.width - gap.value * 2));
const preferredWidth = ref(420);
const width = computed(() => stacked.value ? viewport.width : Math.min(preferredWidth.value, maxWidth.value));
const preferredHeight = ref<number>();
const height = computed(() =>
  stacked.value ? (expanded.value ? viewport.height * 0.76 : Math.min(290, Math.max(200, viewport.height * 0.34), viewport.height * 0.45))
    : docked.value ? viewport.height : Math.min(preferredHeight.value ?? viewport.height * 0.8, viewport.height - gap.value * 2)
);
const resizeHandles = computed(
  () => stacked.value ? [] :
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
  left: `${stacked.value || docked.value ? viewport.width - width.value : left.value}px`,
  top: `${stacked.value ? viewport.height - height.value : docked.value ? 0 : top.value}px`,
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
  time: number;
  velocityX: number;
  velocityY: number;
}>();
type ResizeEdge = "left" | "right" | "bottom";
const dragging = ref(false);
const { stretch, stretchEdge, stretchPosition, clearStretch } = useDragResistance(panelElement);

function movePanel(x: number, y: number) {
  const boundedX = Math.max(gap.value, Math.min(x, viewport.width - gap.value - width.value));
  const boundedY = Math.max(gap.value, Math.min(y, viewport.height - gap.value - height.value));
  right.value = viewport.width - width.value - boundedX;
  bottom.value = viewport.height - height.value - boundedY;
  return { x: boundedX, y: boundedY };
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
  return size;
}

function dragResize(edge: ResizeEdge, value: number, anchor: number) {
  const size = resizePanel(edge, value, anchor);
  stretchEdge(edge, value - size, size);
}

function resizeWithKeyboard(event: KeyboardEvent, edge: ResizeEdge) {
  const keys = edge === "bottom" ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
  const direction = keys.indexOf(event.key);
  if (direction < 0) return;
  event.preventDefault();
  clearStretch();
  const delta = (direction === 0 ? -16 : 16) * (edge === "left" ? -1 : 1);
  resizePanel(edge, (edge === "bottom" ? height.value : width.value) + delta);
}

function startMenuMove(event: PointerEvent) {
  const target = event.target as HTMLElement;
  if (!target.closest(".agentMenu") || target.closest("button, input, textarea, select, a, [contenteditable], .el-input")) return;
  startInteraction(event, "move");
}

function startInteraction(event: PointerEvent, mode: "move" | ResizeEdge) {
  if (stacked.value || event.button !== 0 || interaction.value || (docked.value && mode !== "left")) return;
  // 标题自己捕获指针，未达到拖动阈值时仍能双击改名。
  const title = (event.target as Element).closest<HTMLElement>(".conversationTitle");
  if (!title) event.preventDefault();
  clearStretch();
  const element = title ?? (event.currentTarget as HTMLElement);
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
    time: event.timeStamp,
    velocityX: 0,
    velocityY: 0,
  };
}

function moveInteraction(event: PointerEvent) {
  const current = interaction.value;
  if (!current || current.pointerId !== event.pointerId) return;
  const dx = (event.clientX - current.x) / zoom.value;
  const dy = (event.clientY - current.y) / zoom.value;
  if (current.mode === "move") {
    if (!dragging.value && Math.hypot(dx, dy) * zoom.value < 3) return;
    dragging.value = true;
    const x = current.left + dx;
    const y = current.top + dy;
    const previousX = left.value;
    const previousY = top.value;
    const bounded = movePanel(x, y);
    stretchPosition(x - bounded.x, y - bounded.y, Math.min(gap.value, 15 / zoom.value));

    // 只用面板的实际位移估计方向，重复的指针坐标不覆盖最后一次移动。
    if (bounded.x === previousX && bounded.y === previousY) return;
    const elapsed = Math.max(1, event.timeStamp - current.time);
    const weight = elapsed / (elapsed + 50);
    current.velocityX += ((bounded.x - previousX) / elapsed - current.velocityX) * weight;
    current.velocityY += ((bounded.y - previousY) / elapsed - current.velocityY) * weight;
    current.time = event.timeStamp;
  } else if (current.mode === "left") dragResize("left", current.width - dx, current.right);
  else if (current.mode === "right") dragResize("right", current.width + dx, current.left);
  else dragResize("bottom", current.height + dy, current.top);
}

function stopInteraction(event?: PointerEvent) {
  const current = interaction.value;
  if (event && current?.pointerId !== event.pointerId) return;
  interaction.value = undefined;
  if (current && dragging.value && event?.type === "pointerup") {
    const speed = Math.hypot(current.velocityX, current.velocityY);
    // 短距离微调只轻弹，正常拖动留出可见回程，停稳后松手不再滑动。
    const travel = Math.hypot(left.value - current.left, top.value - current.top);
    const limit = Math.min(gap.value, 14 / zoom.value, travel / 4);
    const decay = Math.max(0, Math.min(1, (300 - (event.timeStamp - current.time)) / 180));
    const amount = speed ? limit * (0.4 + 0.6 * Math.tanh(2 * speed * zoom.value)) * decay / speed : 0;
    clearStretch(true, { x: current.velocityX * amount, y: current.velocityY * amount });
  } else clearStretch(event?.type === "pointerup");
  dragging.value = false;
  if (current?.element.hasPointerCapture(current.pointerId)) current.element.releasePointerCapture(current.pointerId);
  if (current?.mode !== "move" && current?.element === document.activeElement) current.element.blur();
}

function resizeViewport() {
  stopInteraction();
  viewport.width = window.innerWidth / zoom.value;
  viewport.height = Math.max(0, window.innerHeight - titleBarHeight()) / zoom.value;
}

watch(zoom, resizeViewport, { immediate: true });
watch([visible, docked, stacked], () => {
  stopInteraction();
  expanded.value = false;
});
watch([visible, docked, stacked, width, height], () => {
  emit("resize", {
    width: visible.value && docked.value && !stacked.value ? width.value : 0,
    height: visible.value && stacked.value ? height.value : 0,
  });
}, { immediate: true });
window.addEventListener("resize", resizeViewport);
onBeforeUnmount(() => {
  stopInteraction();
  window.removeEventListener("resize", resizeViewport);
});
</script>

<style scoped lang="scss">
.floatingAgent {
  position: fixed;
  z-index: 1001;
  box-sizing: border-box;
  max-width: 100%;
  max-height: var(--appContentHeight);
  margin-top: var(--titleBarHeight, 0px);
  border: 1px solid var(--themeAgentBorder, var(--el-border-color-light));
  border-radius: var(--themeAgentRadius, var(--ui-radius-large, 12px));
  background: var(--themeAgentBackground, color-mix(in srgb, var(--el-bg-color-overlay) 70%, transparent));
  color: var(--themeAgentText, inherit);
  -webkit-backdrop-filter: blur(var(--themeAgentBlur));
  backdrop-filter: blur(var(--themeAgentBlur, 6px));
  box-shadow: var(--themeAgentShadow, var(--el-box-shadow-light));
  --agentPrimaryText: var(--themeAgentText, var(--el-text-color-primary));
  --agentRegularText: var(--themeAgentText, var(--el-text-color-regular));

  &.docked, &.stacked {
    border-width: 0 0 0 1px;
    border-radius: var(--themeAgentRadius, 0);
    background: var(--themeAgentBackground, var(--el-bg-color-overlay));
    box-shadow: var(--themeAgentShadow, none);
  }

  &.stacked {
    border-width: 1px 0 0;
    overflow: auto;
    :deep(.agent) { min-height: 190px; }
  }

  :deep(.agent) {
    --el-text-color-primary: var(--agentPrimaryText);
    --el-text-color-regular: var(--agentRegularText);
    border-radius: inherit;
  }
  &:not(.docked, .stacked) :deep(.agentMenu) {
    cursor: grab;
    touch-action: none;
    .conversationTitle { cursor: inherit; user-select: none; }
  }

  @media (prefers-reduced-motion: no-preference) {
    transition: scale 300ms cubic-bezier(0.22, 1.85, 0.42, 1), box-shadow 160ms ease-out;
    &.dragging {
      scale: 0.975;
      box-shadow: var(--el-box-shadow-dark);
      transition: scale 125ms ease-out, box-shadow 125ms ease-out;
    }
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

    &::after {
      content: "";
      position: absolute;
      inset: 0;
      margin: auto;
      width: 3px;
      height: min(44px, 50%);
      border-radius: 999px;
      background: var(--el-color-primary);
      opacity: 0;
      pointer-events: none;
    }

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

      &::after {
        width: min(44px, 50%);
        height: 3px;
      }
    }

    @media (any-hover: hover) {
      &:hover::after {
        opacity: 0.7;
      }
    }

    &:active::after,
    &:focus-visible::after {
      opacity: 1;
    }
  }
}
</style>
