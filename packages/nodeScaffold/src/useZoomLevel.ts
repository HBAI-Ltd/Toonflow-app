import { effectScope, onScopeDispose, shallowRef, watch, type EffectScope, type Ref } from "vue";
import { useVueFlow } from "@vue-flow/core";

// 视口停下这么久（毫秒）才通知节点。
const settleDelay = 200;
type Flow = { level: Ref<number>; nearby: Ref<number>; zooming: Ref<boolean>; moving: Ref<boolean>; near: Set<() => boolean>; joining: number; settle(): void; users: number; scope: EffectScope };
// 每个插件各自打包这份代码：同一个画布的状态放在全局，所有插件的节点共用一份，视口附近的节点数才是整个画布的。
const flowsKey = Symbol.for("toonflow.zoomLevels");
const host = globalThis as typeof globalThis & { [flowsKey]?: Map<string, Flow> };
const flows = host[flowsKey] ??= new Map<string, Flow>();

/**
 * level 是画布停下来时的缩放（已乘设备像素比），节点据此选择缩略图的档位；nearby 是那时视口附近的节点数，同屏节点很多时节点据此少用高档位；
 * zooming 只跟踪缩放，moving 同时跟踪平移和缩放。near 由节点骨架传入，回答这个节点当前是否在视口附近。
 * ACT: 每个画布的所有节点共用一个视口监听。视口停下 settleDelay 后才更新：连续放大缩小时，几百个节点不会每跨一档就一起换缩略图、读原文件，
 * 期间由已有的画面拉伸显示，停下后再换成清晰的一档；代价是停下后要晚这一小段才变清晰。两次统计之间加入的节点各自先判断一次，同样晚这一小段再一起重数。
 */
export function useZoomLevel(near?: () => boolean) {
  const { id, viewport } = useVueFlow();
  let entry = flows.get(id);
  if (!entry) {
    const level = shallowRef(1);
    const nearby = shallowRef(0);
    const zooming = shallowRef(false);
    const moving = shallowRef(false);
    const nearSet = new Set<() => boolean>();
    const scope = effectScope(true);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const apply = () => {
      level.value = viewport.value.zoom * devicePixelRatio;
      let count = 0;
      for (const isNear of nearSet) if (isNear()) count++;
      nearby.value = count;
      zooming.value = false;
      moving.value = false;
    };
    const settle = () => {
      clearTimeout(timer);
      timer = setTimeout(apply, settleDelay);
    };
    // 设备像素比变了（窗口拖到另一块屏幕、改了系统或浏览器的缩放）：和视口变化一样，停下后重新计算。每个查询只认当时的像素比，变了就换一个。
    const ratioWatch = new AbortController();
    const watchRatio = () => matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener("change", () => {
      watchRatio();
      settle();
    }, { once: true, signal: ratioWatch.signal });
    scope.run(() => {
      watchRatio();
      // 打开画布时视口先于节点设置好，这里直接取当时的缩放，节点不会先读一档再换一档。
      apply();
      // 同步监听：要赶在节点各自按新视口判断是否在视口附近之前标记“正在缩放”。平移时仍实时更新可见性。
      watch(() => [viewport.value.zoom, viewport.value.x, viewport.value.y], (now, before) => {
        if (now[0] !== before[0]) zooming.value = true;
        moving.value = true;
        settle();
      }, { flush: "sync" });
      onScopeDispose(() => {
        clearTimeout(timer);
        ratioWatch.abort();
      });
    });
    entry = { level, nearby, zooming, moving, near: nearSet, joining: 0, settle, users: 0, scope };
    flows.set(id, entry);
  }
  const current = entry;
  current.users++;
  if (near) {
    current.near.add(near);
    // 同一批挂载的节点合在一起计入：每计入一个就要通知所有已挂载的节点重算档位，几千个节点时是平方级。
    // 代价是这一批节点挂载时按计入前的数目选档位，计入后再按新数目重算，跨过档位上限时才换图。
    if (near() && !current.joining++) queueMicrotask(() => {
      current.nearby.value += current.joining;
      current.joining = 0;
    });
    current.settle();
  }
  onScopeDispose(() => {
    if (near) {
      current.near.delete(near);
      current.settle();
    }
    if (--current.users) return;
    current.scope.stop();
    if (flows.get(id) === current) flows.delete(id);
  });
  return { level: current.level, nearby: current.nearby, zooming: current.zooming, moving: current.moving };
}
