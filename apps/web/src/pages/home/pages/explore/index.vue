<template>
  <section ref="exploreElement" class="explore" aria-labelledby="exploreTitle">
    <div class="exploreToolbar">
      <h2 id="exploreTitle">探索</h2>
      <div class="toolbarActions">
        <el-input v-model="search" class="searchInput" :prefixIcon="IconSearch" placeholder="搜索项目" aria-label="搜索云端项目" clearable />
        <el-button :icon="IconPlus" aria-haspopup="dialog" :aria-expanded="publishVisible" @click="publishVisible = true">发布作品</el-button>
      </div>
    </div>
    <div class="categoryFilters" role="group" aria-label="项目分类">
      <button type="button" :class="{ active: !selectedCategory }" :aria-pressed="!selectedCategory" @click="selectedCategory = ''">全部</button>
      <button
        v-for="category in orderedCategories"
        :key="category.id"
        type="button"
        :class="{ active: selectedCategory === category.id, preferred: category.preferred }"
        :aria-pressed="selectedCategory === category.id"
        :title="category.preferred ? '依据你的立项偏好优先展示' : undefined"
        @click="selectedCategory = category.id"
      >{{ category.name }}<span v-if="category.preferred" class="preferredTag">偏好</span></button>
    </div>
    <p v-if="preferenceGenres.length" class="preferenceNote">
      你的立项偏好：{{ preferenceGenres.slice(0, 5).join(" / ") }}<template v-if="hasPreferredCategory">，命中分类已排前</template>
    </p>
    <div ref="gridElement" class="projectGrid" :style="{ height: `${rowVirtualizer.getTotalSize()}px` }" :aria-busy="loading" aria-label="云端项目">
      <div v-for="{ row, items } in visibleRows" :key="String(row.key)" class="projectRow" :style="{ height: `${row.size}px`, gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))`, transform: `translateY(${row.start - scrollMargin}px)` }">
        <exploreCard v-for="item in items" :key="item.id" :item="item" @click="selectedProjectId = item.id" />
      </div>
    </div>
    <div v-if="unavailable" class="loadStatus" role="status" aria-live="polite">未开放</div>
    <div v-else-if="loading || loadError" class="loadStatus" :role="loadError ? 'alert' : 'status'" aria-live="polite">
      <template v-if="loadError">
        <span>{{ loadError }}</span>
        <el-button text @click="loadMore">重试</el-button>
      </template>
      <span v-else>正在加载作品…</span>
    </div>
    <exploreDetail v-if="selectedProjectId" :projectId="selectedProjectId" @close="selectedProjectId = ''" @open="emit('open', $event)" />
    <publishWorkDialog v-if="publishVisible" @closed="publishVisible = false" />
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useVirtualizer } from "@tanstack/vue-virtual";
import { IconPlus, IconSearch } from "@tabler/icons-vue";
import type { ExploreCategory, ExplorePage, ExploreProject } from "@toonflow/server/channel";
import { useWorkspaceStore, type Project } from "@/stores/workspace";
import { readBusinessRecords } from "@/lib/businessRecords";
import { recommendGenres } from "@/lib/genrePreference";
import http from "@/lib/http";
import exploreCard from "./exploreCard.vue";
import exploreDetail from "./exploreDetail.vue";
import publishWorkDialog from "./publishWorkDialog.vue";

const props = defineProps<{ scrollElement?: HTMLElement }>();
const emit = defineEmits<{ open: [project: Project] }>();
const exploreElement = ref<HTMLElement>();
const gridElement = ref<HTMLElement>();
const categories = ref<ExploreCategory[]>([]);
const projects = ref<ExploreProject[]>([]);
const selectedCategory = ref("");
const selectedProjectId = ref("");
const publishVisible = ref(false);
const workspaceStore = useWorkspaceStore();
// ACT: 立项偏好只用于分类排序和说明，不隐藏任何云端作品，也不上传本地选题记录。
const preferenceGenres = ref<string[]>([]);
const orderedCategories = computed(() => {
  const genres = preferenceGenres.value;
  return categories.value
    .map((category, index) => ({
      ...category,
      index,
      preferred: genres.some(genre => category.name.includes(genre) || genre.includes(category.name)),
    }))
    .sort((left, right) => Number(right.preferred) - Number(left.preferred) || left.index - right.index);
});
const hasPreferredCategory = computed(() => orderedCategories.value.some(category => category.preferred));

async function loadPreferenceGenres() {
  const directory = workspaceStore.project?.directory;
  if (!directory) {
    preferenceGenres.value = [];
    return;
  }
  try {
    const records = await readBusinessRecords(directory, "idea");
    const genres = recommendGenres({ records, limit: 10 })
      .filter(item => item.approved > 0)
      .map(item => item.genre);
    // ACT: 目录已切换时丢弃旧项目的异步结果。
    if (workspaceStore.project?.directory === directory) preferenceGenres.value = genres;
  } catch {
    if (workspaceStore.project?.directory === directory) preferenceGenres.value = [];
  }
}
const search = ref("");
const loading = ref(false);
const loadError = ref("");
const unavailable = ref(false);
const columnCount = ref(4);
const rowHeight = ref(200);
const scrollMargin = ref(0);
const rowVirtualizer = useVirtualizer<HTMLElement, HTMLDivElement>(computed(() => {
  const items = projects.value;
  const columns = columnCount.value;
  const height = rowHeight.value;
  return {
    count: Math.ceil(items.length / columns),
    getScrollElement: () => props.scrollElement ?? null,
    getItemKey: (index: number) => `${columns}:${items[index * columns]!.id}`,
    estimateSize: () => height,
    gap: 16,
    overscan: 2,
    scrollMargin: scrollMargin.value,
    useAnimationFrameWithResizeObserver: true,
  };
}));
const visibleRows = computed(() => rowVirtualizer.value.getVirtualItems().map(row => ({ row, items: projects.value.slice(row.index * columnCount.value, (row.index + 1) * columnCount.value) })));
const loadedIds = new Set<string>();
const loadedCursors = new Set<string | undefined>();
let nextCursor: string | undefined;
let hasMore = true;
let requestController: AbortController | undefined;
let searchTimer: ReturnType<typeof setTimeout> | undefined;
let filterPending = false;
let filterVersion = 0;
let layoutFrame = 0;
let disposed = false;

async function loadMore() {
  if (disposed || loading.value || !hasMore || filterPending) return;
  const controller = new AbortController();
  requestController = controller;
  const cursor = nextCursor;
  loading.value = true;
  loadError.value = "";
  unavailable.value = false;
  try {
    const result = await http<ExplorePage>({
      method: "POST", url: "/api/channel/community/getExploreProjects", signal: controller.signal,
      data: { cursor, limit: 24, categoryId: selectedCategory.value || undefined, searchKeyword: search.value.trim() || undefined },
    });
    if (controller.signal.aborted) return;
    if (result.nextCursor !== null && (result.nextCursor === cursor || loadedCursors.has(result.nextCursor))) throw new Error("云端分页游标重复，请重试");
    const newItems = [...new Map(result.list.map(item => [item.id, item])).values()].filter(item => !loadedIds.has(item.id));
    categories.value = result.categories;
    for (const item of newItems) loadedIds.add(item.id);
    projects.value.push(...newItems);
    loadedCursors.add(cursor);
    nextCursor = result.nextCursor ?? undefined;
    hasMore = result.nextCursor !== null;
  } catch (error) {
    if (controller.signal.aborted) return;
    unavailable.value = error instanceof Error && "status" in error && error.status === 404;
    if (!unavailable.value) loadError.value = error instanceof Error ? error.message : "加载作品失败，请重试";
  } finally {
    if (!controller.signal.aborted) {
      loading.value = false;
      await nextTick();
      scheduleLayout();
    }
  }
}

function scheduleLayout() {
  if (layoutFrame || disposed) return;
  layoutFrame = requestAnimationFrame(async () => {
    layoutFrame = 0;
    const scroll = props.scrollElement;
    const grid = gridElement.value;
    if (!scroll || !grid || !grid.clientWidth) return;
    columnCount.value = Math.min(4, Math.max(1, Math.floor((grid.clientWidth + 16) / 256)));
    rowHeight.value = Math.ceil((grid.clientWidth - (columnCount.value - 1) * 16) / columnCount.value * 2 / 3);
    scrollMargin.value = grid.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop - scroll.clientTop;
    await nextTick();
    if (disposed || scroll !== props.scrollElement) return;
    const listBottom = scrollMargin.value + rowVirtualizer.value.getTotalSize();
    if (!unavailable.value && !loadError.value && scroll.scrollTop + scroll.clientHeight + 600 >= listBottom) void loadMore();
  });
}

watch(rowHeight, () => rowVirtualizer.value.measure(), { flush: "post" });
watch([() => props.scrollElement, exploreElement], ([scroll, element], _previous, onCleanup) => {
  if (!scroll || !element) return;
  const observer = new ResizeObserver(scheduleLayout);
  observer.observe(scroll);
  observer.observe(element);
  if (scroll.firstElementChild) observer.observe(scroll.firstElementChild);
  scroll.addEventListener("scroll", scheduleLayout, { passive: true });
  scheduleLayout();
  onCleanup(() => {
    observer.disconnect();
    scroll.removeEventListener("scroll", scheduleLayout);
  });
}, { immediate: true, flush: "post" });

watch([selectedCategory, search], ([category], [previousCategory]) => {
  const version = ++filterVersion;
  requestController?.abort();
  clearTimeout(searchTimer);
  loading.value = false;
  loadError.value = "";
  filterPending = true;
  searchTimer = setTimeout(async () => {
    projects.value = [];
    loadedIds.clear();
    loadedCursors.clear();
    nextCursor = undefined;
    hasMore = true;
    await nextTick();
    if (disposed || version !== filterVersion) return;
    const scroll = props.scrollElement;
    if (scroll && exploreElement.value) {
      const top = scroll.scrollTop + exploreElement.value.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 24;
      if (scroll.scrollTop > top) scroll.scrollTo({ top: Math.max(0, top), behavior: "instant" });
    }
    filterPending = false;
    void loadMore();
    scheduleLayout();
  }, category === previousCategory ? 300 : 0);
}, { flush: "sync" });

onMounted(() => {
  void loadPreferenceGenres();
  void loadMore();
  scheduleLayout();
});
onUnmounted(() => {
  disposed = true;
  requestController?.abort();
  clearTimeout(searchTimer);
  cancelAnimationFrame(layoutFrame);
});
</script>

<style scoped lang="scss">
.explore {
  max-width: 1280px;
  margin: 0 auto;

  button {
    font: inherit;

    &:focus-visible {
      outline: 2px solid var(--el-color-primary);
      outline-offset: 3px;
    }
  }

  .exploreToolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 16px 24px;

    h2 {
      margin: 0;
      font-size: 22px;
      font-weight: 600;
      line-height: 1.5;
    }

    .toolbarActions {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-left: auto;

      .searchInput { width: 216px; }
    }
  }

  .categoryFilters {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin: 20px 0 8px;

    button {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 9px 12px;
      border: 0;
      border-radius: var(--ui-radius-large);
      background: transparent;
      color: var(--el-text-color-secondary);
      font-size: 13px;
      cursor: pointer;

      &:hover { color: var(--el-text-color-primary); }

      &.active {
        background: var(--el-fill-color);
        color: var(--el-text-color-primary);
        font-weight: 600;
      }

      &.preferred { color: var(--el-color-primary); }

      .preferredTag {
        padding: 0 5px;
        border-radius: 999px;
        background: var(--el-color-primary-light-9);
        color: var(--el-color-primary);
        font-size: 10px;
        line-height: 16px;
      }
    }
  }

  .preferenceNote {
    margin: 0 0 20px;
    color: var(--el-text-color-secondary);
    font-size: 12px;
  }

  .projectGrid {
    position: relative;
    overflow-anchor: none;

    .projectRow {
      position: absolute;
      top: 0;
      left: 0;
      display: grid;
      width: 100%;
      gap: 16px;
    }
  }

  .loadStatus {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-wrap: wrap;
    gap: 8px;
    padding: 20px 0;
    color: var(--el-text-color-secondary);
    font-size: 13px;
  }

  @media (max-width: 480px) {
    .exploreToolbar .toolbarActions {
      width: 100%;

      .searchInput { flex: 1; width: 0; }
    }
  }
}
</style>
