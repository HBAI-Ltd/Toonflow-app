<template>
  <header class="titleBar" :class="[platform, { fullScreen: state.fullScreen, 'electrobun-webkit-app-region-drag': platform !== 'browser' && !nativeFrame }]"
    @pointerdown="onTitlePress" @pointermove="onTitleMove" @lostpointercapture="onTitleRelease" @dblclick="onTitleDoubleClick" @contextmenu="onContextMenu">
    <div v-if="nativeFrame && !state.maximized" class="resizeTop" aria-hidden="true" />
    <div class="leading">
      <slot />
    </div>
    <div class="trailing">
      <slot name="actions" />
    </div>
    <span v-if="platform === 'windows' && $slots.actions" class="divider" aria-hidden="true" />
    <div v-if="platform === 'windows'" class="windowControls">
      <button type="button" class="controlButton" :aria-label="t`最小化`" @click="send('minimize')">
        <icon-minus :size="16" stroke="1.5" />
      </button>
      <button type="button" class="controlButton" :aria-label="state.maximized ? t`向下还原` : t`最大化`" @click="send('toggleMaximize')">
        <icon-copy v-if="state.maximized" :size="14" stroke="1.5" class="restoreIcon" />
        <icon-square v-else :size="13" stroke="1.5" />
      </button>
      <button type="button" class="controlButton close" :aria-label="t`关闭`" @click="send('close')">
        <icon-x :size="16" stroke="1.5" />
      </button>
    </div>
  </header>
</template>

<script setup lang="ts">
import { onBeforeUnmount, reactive } from "vue";
import { IconCopy, IconMinus, IconSquare, IconX } from "@tabler/icons-vue";
import { t } from "@toonflow/i18n/vue";
import type { titleBarMessage, windowState } from "./host";

// windows（Linux 也用它）绘制自己的窗口按钮；mac 使用系统红绿灯（titleBarStyle: hiddenInset），左侧给它留位；
// browser 的窗口归浏览器管，只当页面顶栏用：不画窗口按钮，也不拖动窗口、不弹窗口菜单。
const props = defineProps<{ platform: "windows" | "mac" | "browser" }>();
// 在空白拖动区右键时发出，由使用方在这个位置弹出窗口菜单。
const emit = defineEmits<{ menu: [event: MouseEvent] }>();

const hostWindow = window as Window & { __electrobunSendToHost?: (message: titleBarMessage) => void };
// 嵌入模式下 SDK 只能拖动子视图，标题栏直接把手势交给原生外框。
const nativeFrame = props.platform === "windows" && !!hostWindow.__electrobunSendToHost && new URLSearchParams(location.search).get("nativeFrame") === "1";
const state = reactive<windowState>({ maximized: false, fullScreen: false });

let press: { id: number; x: number; y: number; resizeTop: boolean } | undefined;
function isFrameArea(event: MouseEvent) {
  return nativeFrame && event.isTrusted && event.button === 0 && event.target instanceof Element
    && !event.target.closest("button, a, input, textarea, select, [role='button'], [role='tab'], .projectTab");
}
function onTitlePress(event: PointerEvent) {
  if (!event.isPrimary || !isFrameArea(event) || !(event.currentTarget instanceof Element)) return;
  event.currentTarget.setPointerCapture(event.pointerId);
  press = { id: event.pointerId, x: event.clientX, y: event.clientY, resizeTop: (event.target as Element).classList.contains("resizeTop") };
  if (event.target instanceof HTMLImageElement) event.preventDefault();
}
function onTitleRelease(event: PointerEvent) {
  if (press?.id === event.pointerId) press = undefined;
}
function onTitleMove(event: PointerEvent) {
  // 真正移动后才让系统接管，单击仍能收到抬起事件并识别下一次双击。
  if (!press || press.id !== event.pointerId || !(event.buttons & 1) || !(event.currentTarget instanceof Element)) return;
  if (Math.abs(event.clientX - press.x) < 2 && Math.abs(event.clientY - press.y) < 2) return;
  const { resizeTop } = press;
  press = undefined;
  event.currentTarget.releasePointerCapture(event.pointerId);
  hostWindow.__electrobunSendToHost?.({ type: "frameDrag", resizeTop });
}
function onTitleDoubleClick(event: MouseEvent) {
  if (isFrameArea(event)) send("toggleMaximize");
}
function send(action: "minimize" | "toggleMaximize" | "close") {
  hostWindow.__electrobunSendToHost?.({ type: "windowControl", action });
}
function onContextMenu(event: MouseEvent) {
  // 按钮、标签等交互元素不触发；browser 保留浏览器自己的右键菜单。
  if (props.platform === "browser" || event.target instanceof Element && event.target.closest("button, a, input, [role='button'], [role='tab']")) return;
  event.preventDefault();
  emit("menu", event);
}
function updateState(event: Event) {
  Object.assign(state, (event as CustomEvent<windowState>).detail);
}
window.addEventListener("toonflow:window-state", updateState);
hostWindow.__electrobunSendToHost?.({ type: "windowState" });
onBeforeUnmount(() => window.removeEventListener("toonflow:window-state", updateState));
// 窗口菜单由使用方绘制，这里交出窗口状态和窗口操作。
defineExpose({ state, send });
</script>

<style scoped lang="scss">
.titleBar {
  // 保留标题栏占位，整页发生滚动时窗口按钮仍在顶部。
  position: sticky;
  top: 0;
  // 盖在弹窗遮罩之上，弹窗打开时仍可拖动和使用窗口按钮。
  z-index: 9999;
  display: flex;
  flex: none;
  align-items: center;
  // 页面需要按标题栏高度扣减时，由宿主在根元素设置同名变量。
  height: var(--titleBarHeight, 40px);
  padding-left: 12px;
  color: var(--el-text-color-regular);
  background: var(--el-bg-color);
  border-bottom: 1px solid var(--el-border-color-lighter);
  user-select: none;

  &.electrobun-webkit-app-region-drag {
    -webkit-app-region: drag;
  }

  .resizeTop {
    position: absolute;
    inset: 0 0 auto;
    height: 4px;
    z-index: 1;
    cursor: ns-resize;
  }

  // ACT: mac 红绿灯约占左侧 78px；全屏时系统隐藏红绿灯，恢复普通边距。
  &.mac:not(.fullScreen) {
    padding-left: 78px;
  }

  :deep(:is(button, a, input, select, textarea, [role="button"], [role="tab"])) {
    -webkit-app-region: no-drag;
  }

  .leading {
    display: flex;
    flex: 1;
    align-items: center;
    min-width: 0;
    height: 100%;
    gap: 8px;
  }

  .trailing {
    display: flex;
    flex: none;
    align-items: center;
    height: 100%;
    gap: 8px;
    padding-right: 8px;
  }

  // 右侧没有自绘窗口按钮时，页面按钮和窗口边缘留出与左侧相同的边距。
  &:not(.windows) .trailing {
    padding-right: 12px;
  }

  // 分隔页面按钮和窗口按钮；没有自绘窗口按钮时不显示。
  .divider {
    flex: none;
    width: 1px;
    height: 16px;
    margin-right: 4px;
    background: var(--el-border-color);
  }

  .windowControls {
    display: flex;
    flex: none;
    align-self: stretch;

    .controlButton {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 46px;
      height: 100%;
      padding: 0;
      color: inherit;
      background: transparent;
      border: none;
      cursor: default;

      &:hover {
        background: var(--el-fill-color);
      }

      &:active {
        background: var(--el-fill-color-dark);
      }

      &.close:hover {
        color: #fff;
        background: #c42b1c;
      }

      &.close:active {
        color: #fff;
        background: color-mix(in srgb, #c42b1c 85%, #fff);
      }

      .restoreIcon {
        transform: scaleX(-1);
      }
    }
  }
}
</style>
