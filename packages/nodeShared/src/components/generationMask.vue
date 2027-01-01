<template>
  <div class="generationMask" role="timer">
    <!-- content-visibility 隐藏后样式可能延迟更新，直接卸载色层以释放动画。 -->
    <transition v-if="colorMode" v-bind="colorTransition">
      <div :key="colorMode" class="glassColors" aria-hidden="true"
        :class="{ animated: colorMode === 'flowing', paused: colorMode === 'flowing' && (moving || paneDragging) }" />
    </transition>
    <div class="glassSurface">
      <span>{{ label }}</span>
    </div>
  </div>
</template>

<script lang="ts">
import { shallowRef } from "vue";

// 插件各自打包，共用页面时钟。最后一个可见计时离开时释放定时器。
const clockKey = Symbol.for("toonflow.generationClock");
// 每个遮罩有两个动画图层。同屏超过 48 个时只保留静态颜色和计时。
const animationLimit = 48;
function createClock() {
  const pageVisible = shallowRef(true);
  const now = shallowRef(0);
  const crowded = shallowRef(false);
  let visibleMasks = 0;
  let masks = 0;
  let timer: number | undefined;
  let users = 0;
  const update = () => { pageVisible.value = !document.hidden; };
  function observePage() {
    if (++masks === 1) {
      update();
      document.addEventListener("visibilitychange", update);
    }
    return () => {
      if (--masks === 0) document.removeEventListener("visibilitychange", update);
    };
  }
  function showMask() {
    crowded.value = ++visibleMasks > animationLimit;
    return () => {
      crowded.value = --visibleMasks > animationLimit;
    };
  }
  const tick = () => { now.value = Date.now(); };
  function subscribe() {
    if (++users === 1) {
      tick();
      timer = window.setInterval(tick, 1000);
    }
    return () => {
      if (--users === 0) window.clearInterval(timer);
    };
  }
  return { now, pageVisible, crowded, observePage, showMask, subscribe };
}
const host = globalThis as typeof globalThis & { [clockKey]?: ReturnType<typeof createClock> };
const clock = host[clockKey] ??= createClock();
</script>

<script setup lang="ts">
import { computed, inject, onScopeDispose, watch, watchPostEffect, type Ref } from "vue";
import { useNodeId, useVueFlow } from "@vue-flow/core";
import type { NodeDocumentContext } from "@toonflow/nodes-scaffold/nodeDocument";
import { useMaskTransition, useZoomLevel } from "@toonflow/nodes-scaffold/runtime";
import { useNodeInViewport } from "../mediaThumbnail";
import { formatElapsed } from "../useNodeGeneration";

const props = defineProps<{ text: string; startedAt?: number; stage?: boolean }>();
const id = useNodeId();
const { paneDragging } = useVueFlow();
const { moving } = useZoomLevel();
const { crowded } = clock;
const nodeDocument = inject<NodeDocumentContext | undefined>("nodeDocument", undefined);
const canvasActive = inject<Ref<boolean> | undefined>("canvasActive", undefined);
const inViewport = useNodeInViewport();
onScopeDispose(clock.observePage());

// 文档里显示的是传送后的节点，不受原画布位置影响。只暂停显示，不干预后台任务。
const active = computed(() => clock.pageVisible.value &&
  ((canvasActive?.value !== false && inViewport.value) || !!(id && nodeDocument?.targets.has(id))));
const colorTransition = useMaskTransition(() => active.value);
// 等同一批遮罩登记完再选色层，避免前 48 个先挂载动画又立即退场。
const colorMode = shallowRef<"still" | "flowing">();
watchPostEffect(() => {
  colorMode.value = active.value ? (crowded.value ? "still" : "flowing") : undefined;
});

watch(active, (visible, _, cleanup) => {
  if (visible) cleanup(clock.showMask());
}, { immediate: true });

watch(() => active.value && props.startedAt !== undefined, (timing, _, cleanup) => {
  if (timing) cleanup(clock.subscribe());
}, { immediate: true });

const label = computed(() => {
  if (!active.value || props.startedAt === undefined) return props.text;
  const elapsed = formatElapsed(clock.now.value - props.startedAt);
  return props.stage ? `${props.text} ${elapsed}` : `${props.text}(${elapsed})`;
});
</script>

<style scoped lang="scss">
.generationMask {
  position: absolute;
  inset: 0;
  z-index: 2;
  overflow: hidden;
  pointer-events: none;
  background: var(--el-bg-color);
  color: var(--el-text-color-primary);

  .glassColors {
    position: absolute;
    inset: 0;

    &::before,
    &::after {
      content: "";
      position: absolute;
      inset: 0;
    }

    @media (prefers-reduced-motion: no-preference) {
      &.animated::before,
      &.animated::after { animation: glassFlow 8s ease-in-out infinite; }
      &.animated::after { animation-delay: -3.5s; }
      &[inert]::before,
      &[inert]::after,
      &.paused::before,
      &.paused::after { animation-play-state: paused; }
    }

    &::before {
      transform: translate(-16%, 8%);
      background:
        radial-gradient(ellipse 42% 41% at 42% 57%, #ff7869ac, #ef547060 48%, transparent),
        radial-gradient(ellipse 40% 40% at 59% 40%, #ffc35cc9, transparent);
    }

    &::after {
      transform: translate(15%, -15%);
      background:
        radial-gradient(ellipse 40% 44% at 41% 55%, #49d5c7b8, transparent),
        radial-gradient(ellipse 40% 41% at 60% 43%, #848affb3, transparent);
    }
  }

  .glassSurface {
    --ribShadow: #25305124;
    --ribShine: #ffffff80;
    html.dark & {
      --ribShadow: #080a1659;
      --ribShine: #ffffff24;
    }

    position: absolute;
    inset: 0;
    z-index: 1;
    display: flex;
    align-items: flex-end;
    justify-content: flex-end;
    padding: 12px 16px;
    background:
      linear-gradient(0deg, var(--el-bg-color) -8%, transparent 42%),
      repeating-linear-gradient(90deg, var(--ribShadow), transparent 2px, var(--ribShine) 4px, #ffffff08 5px);

    span {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 14px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      line-height: 20px;
      text-align: right;
      overflow-wrap: anywhere;
      text-shadow: 0 1px 4px var(--el-bg-color);

      &::before {
        content: "";
        flex: none;
        width: 5px;
        height: 5px;
        border-radius: 50%;
        background: currentColor;
        box-shadow: 0 0 8px currentColor;
      }
    }
  }
}

@keyframes glassFlow {
  0%, 100% { transform: translate(-16%, 8%); }
  25% { transform: translate(-10%, -17%); }
  50% { transform: translate(15%, -15%); }
  75% { transform: translate(13%, 12%); }
}
</style>
