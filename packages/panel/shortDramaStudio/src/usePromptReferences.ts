import { computed, inject, provide, shallowRef, watch, type ComputedRef, type InjectionKey } from "vue";
import type { PanelPromptReference } from "@toonflow/panel-scaffold/runtime";
import { episodeAssets } from "./assets";
import { referenceLimit } from "./mentions";
import type { Episode, StudioContext } from "./studioTypes";

type Candidates = { items: PanelPromptReference[]; known: Set<string> };
const referencesKey: InjectionKey<ComputedRef<Candidates>> = Symbol("promptReferences");
const categories = { outfit: "人物", scene: "场景", prop: "道具" };
const categoryOrder = { outfit: 0, scene: 1, prop: 2 };

export function providePromptReferences(ctx: StudioContext, episode: Episode) {
  const assets = computed(() => {
    if (!episode.clips.length) return [];
    // 只调整菜单显示顺序，保留本集资产及视频请求中的引用顺序。
    const items = episodeAssets(ctx.pool, episode).sort((a, b) => categoryOrder[a.kind] - categoryOrder[b.kind]);
    return [
      ...items.map(item => ({ id: "A" + item.id, name: item.name, category: categories[item.kind], path: item.path })),
      ...ctx.pool.screenshots.map(item => ({ id: "S" + item.id, name: item.name, category: "截图", path: item.path })),
      ...items.filter(item => item.audioPath).map(item => ({ id: "T" + item.id, name: item.name + "音色", category: "音频", path: undefined })),
    ];
  });
  // 同一文件可以对应多个造型。剧集切换或图片集合改变时才释放这一组地址。
  const paths = computed<Set<string>>(previous => {
    const next = new Set(assets.value.flatMap(item => item.path ? [item.path] : []));
    return previous?.size === next.size && [...next].every(path => previous.has(path)) ? previous : next;
  });
  const avatars = shallowRef(new Map<string, string>());
  watch(paths, async (values, _, onCleanup) => {
    const leases = [...values].map(path => ({ path, lease: ctx.files.acquireUrl(path) }));
    let current = true;
    onCleanup(() => {
      current = false;
      for (const { lease } of leases) lease.release();
    });
    const urls = await Promise.allSettled(leases.map(item => item.lease.url));
    // 缩略图不可用时仍按 ID 保留引用，生成时由视频模块核对实际文件。
    if (current) avatars.value = new Map(urls.flatMap((result, index) =>
      result.status === "fulfilled" ? [[leases[index].path, result.value] as const] : []));
  }, { immediate: true });

  provide(referencesKey, computed(() => {
    const names = new Set<string>();
    const duplicates = new Set<string>();
    for (const item of assets.value) {
      if (names.has(item.name)) duplicates.add(item.name);
      names.add(item.name);
    }
    const known = new Set<string>();
    const items: PanelPromptReference[] = [];
    for (const { id, name, category, path } of assets.value) {
      if (known.has(id)) continue;
      known.add(id);
      items.push({
        id, category, name: duplicates.has(name) ? name + " · " + id : name, dataType: id.startsWith("T") ? "AUDIO" : "IMAGE",
        avatar: path ? avatars.value.get(path) : undefined,
      });
    }
    return { items, known };
  }));
}

export function usePromptReferences(ids: ComputedRef<Set<string>>) {
  const candidates = inject(referencesKey)!;
  return computed(() => {
    const { items, known } = candidates.value;
    const selected = ids.value;
    const missing = [...selected].filter(id => !known.has(id));
    const available = selected.size < referenceLimit ? items : items.map(item => selected.has(item.id) ? item : { ...item, unavailable: true });
    if (!missing.length) return available;
    return available.concat(missing.map<PanelPromptReference>(id => ({
      id, name: "未知素材 · " + id, dataType: "STRING", unavailable: true,
    })));
  });
}
