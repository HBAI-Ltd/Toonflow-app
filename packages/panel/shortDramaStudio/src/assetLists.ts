import { computed, nextTick, ref, watch, type ComputedRef } from "vue";
import type { Character } from "./assets";

export function useFolderSearch(folders: ComputedRef<Character[]>) {
  const query = ref("");
  const keyword = computed(() => query.value.trim().toLowerCase());
  // 有搜索词才建立索引。资产只取名称，避免每次输入都遍历资产对象和提示词。
  const index = computed(() => folders.value.map(role => ({
    role, name: role.name.toLowerCase(), description: role.description.toLowerCase(),
    outfits: role.outfits.map(item => item.name.toLowerCase()),
  })));
  const results = computed(() => {
    const text = keyword.value;
    const hints = new Map<Character, string>();
    if (!text) return { folders: folders.value, hints };
    const names: Character[] = [];
    const related: Character[] = [];
    for (const item of index.value) {
      if (item.name === text) names.unshift(item.role);
      else if (item.name.includes(text)) names.push(item.role);
      else {
        const hit = item.outfits.findIndex(name => name.includes(text));
        if (hit >= 0) hints.set(item.role, "资产 · " + item.role.outfits[hit].name);
        else if (!item.description.includes(text)) continue;
        related.push(item.role);
      }
    }
    return { folders: names.concat(related), hints };
  });
  const matches = computed(() => results.value.folders);
  const detail = (role: Character) => results.value.hints.get(role) ?? role.description;
  const assetQuery = (role: Character) => results.value.hints.has(role) ? query.value.trim() : "";
  return { query, matches, detail, assetQuery };
}

export function useAssetPage<T>(results: ComputedRef<T[]>, size: number, query: () => string = () => "") {
  const list = ref<HTMLElement>();
  const page = ref(1);
  const items = computed(() => results.value.slice((page.value - 1) * size, page.value * size));
  watch(() => results.value.length, total => {
    page.value = Math.min(page.value, Math.max(1, Math.ceil(total / size)));
  });
  watch(query, () => { page.value = 1; }, { flush: "sync" });
  watch([page, query], () => list.value?.scrollTo(0, 0), { flush: "post" });

  async function reveal(item?: T) {
    if (item === undefined) return;
    const index = results.value.indexOf(item);
    if (index < 0) return;
    page.value = Math.floor(index / size) + 1;
    await nextTick();
    list.value?.children[index % size]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  return { list, page, items, reveal };
}
