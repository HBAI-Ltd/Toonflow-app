import { computed, inject, onScopeDispose, readonly, ref, shallowRef, toValue, watch, type MaybeRefOrGetter, type Ref } from "vue";
import { useNode } from "@vue-flow/core";
import { useNodeFiles, useNodePreviewReady, useZoomLevel, type NodeMediaValue } from "@toonflow/nodes-scaffold/runtime";
import { useNodeCollab } from "@toonflow/nodes-scaffold/nodeDocument";
import { thumbnailKind, thumbnailSizes } from "./mediaTypes";

// 视口附近的缩略图合计最多这么多像素（每张按 16:9 估算），约合 256MB 的解码位图。
const thumbnailPixelBudget = 64_000_000;
// 放大时及时升档，缩小时留 15% 余量再降档，避免在分界附近来回换图。
const downshiftRatio = 0.85;

// 各节点插件独立打包，图片和视频封面共用一条队列。每帧只补空出的名额，命中缓存时也不会整屏一起换图。
const thumbnailQueueKey = Symbol.for("toonflow.thumbnailQueue");
function createThumbnailQueue() {
  const onscreen = new Set<() => void>();
  const nearby = new Set<() => void>();
  const limit = 6;
  let running = 0;
  let scheduled = false;

  function schedule() {
    if (scheduled || running >= limit || (!onscreen.size && !nearby.size)) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      for (const waiting of [onscreen, nearby]) {
        for (const start of waiting) {
          waiting.delete(start);
          running++;
          start();
          if (running >= limit) return;
        }
      }
    });
  }

  return (inView: boolean, load: () => Promise<void>) => {
    const waiting = inView ? onscreen : nearby;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function release() {
      if (timer === undefined) return;
      clearTimeout(timer);
      timer = undefined;
      running--;
      schedule();
    }
    function start() {
      // 与后台视频加载一样，慢请求超过 20 秒先让出名额。
      timer = setTimeout(release, 20000);
      void load().finally(release);
    }
    waiting.add(start);
    schedule();
    return () => {
      waiting.delete(start);
      release();
    };
  };
}

/** 节点是否在视口附近（由节点骨架提供）。视口外的节点不换缩略图档位，也不为放大读取原文件，缩放时的开销只和看得见的节点有关。 */
export function useNodeVisible() {
  return inject<Ref<boolean>>("nodeVisible", ref(true));
}

/** 节点有没有露在视口里（不留余量）：和 useNodeVisible 不同，选中、拖动中的节点移出视口后同样为 false。 */
export function useNodeInViewport() {
  return inject<Ref<boolean>>("nodeInViewport", ref(true));
}

/**
 * 画布上按缩放显示的缩略图：取节点在屏幕上的最长边刚好够用的一档，缩放停下后档位不合适时换一档；放大到最大一档也不够时仍用最大一档。
 * image 是已经解码、可以直接显示的缩略图；换档或改为显示原文件时，在新画面就绪前继续用它占位。
 * active 为 false 时只能显示原文件：文件不做缩略图、宿主不提供，或读不到（missing：视频还没有封面、图片无法缩小）。
 * coarse 表示现在用的这一档不够清晰（放大到超过最大一档，或同屏节点太多而少用了高档位）。调用方只在用户看这个节点时（指针移上去、选中）
 * 改为显示原文件，不为视口里的每个节点都读一份：节点叠在一起时，放大后和视口相交的节点可以有上百个，原文件一起读进来会占满内存、卡住画面。
 */
export function useMediaThumbnail(file: MaybeRefOrGetter<NodeMediaValue | undefined>, revision?: () => number | undefined) {
  const { node } = useNode();
  const { level, nearby, zooming, moving } = useZoomLevel();
  const visible = useNodeVisible();
  const inView = useNodeInViewport();
  const host = globalThis as typeof globalThis & { [thumbnailQueueKey]?: ReturnType<typeof createThumbnailQueue> };
  const enqueue = host[thumbnailQueueKey] ??= createThumbnailQueue();
  const { getWorkspaceFiles } = useNodeFiles();
  const filePath = computed(() => toValue(file)?.url);
  const source = computed(() => {
    const path = filePath.value;
    if (!path || !thumbnailKind(path)) return;
    try {
      const files = getWorkspaceFiles();
      return files.thumbnailUrl ? { path, files, revision: revision?.() ?? 0 } : undefined;
    } catch { return; }
  });
  // 单 HTML 宿主把 img.src 换成 Blob 地址。按工作区文件和档位识别已显示的图，排到时才生成地址。
  const displayed = shallowRef<{ size: number; image: HTMLImageElement }>();
  const failed = ref(0);
  const reloads = ref(0);
  watch(source, () => {
    displayed.value = undefined;
    failed.value = 0;
  }, { flush: "sync" });
  // 首图失败才回退到原文件。已有画面时只标记失败的档位，选中或指向模糊的图仍可看原图。
  const missing = computed(() => !!failed.value && !displayed.value);
  // 节点在屏幕上最长边的像素数；尚未测量时为 0，先不读取，免得先读一档再换一档。
  const pixels = computed(() => {
    const { width, height } = node.dimensions;
    return width && height ? Math.max(width, height) * level.value : 0;
  });
  // ACT: 视口附近的节点很多时整体少用高档位，让它们的缩略图合计不超过 thumbnailPixelBudget：几百张高档位的图同时显示会超出浏览器的图片解码缓存，
  // 每次重绘都要重新解码，画面会停住。节点数只在视口停下时统计，也不区分节点有没有被别的节点挡住。
  const tier = computed(() => {
    if (!visible.value || !source.value || !pixels.value) return 0;
    const current = displayed.value?.size ?? 0;
    let size = thumbnailSizes[0]!;
    for (const item of thumbnailSizes) {
      if (nearby.value * item * item * 9 / 16 > thumbnailPixelBudget) break;
      size = item;
      if (pixels.value <= item * (current > item ? downshiftRatio : 1)) break;
    }
    return size;
  });
  const pending = computed(() => {
    if (!tier.value || displayed.value?.size === tier.value || missing.value || failed.value === tier.value) return 0;
    // 平移时仍给刚露出的空节点加载首图。已有画面的节点等视口停稳，缩放途中不按旧比例排队。
    return (displayed.value ? moving.value : zooming.value) ? 0 : tier.value;
  });
  watch([source, pending, reloads], ([target, size], _previous, onCleanup) => {
    if (!target || !size) return;
    let current = true;
    let loading: HTMLImageElement | undefined;
    const cancel = enqueue(inView.value, async () => {
      try {
        loading = new Image();
        loading.fetchPriority = "low";
        loading.src = refreshedMediaUrl(target.files.thumbnailUrl!(target.path, size), target.revision);
        await loading.decode();
        if (!current) return;
        displayed.value = { size, image: loading };
        failed.value = 0;
      } catch {
        if (current) failed.value = size;
      }
    });
    onCleanup(() => {
      current = false;
      cancel();
      if (loading && displayed.value?.image !== loading) loading.src = "";
    });
  }, { immediate: true });
  // 原图与缩略图的交界同样留余量。可用档位变化时按新档位判断，不沿用上一档的模糊状态。
  const coarseTier = computed<number>(previous => {
    if (!tier.value) return 0;
    const size = failed.value === tier.value && displayed.value ? displayed.value.size : tier.value;
    return pixels.value > size * (previous === size ? downshiftRatio : 1) ? size : 0;
  });
  return {
    image: computed(() => displayed.value?.image),
    missing,
    // 这个文件做不做缩略图（文件类型支持、宿主也提供）。
    supported: computed(() => !!source.value),
    active: computed(() => !!source.value && !missing.value),
    coarse: computed(() => !!coarseTier.value),
    reload: () => {
      failed.value = 0;
      reloads.value++;
    },
  };
}

/**
 * 节点记住当前媒体文件的像素尺寸（node.data.mediaSize，随画布保存）：再次打开画布时不必读取原文件，
 * 节点一开始就按最终尺寸排版，标题也能显示分辨率。
 * 图片的尺寸在节点靠近视口后向宿主查询一次。视频、宿主不提供查询或查询不到时 unknown 为 true，
 * 调用方加载原文件，并在读到尺寸后调用 remember。
 */
export function useMediaSize(file: MaybeRefOrGetter<NodeMediaValue | undefined>, videoVersion?: () => string | File | undefined) {
  const { node } = useNode();
  const { getWorkspaceFiles } = useNodeFiles();
  const collab = useNodeCollab();
  const ready = useNodePreviewReady();
  const revision = ref(0);
  function invalidate() {
    measured.value = undefined;
    (node.data as { mediaSize?: unknown }).mediaSize = undefined;
    revision.value++;
  }
  const querying = ref(false);
  const measured = shallowRef<{ url: string; width: number; height: number; preview?: boolean; version?: string }>();
  const size = computed(() => {
    const path = toValue(file)?.url;
    return savedMediaSize(node.data, path) ?? (measured.value?.url === path ? measured.value : undefined);
  });
  function remember(width: number, height: number, preview = false) {
    const path = toValue(file)?.url;
    if (!path || !(width > 0) || !(height > 0)) return;
    // 只有同一版视频才优先保留原片尺寸。临时地址和浏览器 File 不能随画布保存。
    const source = videoVersion?.();
    const version = typeof source === "string" && source && !source.startsWith("blob:") ? source : undefined;
    if (preview && size.value?.preview === false && (!videoVersion || !source || (version && size.value.version === version))) return;
    if (size.value?.width === width && size.value.height === height && size.value.preview === preview && size.value.version === version) return;
    // 换素材的一方保存尺寸。接收方可能先解码完成，不能因为补齐尺寸回发整份节点。
    const next = { url: path, width, height, preview, ...(version ? { version } : {}) };
    if (collab?.isRemoteChange?.(node.id)) measured.value = next;
    else (node.data as { mediaSize?: unknown }).mediaSize = next;
  }
  watch([() => toValue(file)?.url, ready, () => !!size.value, revision], ([path, visible, known], _previous, onCleanup) => {
    if (measured.value && measured.value.url !== path) measured.value = undefined;
    querying.value = false;
    if (!path || !visible || known || thumbnailKind(path) !== "image") return;
    let query: Promise<{ width: number; height: number }> | undefined;
    try { query = getWorkspaceFiles().imageSize?.(path); } catch { /* 没有工作区时由原文件给出尺寸 */ }
    if (!query) return;
    let current = true;
    onCleanup(() => { current = false; });
    querying.value = true;
    query.then(result => { if (current && toValue(file)?.url === path) remember(result.width, result.height); }, () => {}).finally(() => { if (current) querying.value = false; });
  }, { immediate: true });
  // 换文件后尺寸还不知道时沿用上一个比例，节点不会先缩回默认大小。
  const aspect = ref(0);
  watch(size, value => { if (value) aspect.value = value.width / value.height; }, { immediate: true, flush: "sync" });
  return {
    resolution: computed(() => size.value?.preview === false ? `${size.value.width}x${size.value.height}` : ""),
    aspect,
    unknown: computed(() => !size.value && !querying.value),
    remember,
    invalidate,
  };
}

// 显式重选同一路径时让浏览器重新读取。单文件版已经分配了新的 Blob 地址。
export function refreshedMediaUrl(src: string, revision: number) {
  if (!revision || !src || src.startsWith("blob:")) return src;
  const url = new URL(src, document.baseURI);
  url.searchParams.set("refresh", String(revision));
  return url.href;
}

/** 节点记住的当前文件的像素尺寸（见 useMediaSize），记的不是这个文件或没有记时为 undefined。 */
export function savedMediaSize(data: unknown, path: string | undefined) {
  const saved = (data as { mediaSize?: { url?: unknown; width?: unknown; height?: unknown; preview?: unknown; version?: unknown } }).mediaSize;
  return path && saved?.url === path && typeof saved.width === "number" && typeof saved.height === "number" && Number.isSafeInteger(saved.width) && Number.isSafeInteger(saved.height) && saved.width > 0 && saved.height > 0
    ? { width: saved.width, height: saved.height, version: typeof saved.version === "string" ? saved.version : undefined, preview: typeof saved.preview === "boolean" ? saved.preview : undefined } : undefined;
}

// ACT: 页面上同时加载的原文件（原图、视频本身）按估算的内存合计不超过这么多：原图按解码后每像素 4 字节算，视频按 originalVideoCost 算，
// 不算原图的压缩数据和浏览器自己的缓存。约合同时看 6 张 2000 万像素的原图；不够用时再调大，或按设备内存算。
const originalBudget = 512 * 1024 * 1024;
/** 视频本身计入原文件额度的估算内存（解码器和预读的缓冲），不按分辨率细算。 */
export const originalVideoCost = 64 * 1024 * 1024;
/** 要原文件的急迫程度，越大越优先。pinned 是用户正在用的（编辑、播放、全屏、挂到文档），总是给，也计入合计。 */
export const originalDemand = { background: 1, selected: 2, attended: 3, pinned: 4 } as const;
const originalBudgetKey = Symbol.for("toonflow.originalBudget");
type OriginalClaim = { level: number; since: number; cost: number; granted: boolean; grant(value: boolean): void };
type OriginalBudget = { claims: Set<OriginalClaim>; clock: number; pending: boolean };

// 先给级别高的，同一级别先给最近提出或升级的；放不下的跳过，后面小一些的放得下仍然给。级别最高的一个非 pinned 需求总会给，单张超过额度的原图也看得到。
function allocateOriginals(budget: OriginalBudget) {
  budget.pending = false;
  let total = 0;
  let first = true;
  for (const claim of [...budget.claims].sort((a, b) => b.level - a.level || b.since - a.since)) {
    const pinned = claim.level >= originalDemand.pinned;
    const granted = pinned || first || total + claim.cost <= originalBudget;
    if (!pinned) first = false;
    if (granted) total += claim.cost;
    if (claim.granted === granted) continue;
    claim.granted = granted;
    claim.grant(granted);
  }
}

/**
 * 原文件（原图、视频本身）的加载名额，整个页面共用一份额度（见 originalBudget）：同屏、选中的节点再多，同时加载的原文件也有上限，不会占满页面的内存。
 * level 返回现在要不要原文件、有多急（originalDemand 里的级别，0 是不要）；cost 返回估算的内存字节数。
 * 返回值为 true 时才加载。额度不够时已给的名额也会收回，调用方随之放掉原文件、回到缩略图；前面的需求撤掉后，排在后面的自动补上。
 * ACT: 名额按需求一起重新分配，同一轮的变化合并到一个微任务里算一次；需求有几百个时也只是排一次序。
 */
export function useOriginalSlot(level: () => number, cost: () => number) {
  // 每个插件各自打包这份代码：额度放在全局，所有插件的节点共用一份。
  const host = globalThis as typeof globalThis & { [originalBudgetKey]?: OriginalBudget };
  const budget = host[originalBudgetKey] ??= { claims: new Set(), clock: 0, pending: false };
  const granted = ref(false);
  const claim: OriginalClaim = { level: 0, since: 0, cost: 0, granted: false, grant: value => { granted.value = value; } };
  function schedule() {
    if (budget.pending) return;
    budget.pending = true;
    queueMicrotask(() => allocateOriginals(budget));
  }
  watch([level, cost], ([value, bytes], previous) => {
    if (value !== previous?.[0]) claim.since = ++budget.clock;
    claim.level = value;
    claim.cost = bytes;
    if (value) budget.claims.add(claim);
    else if (budget.claims.delete(claim)) {
      claim.granted = false;
      claim.grant(false);
    } else return;
    schedule();
  }, { immediate: true });
  onScopeDispose(() => {
    if (budget.claims.delete(claim)) schedule();
  });
  return readonly(granted);
}

const loadQueueKey = Symbol.for("toonflow.mediaLoadQueue");

/**
 * 只是为了读尺寸或截封面而加载视频时先排队，整个页面同时最多加载两个：打开还没有封面的旧画布时，不会几十个视频一起解码、截帧造成卡顿。
 * granted 在轮到时兑现；加载完成、失败或不再需要时调用 release，把名额让给下一个。拿到名额 20 秒后自动让出，卡住的加载不会堵住队列。
 */
export function acquireMediaLoad() {
  const host = globalThis as typeof globalThis & { [loadQueueKey]?: { running: number; waiting: (() => void)[] } };
  const queue = host[loadQueueKey] ??= { running: 0, waiting: [] };
  let state: "waiting" | "running" | "released" = "waiting";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let start = () => {};
  const granted = new Promise<void>(resolve => {
    start = () => {
      state = "running";
      timer = setTimeout(release, 20000);
      resolve();
    };
  });
  function release() {
    if (state === "released") return;
    const running = state === "running";
    state = "released";
    clearTimeout(timer);
    if (!running) {
      const index = queue.waiting.indexOf(start);
      if (index >= 0) queue.waiting.splice(index, 1);
      return;
    }
    const next = queue.waiting.shift();
    if (next) next();
    else queue.running--;
  }
  if (queue.running < 2) {
    queue.running++;
    start();
  } else queue.waiting.push(start);
  return { granted, release };
}
