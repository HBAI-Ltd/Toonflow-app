import { shallowRef, type Ref } from "vue";

const opposite = { left: "right", right: "left", bottom: "top", top: "bottom" };

function resistance(excess: number, limit: number) {
  return limit > 0 ? limit * Math.tanh(excess / (2 * limit)) : 0;
}

// 只变换显示层。布局、滚动范围和无障碍读数都保持在真实边界上。
export default function useDragResistance(element: Ref<HTMLElement | undefined>) {
  const motionAllowed = window.matchMedia("(prefers-reduced-motion: no-preference)");
  const stretch = shallowRef<{ transform: string; transformOrigin: string }>();
  let rebound: Animation | undefined;

  function stretchEdge(edge: keyof typeof opposite, excess: number, size: number, limit = 14) {
    if (!excess || size <= 0 || !motionAllowed.matches) {
      stretch.value = undefined;
      return;
    }
    const scale = 1 + resistance(excess, Math.min(limit, size * 0.04)) / size;
    stretch.value = {
      transform: edge === "bottom" || edge === "top" ? `scaleY(${scale})` : `scaleX(${scale})`,
      transformOrigin: opposite[edge],
    };
  }

  function stretchPosition(dx: number, dy: number, limit: number) {
    const x = resistance(dx, limit);
    const y = resistance(dy, limit);
    stretch.value = (x || y) && motionAllowed.matches
      ? { transform: `translate(${x}px, ${y}px)`, transformOrigin: "center" }
      : undefined;
  }

  function clearStretch(release = false, glide?: { x: number; y: number }) {
    rebound?.cancel();
    rebound = undefined;
    const from = stretch.value;
    stretch.value = undefined;
    if (!release || !motionAllowed.matches) return;
    if (from) {
      rebound = element.value?.animate?.(
        [from, { transform: "none", transformOrigin: from.transformOrigin }],
        glide
          ? { duration: 330, easing: "cubic-bezier(0.22, 2, 0.45, 1)" }
          : { duration: 240, easing: "cubic-bezier(0.22, 1.55, 0.45, 1)" }
      );
    } else if (glide && Math.hypot(glide.x, glide.y) >= 0.5) {
      // 范围内松手先沿拖动方向略微前行，再落回指针确定的位置。
      rebound = element.value?.animate?.([
        { transform: "none", easing: "cubic-bezier(0.2, 0.75, 0.4, 1)" },
        { transform: `translate(${glide.x}px, ${glide.y}px)`, offset: 0.26, easing: "cubic-bezier(0.28, 1.8, 0.46, 1)" },
        { transform: "none" },
      ], 340);
    }
  }

  return { stretch, stretchEdge, stretchPosition, clearStretch };
}
