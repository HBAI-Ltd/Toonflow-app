const motionAllowed = globalThis.matchMedia?.("(prefers-reduced-motion: no-preference)");
const entering = new WeakMap<Element, Animation>();

// 批量切换时直接合成透明度，避免 CSS leave 为每个节点同步读取布局。
export function useMaskTransition(visible: () => boolean) {
  const canFade = () => !document.hidden && motionAllowed?.matches && visible();

  function onEnter(element: Element) {
    if (!canFade() || !element.animate) return;
    const fade = element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: "ease-out" });
    entering.set(element, fade);
    fade.onfinish = fade.oncancel = () => entering.delete(element);
  }

  function onLeave(element: Element, done: () => void) {
    if (!canFade() || !element.animate) return done();
    element.setAttribute("inert", "");
    // 生成很快结束时，从当前透明度原路退回，避免先闪到完全不透明。
    const current = entering.get(element);
    const fade = current ?? element.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: "ease-in", fill: "forwards" });
    if (current) current.playbackRate = -1;
    fade.finished.then(done, done);
  }

  return { css: false, onEnter, onLeave };
}
