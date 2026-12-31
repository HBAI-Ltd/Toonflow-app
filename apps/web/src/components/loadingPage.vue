<template>
  <teleport to="body">
    <div v-if="visible" class="loadingPage" role="status" aria-label="正在加载项目">
      <div v-for="side in 2" :key="side" class="tunnelPlane" aria-hidden="true">
        <svg viewBox="-268 0 536 100" preserveAspectRatio="none">
          <line v-for="ray in 45" :key="ray" :x2="(ray - 23) * 100" y2="100" vector-effect="non-scaling-stroke" />
        </svg>
        <div v-for="row in 16" :key="row" class="gridRow" :style="{ '--row': row }" />
      </div>
      <div class="logoWrap" :class="{ drawn, filling }" aria-hidden="true">
        <div class="logoOutline" @animationend="finishDrawing">
          <div ref="logoElement" class="logoPulse" v-html="logoSvg" />
        </div>
        <div class="logoFill" v-html="logoRaw" @animationend="finishFilling" />
      </div>
    </div>
  </teleport>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from "vue";
import logoRaw from "@toonflow/assets/logo.svg?raw";

const props = defineProps<{ active: boolean }>();
const visible = defineModel<boolean>("visible", { default: false });
const drawn = defineModel<boolean>("drawn", { default: false });
const logoDocument = new DOMParser().parseFromString(logoRaw, "image/svg+xml");
// ACT: 仅拆分当前 Logo 的绝对 M 轮廓；相对路径需解析命令，填充始终复用原图。
for (const [index, path] of [...logoDocument.querySelectorAll("path")].entries()) {
  const contours = path.getAttribute("d")!.match(/M[^M]*/g)!;
  path.replaceWith(...contours.map(contour => {
    const outline = path.cloneNode(false) as SVGPathElement;
    outline.setAttribute("d", contour);
    outline.setAttribute("pathLength", "1");
    outline.setAttribute("data-part", String(index));
    return outline;
  }));
}
const logoSvg = new XMLSerializer().serializeToString(logoDocument.documentElement);
const logoElement = ref<HTMLElement>();
const filling = ref(false);
const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
const reducedMotion = ref(motionPreference.matches);

function updateMotionPreference(event: MediaQueryListEvent) {
  reducedMotion.value = event.matches;
}
motionPreference.addEventListener("change", updateMotionPreference);
onBeforeUnmount(() => motionPreference.removeEventListener("change", updateMotionPreference));

watch([() => props.active, reducedMotion], ([active, reducedMotion]) => {
  if (active) {
    if (!visible.value) {
      drawn.value = false;
      visible.value = true;
    }
    filling.value = false;
  }
  if (reducedMotion) {
    drawn.value = true;
    if (!active) visible.value = false;
  } else if (!active && drawn.value && visible.value) {
    filling.value = true;
  }
}, { immediate: true });

function finishDrawing(event: AnimationEvent) {
  if (event.target !== logoElement.value?.querySelector("path:last-of-type")) return;
  drawn.value = true;
  if (!props.active) filling.value = true;
}

function finishFilling() {
  if (!props.active) visible.value = false;
}
</script>

<style lang="scss" scoped>
.loadingPage {
  position: fixed;
  inset: var(--titleBarHeight, 0px) 0 0;
  z-index: 1100;
  overflow: hidden;
  background: var(--el-bg-color-page);
  color: color-mix(in srgb, var(--el-color-primary) 40%, var(--el-text-color-primary));

  .tunnelPlane {
    --perspective: 100px;
    --gridColor: color-mix(in srgb, currentColor 19%, transparent);
    position: absolute;
    inset: 50% 0 0;
    transform-origin: center top;
    perspective: var(--perspective);
    perspective-origin: center top;
    background:
      radial-gradient(ellipse 33% 55% at 50% 105%, color-mix(in srgb, var(--el-color-primary) 22%, transparent), transparent),
      radial-gradient(ellipse 34% 52% at 73% 105%, color-mix(in srgb, var(--el-color-primary-dark-2) 12%, transparent), transparent),
      radial-gradient(ellipse 36% 54% at 27% 105%, color-mix(in srgb, var(--el-color-primary) 14%, transparent), transparent);
    -webkit-mask-image: linear-gradient(transparent 12%, #0005 45%, #000);
    mask-image: linear-gradient(transparent 12%, #0005 45%, #000);
    pointer-events: none;

    &:first-child { transform: scaleY(-1); }

    svg {
      display: block;
      width: 100%;
      height: 100%;
      stroke: var(--gridColor);
      stroke-width: clamp(1px, 0.14vh, 2px);
    }

    .gridRow {
      // 每轮向镜头移动一格。按景深补偿横向缩放，让横线始终铺满窗口。
      --spacing: 0.53;
      --depth: calc(0.65 + var(--row) * var(--spacing));
      --nextDepth: calc(var(--depth) - var(--spacing));
      position: absolute;
      top: 100%;
      width: 100%;
      height: clamp(2px, 0.28vh, 4px);
      background: var(--gridColor);
      transform: translateZ(calc((1 - var(--depth)) * var(--perspective))) scaleX(var(--depth));
      animation: gridAdvance 1.67s linear infinite;

      @media (prefers-reduced-motion: reduce) { animation: none; }
    }
  }

  .logoWrap {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 96px;
    aspect-ratio: 1;
    transform: translate(-50%, -50%);
    filter: drop-shadow(0 0 3px color-mix(in srgb, var(--el-color-primary) 50%, transparent));

    :deep(svg) { display: block; width: 100%; height: auto; overflow: visible; }

    .logoOutline {
      width: 100%;
      line-height: 0;
      will-change: opacity, filter;
      // 时长不超过描边，避免收尾填充提前打断模糊过渡。
      animation: logoFocus 0.7s ease-out both;

      :deep(path) {
        stroke: currentColor;
        stroke-width: 14;
        stroke-linecap: round;
        stroke-linejoin: round;
        fill: none;
        stroke-dasharray: 1;
        stroke-dashoffset: 1;
        animation: logoDraw 0.65s linear both;
      }
      :deep(path[data-part="1"]) { animation-delay: 0.08s; }
    }

    .logoFill {
      position: absolute;
      inset: 0;
      opacity: 0;
      will-change: opacity;

      :deep(path) { fill: currentColor; }
    }

    &.drawn .logoOutline :deep(path) { animation: none; stroke-dashoffset: 0; }
    &.drawn .logoPulse { animation: logoPulse 0.9s ease-in-out infinite; will-change: opacity; }
    &.filling {
      .logoOutline { animation: logoOutlineOut 0.25s ease both; }
      .logoPulse { animation-play-state: paused; }
      .logoFill { animation: logoFill 0.25s ease both; }
    }

    @media (prefers-reduced-motion: reduce) {
      .logoOutline { opacity: 0; animation: none; }
      .logoOutline :deep(path) { animation: none; }
      &.drawn .logoPulse { animation: none; }
      .logoFill { opacity: 1; }
    }
  }
}

@keyframes gridAdvance {
  to { transform: translateZ(calc((1 - var(--nextDepth)) * var(--perspective))) scaleX(var(--nextDepth)); }
}

@keyframes logoFocus {
  from { opacity: 0; filter: blur(6px); }
  to { opacity: 1; filter: blur(0); }
}

@keyframes logoDraw {
  from { stroke-dashoffset: 1; }
  to { stroke-dashoffset: 0; }
}

@keyframes logoFill {
  0% { opacity: 0; }
  70%, 100% { opacity: 1; }
}

@keyframes logoOutlineOut {
  0% { opacity: 1; }
  70%, 100% { opacity: 0; }
}

@keyframes logoPulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.45; }
}
</style>
