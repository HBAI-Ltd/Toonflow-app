const motionAllowed = globalThis.matchMedia?.("(prefers-reduced-motion: no-preference)");

// 只移动按钮内的标记，保留命中区、节点尺寸和端口位置。两个分量等比衰减，媒体节点仍沿画幅对角线移动。
export function moveResizeGrip(button: HTMLElement, dx: number, dy: number, zoom: number) {
  const mark = button.firstElementChild;
  if (!(mark instanceof HTMLElement)) return;
  const distance = Math.hypot(dx, dy);
  if (!distance || !motionAllowed?.matches) {
    mark.style.transform = "";
    return;
  }
  // 最多偏移 5 个屏幕像素，画布缩得很小时不超过 10 个画布单位。
  const limit = 5 / Math.max(0.5, zoom);
  const ratio = limit * Math.tanh(distance / (2 * limit)) / distance;
  mark.style.transform = `translate(${dx * ratio}px, ${dy * ratio}px)`;
}

export function resetResizeGrip(button: HTMLElement, release = false) {
  const mark = button.firstElementChild;
  if (!(mark instanceof HTMLElement)) return;
  const transform = mark.style.transform;
  mark.style.transform = "";
  mark.getAnimations?.().find(animation => animation.id === "resizeGrip")?.cancel();
  if (!release || !transform || !motionAllowed?.matches) return;
  // 松手处可能已移出节点，回弹结束前仍需看得到标记。
  mark.animate?.([{ transform, opacity: 1 }, { transform: "none", opacity: 1 }], {
    id: "resizeGrip", duration: 200, easing: "cubic-bezier(0.22, 1.55, 0.45, 1)",
  });
}
