import type { ObjectDirective } from "vue";
import { generalSettings } from "@/stores/settings";

// 同一页面的可见流光共用时钟。只改装饰线的偏移，不让画布和节点参与逐帧样式更新。
const paths = new Map<SVGPathElement, { start: number; canvas: Element | null }>();
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const interval = 1000 / 60;
let frame = 0;
let lastTime = 0;
let nextTime = 0;
let phase = 0;

function animate(time: number) {
  frame = requestAnimationFrame(animate);
  const late = time + 0.5 - nextTime;
  if (late < 0) return;
  // 保留不足一帧的余量，避免 144 Hz 下每三帧才画一次。掉帧后跳过错过的帧，避免连续补画。
  nextTime += (1 + Math.floor(late / interval)) * interval;
  const { canvasEdgeFlowSpeed, canvasEdgeDensity } = generalSettings.value;
  const duration = 200000 / (canvasEdgeFlowSpeed * canvasEdgeDensity) * (reducedMotion.matches ? 3 : 1);
  phase = (phase + (time - lastTime) * 100 / duration) % 100;
  lastTime = time;
  // 同一画布的路径共用一次判断。移动时保留连线，只暂停装饰层的逐帧样式写入。
  let current: Element | null = null;
  let paused = false;
  for (const [path, { start, canvas }] of paths) {
    if (canvas !== current) {
      current = canvas;
      paused = !!canvas?.hasAttribute("data-moving-selection");
    }
    if (!paused) path.style.strokeDashoffset = `${start - phase}px`;
  }
}

function syncClock() {
  cancelAnimationFrame(frame);
  if (!paths.size || document.hidden) return;
  lastTime = performance.now();
  nextTime = lastTime + interval;
  frame = requestAnimationFrame(animate);
}

function setPath(path: SVGPathElement, start?: number) {
  if (start === undefined) {
    if (!paths.delete(path)) return;
    path.style.removeProperty("stroke-dashoffset");
    if (!paths.size) {
      document.removeEventListener("visibilitychange", syncClock);
      syncClock();
    }
    return;
  }
  const first = !paths.size;
  paths.set(path, { start, canvas: path.closest(".canvas") });
  if (first) {
    phase = reducedMotion.matches ? 25 / 3 : 25;
    document.addEventListener("visibilitychange", syncClock);
    syncClock();
  }
  path.style.strokeDashoffset = `${start - phase}px`;
}

const vEdgeFlow: ObjectDirective<SVGPathElement, number | undefined> = {
  mounted(path, { value }) { setPath(path, value); },
  updated(path, { value, oldValue }) {
    if (value !== oldValue) setPath(path, value);
  },
  beforeUnmount(path) { setPath(path); },
};
export default vEdgeFlow;
