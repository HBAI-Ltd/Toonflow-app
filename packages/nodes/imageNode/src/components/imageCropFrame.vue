<template>
  <div class="cropFrame nodrag nopan" role="group" aria-label="裁剪框，方向键移动，按住 Shift 加速"
    :tabindex="disabled ? -1 : 0" :aria-disabled="disabled"
    @pointerdown.stop="beginDrag" @pointermove.stop="moveDrag" @pointerup.stop="endDrag"
    @pointercancel="cancelDrag" @lostpointercapture="cancelDrag" @keydown="adjustByKey">
    <div class="selection" :class="{ whole, locked: ratio }" :style="selectionStyle">
      <button v-for="(label, corner) in corners" :key="corner" class="corner" type="button"
        :data-corner="corner" :disabled="disabled" :aria-label="'用方向键调整' + label + '角'" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { fitCropSize, fitsCropRatio, type CropRatio } from "../imageCrop";

type Rect = { x: number; y: number; width: number; height: number };
const props = defineProps<{ width: number; height: number; ratio?: CropRatio; disabled?: boolean }>();
const selection = defineModel<Rect>({ required: true });
const corners = { nw: "左上", ne: "右上", sw: "左下", se: "右下" };
type Mode = keyof typeof corners | "move" | "draw";
const whole = computed(() => selection.value.width === props.width && selection.value.height === props.height);
const selectionStyle = computed(() => {
  const { x, y, width, height } = selection.value;
  return {
    left: x / props.width * 100 + "%", top: y / props.height * 100 + "%",
    width: width / props.width * 100 + "%", height: height / props.height * 100 + "%",
  };
});

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(value, max));
}

function adjust(mode: Mode, initial: Rect, dx: number, dy: number, keyboard = false) {
  const { x, y, width, height } = initial;
  if (mode === "move") {
    selection.value = { x: clamp(x + dx, 0, props.width - width), y: clamp(y + dy, 0, props.height - height), width, height };
    return;
  }
  const left = mode === "draw" ? dx < 0 || x === props.width : mode.endsWith("w");
  const top = mode === "draw" ? dy < 0 || y === props.height : mode.startsWith("n");
  const fixedX = left ? x + width : x;
  const fixedY = top ? y + height : y;
  const maxWidth = left ? fixedX : props.width - fixedX;
  const maxHeight = top ? fixedY : props.height - fixedY;
  const targetWidth = width + (left ? -dx : dx);
  const targetHeight = height + (top ? -dy : dy);
  let next = { width: clamp(targetWidth, 1, maxWidth), height: clamp(targetHeight, 1, maxHeight) };
  const ratio = props.ratio;
  if (ratio) {
    // 指针投影到所选比例的对角线。两轴共用同一缩放量，碰到任一边界就停止放大。
    const { width: w, height: h } = ratio;
    if (!fitsCropRatio(ratio, maxWidth, maxHeight)) return;
    let scale = (targetWidth * w + targetHeight * h) / (w * w + h * h);
    if (keyboard) {
      // 方向键按所选轴微调，固定比例每步增减一组完整像素。
      const change = dx ? targetWidth - width : targetHeight - height;
      scale = ratio.continuous ? (dx ? targetWidth / w : targetHeight / h) : Math.round(width / w) + change;
    }
    next = fitCropSize(ratio, maxWidth, maxHeight, scale);
  }
  selection.value = { x: left ? fixedX - next.width : fixedX, y: top ? fixedY - next.height : fixedY, ...next };
}

function point(event: PointerEvent) {
  const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect();
  return {
    x: clamp(Math.round((event.clientX - bounds.left) * props.width / bounds.width), 0, props.width),
    y: clamp(Math.round((event.clientY - bounds.top) * props.height / bounds.height), 0, props.height),
  };
}

let drag: { id: number; mode: Mode; initial: Rect; start: { x: number; y: number } } | undefined;
function beginDrag(event: PointerEvent) {
  if (props.disabled || event.button !== 0 || drag) return;
  const frame = event.currentTarget as HTMLElement;
  const target = event.target as HTMLElement;
  const corner = target.dataset.corner as keyof typeof corners | undefined;
  const mode = corner ?? (target === frame ? "draw" : "move");
  drag = { id: event.pointerId, mode, initial: { ...selection.value }, start: point(event) };
  event.preventDefault();
  (corner ? target : frame).focus({ preventScroll: true });
  frame.setPointerCapture(event.pointerId);
}

function moveDrag(event: PointerEvent) {
  if (props.disabled || drag?.id !== event.pointerId) return;
  const { start, initial, mode } = drag;
  const { x, y } = point(event);
  if (x === start.x && y === start.y) {
    selection.value = initial;
    return;
  }
  const rect = mode === "draw" ? { ...start, width: 0, height: 0 } : initial;
  adjust(mode, rect, x - start.x, y - start.y);
}

function endDrag(event: PointerEvent) {
  if (drag?.id !== event.pointerId) return;
  moveDrag(event);
  drag = undefined;
}

function cancelDrag(event: PointerEvent) {
  if (drag?.id !== event.pointerId) return;
  selection.value = { ...drag.initial };
  drag = undefined;
}

function adjustByKey(event: KeyboardEvent) {
  if (props.disabled || drag) return;
  const step = event.shiftKey ? 10 : 1;
  const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
  const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
  if (!dx && !dy) return;
  event.preventDefault();
  event.stopPropagation();
  const corner = (event.target as HTMLElement).dataset.corner as keyof typeof corners | undefined;
  adjust(corner ?? "move", selection.value, dx, dy, true);
}
</script>

<style scoped lang="scss">
.cropFrame {
  position: absolute;
  inset: 0;
  overflow: hidden;
  touch-action: none;
  user-select: none;
  cursor: crosshair;
  &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }

  .selection {
    position: absolute;
    cursor: move;
    box-shadow: 0 0 0 100vmax #0009, inset 0 0 0 1px #fff, inset 0 0 0 2px #0003;
    &.whole { pointer-events: none; }
    &.whole:not(.locked):not(:focus-within) { opacity: 0; }
    &.locked .corner { pointer-events: auto; }
    &::before, &::after { content: ""; position: absolute; pointer-events: none; }
    &::before { inset: 33.333% 0; border-block: 1px solid #fffa; }
    &::after { inset: 0 33.333%; border-inline: 1px solid #fffa; }

    .corner {
      position: absolute;
      z-index: 1;
      width: min(28px, 42%);
      height: min(28px, 42%);
      padding: 0;
      border: 0;
      background: none;
      &::before {
        content: "";
        position: absolute;
        inset: 0;
        width: min(12px, 100%);
        height: min(12px, 100%);
        box-sizing: border-box;
        border: solid white;
        border-width: 3px 0 0 3px;
        filter: drop-shadow(0 0 1px #0009);
      }
      &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
      &[data-corner="nw"] { top: 0; left: 0; cursor: nwse-resize; }
      &[data-corner="ne"] { top: 0; right: 0; transform: scaleX(-1); cursor: nesw-resize; }
      &[data-corner="sw"] { bottom: 0; left: 0; transform: scaleY(-1); cursor: nesw-resize; }
      &[data-corner="se"] { bottom: 0; right: 0; transform: scale(-1); cursor: nwse-resize; }
    }
  }
}
</style>
