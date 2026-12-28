<template>
  <div ref="menu" class="referenceMenu nodrag nopan nowheel" :class="{ categorized }" :style="menuStyle" role="dialog" aria-label="引用素材" :aria-busy="busy" @pointerdown.stop @mousedown.stop @keydown="handleKeydown">
    <label class="searchBox">
      <icon-search :size="16" aria-hidden="true" />
      <input v-model="search" type="search" :placeholder="categorized ? '搜索全部分类中的素材' : '搜索'" aria-label="搜索参考和素材" :disabled="busy" @focus="!categorized && (activeKey = '')" />
    </label>
    <div class="menuBody" :style="{ '--referenceRows': referenceRows || undefined, '--rowHeight': rowHeight + 'px' }" @scroll="updatePosition">
      <div v-if="referenceGroups.length" class="referenceCategories" role="group" aria-label="引用分类">
        <button v-for="group in referenceGroups" :key="group.name" class="menuItem" type="button"
          :aria-pressed="group === currentGroup" :disabled="busy" @mousedown.prevent
          @pointermove="hoverCategory($event, group.name)" @focus="category = group.name" @click="category = group.name">
          <span class="itemName">{{ group.name }}</span><span class="count">{{ group.items.length }}</span>
        </button>
      </div>
      <section v-if="visibleReferences.length" ref="referenceList" class="referenceSection" :aria-label="currentGroup?.name || '参考引用'" @scroll="syncScroll">
        <div v-if="range.start" aria-hidden="true" :style="{ height: range.start * rowHeight + 'px' }"></div>
        <button v-for="item in renderedItems" :key="item.id" type="button" class="menuItem"
          :class="{ active: activeKey === `reference:${item.id}` }" :data-key="`reference:${item.id}`"
          :title="item.label || item.name" :disabled="busy || item.unavailable" @mousedown.prevent
          @pointermove="!item.unavailable && focusReference(item.id)" @focus="focusReference(item.id)" @click="emit('select', item.id)">
          <promptReferenceThumbnail :dataType="item.dataType" :avatar="item.avatar" />
          <span v-if="categorized && search.trim()" class="itemName">
            <template v-for="(part, index) in highlight(item.label || item.name)" :key="index">
              <mark v-if="index === 1">{{ part }}</mark><template v-else>{{ part }}</template>
            </template>
          </span>
          <span v-else class="itemName">{{ item.label || item.name }}</span>
        </button>
        <div v-if="range.end < visibleReferences.length" aria-hidden="true" :style="{ height: (visibleReferences.length - range.end) * rowHeight + 'px' }"></div>
      </section>
      <div v-else-if="categorized" class="noMatch" role="status">无匹配结果</div>
      <section v-if="!search.trim() && (materials.length || hasAssetLibrary)" class="materialSection" aria-label="素材引用">
        <button v-for="group in groups" :key="group.type" type="button" class="menuItem categoryItem" :class="{ active: activeGroup === group.type || activeKey === `group:${group.type}` }" :data-key="`group:${group.type}`" :disabled="busy || !group.items.length" aria-haspopup="true" :aria-expanded="activeGroup === group.type" @mousedown.prevent @mouseenter="openGroup(group.type)" @focus="openGroup(group.type)" @click="openGroup(group.type)">
          <component :is="group.icon" class="itemIcon" :size="18" aria-hidden="true" />
          <span class="itemName">{{ group.label }}</span>
          <icon-chevron-right :size="14" aria-hidden="true" />
        </button>
      </section>
      <template v-else>
        <section v-for="group in matchingGroups" :key="group.type" class="materialSection" :aria-label="group.label">
          <h2 class="sectionTitle">{{ group.label }}</h2>
          <button v-for="item in group.items" :key="item.id" type="button" class="menuItem" :class="{ active: activeKey === `material:${item.id}` }" :data-key="`material:${item.id}`" :title="item.name" :disabled="busy || item.disabled" @mousedown.prevent @mouseenter="activeKey = `material:${item.id}`" @focus="activeKey = `material:${item.id}`" @click="emit('selectMaterial', item.id)">
            <promptReferenceThumbnail :dataType="item.dataType" :media="item.media" />
            <span class="itemName">{{ item.name }}</span>
          </button>
        </section>
      </template>
    </div>
    <button v-if="hasAssetLibrary" type="button" class="menuItem libraryItem" :class="{ active: activeKey === 'library' }" data-key="library" :disabled="busy" @mousedown.prevent @mouseenter="activeGroup = undefined; activeKey = 'library'" @focus="activeGroup = undefined; activeKey = 'library'" @click="emit('selectAsset')">
      <icon-library-photo class="itemIcon" :size="18" aria-hidden="true" />
      <span class="itemName">{{ getPlatformName() ? "素材库" : "全局素材库" }}</span>
    </button>
    <div v-if="activeGroup && !search.trim()" ref="submenu" class="materialPopup" :style="submenuStyle" :aria-label="activeCategory?.label">
      <button v-for="item in activeCategory?.items" :key="item.id" type="button" class="menuItem" :class="{ active: activeKey === `material:${item.id}` }" :data-key="`material:${item.id}`" :title="item.name" :disabled="busy || item.disabled" @mousedown.prevent @mouseenter="activeKey = `material:${item.id}`" @focus="activeKey = `material:${item.id}`" @click="emit('selectMaterial', item.id)">
        <promptReferenceThumbnail :dataType="item.dataType" :media="item.media" />
        <span class="itemName">{{ item.name }}</span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { IconChevronRight, IconFileText, IconLibraryPhoto, IconMusic, IconPhoto, IconSearch, IconVideo } from "@tabler/icons-vue";
import type { MaterialMention, ReferenceMention } from "../useNodeReferences";
import { getPlatformName } from "../groupNodeModels";
import promptReferenceThumbnail from "./promptReferenceThumbnail.vue";

const props = defineProps<{
  references: ReferenceMention[];
  materials: MaterialMention[];
  query: string;
  anchor: { left: number; top: number; bottom: number };
  zIndex: number;
  busy?: boolean;
  hasAssetLibrary: boolean;
}>();
const emit = defineEmits<{ select: [id: string]; selectMaterial: [id: string]; selectAsset: []; close: [] }>();
const menu = ref<HTMLElement>();
const referenceList = ref<HTMLElement>();
const category = ref("");
const submenu = ref<HTMLElement>();
const search = ref(props.query);
const activeGroup = ref<MaterialMention["dataType"]>();
const activeKey = ref("");
const menuPosition = ref({ left: "0px", top: "0px" });
const submenuStyle = ref({ left: "0px", top: "0px" });
const menuStyle = computed(() => ({ ...menuPosition.value, zIndex: props.zIndex }));
const categories = [
  { type: "IMAGE", label: "图片", icon: IconPhoto },
  { type: "VIDEO", label: "视频", icon: IconVideo },
  { type: "AUDIO", label: "音频", icon: IconMusic },
  { type: "STRING", label: "文本", icon: IconFileText },
] as const;
const groups = computed(() => categories.map(group => ({ ...group, items: props.materials.filter(item => item.dataType === group.type) })));
const matches = (name: string) => name.toLocaleLowerCase().includes(search.value.trim().toLocaleLowerCase());
const filterReferences = (items: ReferenceMention[]) => items.filter(item => matches(item.label || item.name));
// 面板给出的分类只用于展示，不参与引用 ID 和节点连线的解析。
const allReferenceGroups = computed(() => {
  if (!props.references.some(item => item.category?.trim())) return [];
  const result = new Map<string, ReferenceMention[]>();
  for (const item of props.references) {
    const name = item.category?.trim() || "其他";
    const group = result.get(name);
    if (group) group.push(item);
    else result.set(name, [item]);
  }
  return Array.from(result, ([name, items]) => ({ name, items }));
});
const categorized = computed(() => allReferenceGroups.value.length > 0);
// 按筛选前最长的一组预留高度，向上弹出时搜索框不会随结果数量跳动。
const referenceRows = computed(() => allReferenceGroups.value.reduce((rows, group) => Math.max(rows, group.items.length), allReferenceGroups.value.length));
const referenceGroups = computed(() => search.value.trim()
  ? allReferenceGroups.value.map(({ name, items }) => ({ name, items: filterReferences(items) })).filter(group => group.items.length)
  : allReferenceGroups.value);
const currentGroup = computed(() => referenceGroups.value.find(group => group.name === category.value) ?? referenceGroups.value[0]);
const visibleReferences = computed(() => categorized.value ? currentGroup.value?.items ?? [] : filterReferences(props.references));
// 分类列表按固定行高预留滚动空间，只挂载可见缩略图和上下两行缓冲。
const rowHeight = 44;
const scrollTop = ref(0);
const pageHeight = ref(0);
const positions = new Map<string, { top: number; key: string }>();
const range = computed(() => {
  const length = visibleReferences.value.length;
  if (!categorized.value) return { start: 0, end: length };
  return {
    start: Math.max(0, Math.floor(scrollTop.value / rowHeight) - 2),
    end: Math.min(length, Math.ceil((scrollTop.value + pageHeight.value) / rowHeight) + 2),
  };
});
const renderedItems = computed(() => visibleReferences.value.slice(range.value.start, range.value.end));
const matchingGroups = computed(() => groups.value.map(group => ({ ...group, items: group.items.filter(item => matches(item.name)) })).filter(group => group.items.length));
const activeCategory = computed(() => groups.value.find(group => group.type === activeGroup.value));

watch(() => props.query, value => { search.value = value; });
// 保留用户明确选择的分类。仅无匹配时临时显示其他分类，清空搜索后回到原分类。
watch(search, () => {
  activeGroup.value = undefined;
  if (!categorized.value) activeKey.value = "";
});
watch([() => currentGroup.value?.name, search], ([name, query], [previous, oldQuery]) => {
  if (!categorized.value) return;
  if (previous && !oldQuery?.trim()) positions.set(previous, { top: scrollTop.value, key: activeKey.value });
  const saved = name && !query.trim() ? positions.get(name) : undefined;
  // 达到引用上限后，可复用的素材可能在列表末尾。仅首次进入时定位，手动滚动不回跳。
  const first = visibleReferences.value.findIndex(item => !item.unavailable);
  scrollTop.value = saved?.top ?? Math.max(0, first) * rowHeight;
  activeKey.value = saved?.key ?? "";
}, { immediate: true });
watch([referenceList, visibleReferences, search], () => {
  if (!categorized.value || !referenceList.value) return;
  referenceList.value.scrollTop = scrollTop.value;
  syncScroll();
}, { flush: "post" });
watch([() => props.anchor, activeGroup, visibleReferences, matchingGroups], updatePosition, { flush: "post" });

function syncScroll() {
  const list = referenceList.value;
  if (!categorized.value || !list) return;
  scrollTop.value = Math.max(0, list.scrollTop);
  pageHeight.value = list.clientHeight;
  const first = Math.ceil((scrollTop.value - 0.5) / rowHeight);
  const end = Math.floor((scrollTop.value + pageHeight.value + 0.5) / rowHeight);
  const rows = visibleReferences.value.slice(first, Math.max(first + 1, end)).filter(item => !item.unavailable);
  if (!rows.some(item => "reference:" + item.id === activeKey.value)) {
    activeKey.value = rows.length ? "reference:" + rows[0].id : "";
  }
}

function hoverCategory(event: PointerEvent, name: string) {
  if (event.pointerType === "mouse" && currentGroup.value?.name !== name) category.value = name;
}

function focusReference(id: string) {
  activeGroup.value = undefined;
  activeKey.value = "reference:" + id;
}

function highlight(name: string) {
  const term = search.value.trim();
  const start = name.toLocaleLowerCase().indexOf(term.toLocaleLowerCase());
  return [name.slice(0, start), name.slice(start, start + term.length), name.slice(start + term.length)];
}

function updatePosition() {
  const element = menu.value;
  if (!element) return;
  // 光标坐标是视口像素，固定定位和 offsetWidth 使用缩放前的布局像素。
  const zoom = element.currentCSSZoom || Number(getComputedStyle(document.documentElement).getPropertyValue("--uiZoom")) || 1;
  const width = window.innerWidth / zoom;
  const height = window.innerHeight / zoom;
  const left = Math.max(8, Math.min(props.anchor.left / zoom, width - element.offsetWidth - 8));
  const below = props.anchor.bottom / zoom + 6;
  const above = props.anchor.top / zoom - 6;
  const top = below + element.offsetHeight <= height - 8 || height - below > above ? below : above - element.offsetHeight;
  const clampTop = (y: number, size: number) => `max(calc(var(--titleBarHeight, 0px) + 8px), ${Math.min(y, height - size - 8)}px)`;
  menuPosition.value = { left: `${left}px`, top: clampTop(top, element.offsetHeight) };
  const panel = submenu.value;
  if (!panel) return;
  const button = Array.from(element.querySelectorAll<HTMLElement>(".categoryItem")).find(item => item.dataset.key === `group:${activeGroup.value}`);
  const panelLeft = left + element.offsetWidth + 6;
  submenuStyle.value = {
    left: `${Math.max(8, Math.min(panelLeft + panel.offsetWidth <= width - 8 ? panelLeft : left - panel.offsetWidth - 6, width - panel.offsetWidth - 8))}px`,
    top: clampTop(button ? button.getBoundingClientRect().top / zoom : top, panel.offsetHeight),
  };
}

function openGroup(type: MaterialMention["dataType"]) {
  if (props.busy || !groups.value.find(group => group.type === type)?.items.length) return;
  activeGroup.value = type;
  activeKey.value = `group:${type}`;
}

function getButtons(inSubmenu = false) {
  return Array.from((inSubmenu ? submenu.value : menu.value)?.querySelectorAll<HTMLButtonElement>("button[data-key]:not(:disabled)") ?? [])
    .filter(button => inSubmenu || !submenu.value?.contains(button));
}

function navigateReferences(event: KeyboardEvent) {
  const list = referenceList.value;
  if (!list) return;
  const items = visibleReferences.value;
  const current = items.findIndex(item => !item.unavailable && "reference:" + item.id === activeKey.value);
  const key = event.key;
  if (key === "Enter") {
    if (current >= 0 && current * rowHeight >= list.scrollTop - 1 && (current + 1) * rowHeight <= list.scrollTop + list.clientHeight + 1) {
      emit("select", items[current].id);
    }
    return;
  }
  const step = key === "ArrowUp" || key === "PageUp" || key === "End" ? -1 : 1;
  const page = Math.max(1, Math.floor(list.clientHeight / rowHeight));
  const first = Math.floor(list.scrollTop / rowHeight);
  let next = current < 0 ? first + (step < 0 ? page - 1 : 0) : current + step;
  if (key === "Home") next = 0;
  else if (key === "End") next = items.length - 1;
  else if (key === "PageUp" || key === "PageDown") {
    next = Math.min(items.length - 1, Math.max(0, (current < 0 ? first : current) + step * page));
  } else next = (next + items.length) % items.length;
  for (let i = 0; i < items.length && items[next].unavailable; i++) {
    next = (next + step + items.length) % items.length;
  }
  if (items[next].unavailable) return;
  focusReference(items[next].id);
  const top = next * rowHeight;
  if (key === "PageDown" || key === "PageUp") list.scrollTop = top - Math.max(0, current - first) * rowHeight;
  else if (top < list.scrollTop) list.scrollTop = top;
  else if (top + rowHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + rowHeight - list.clientHeight;
  syncScroll();
  if (event.target instanceof HTMLButtonElement) {
    void nextTick(() => list.querySelector<HTMLButtonElement>(".active")?.focus({ preventScroll: true }));
  }
}

function handleKeydown(event: KeyboardEvent) {
  const jump = categorized.value && ["PageUp", "PageDown", "Home", "End"].includes(event.key);
  if (event.isComposing || !jump && !["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Enter", "Escape"].includes(event.key)) return false;
  if (jump && (event.ctrlKey || event.metaKey || event.shiftKey || event.target instanceof HTMLInputElement && ["Home", "End"].includes(event.key))) return false;
  const inSubmenu = !!activeGroup.value && activeKey.value.startsWith("material:");
  const switchGroup = currentGroup.value && (event.key === "ArrowLeft" || event.key === "ArrowRight");
  if (switchGroup && event.target instanceof HTMLInputElement && event.target.value) return false;
  if (!switchGroup && (event.key === "ArrowLeft" && !inSubmenu || event.key === "ArrowRight" && !activeKey.value.startsWith("group:"))) return false;
  event.preventDefault();
  event.stopPropagation();
  if (event.key === "Escape") { emit("close"); return true; }
  if (props.busy) return true;
  if (switchGroup) {
    const list = referenceGroups.value;
    const index = list.indexOf(currentGroup.value);
    const step = event.key === "ArrowLeft" ? -1 : 1;
    const next = (index + step + list.length) % list.length;
    const button = menu.value?.querySelectorAll<HTMLButtonElement>(".referenceCategories button")[next];
    if (event.target instanceof HTMLButtonElement) button?.focus({ preventScroll: true });
    category.value = list[next].name;
    button?.scrollIntoView({ block: "nearest" });
    return true;
  }
  if (categorized.value) {
    navigateReferences(event);
    return true;
  }
  if (event.key === "ArrowLeft") {
    activeKey.value = `group:${activeGroup.value}`;
    activeGroup.value = undefined;
    return true;
  }
  const buttons = getButtons(inSubmenu);
  const index = buttons.findIndex(button => button.dataset.key === activeKey.value);
  if (event.key === "ArrowRight" || event.key === "Enter" && activeKey.value.startsWith("group:")) {
    const category = groups.value.find(group => `group:${group.type}` === activeKey.value);
    if (category) {
      openGroup(category.type);
      void nextTick(() => { activeKey.value = getButtons(true)[0]?.dataset.key || activeKey.value; });
    }
    return true;
  }
  if (event.key === "Enter") { buttons[Math.max(0, index)]?.click(); return true; }
  const next = index < 0 ? event.key === "ArrowDown" ? 0 : buttons.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
  const button = buttons[next];
  if (button) {
    activeKey.value = button.dataset.key || "";
    if (!inSubmenu) activeGroup.value = undefined;
    button.scrollIntoView({ block: "nearest" });
  }
  return true;
}

let resizeObserver: ResizeObserver | undefined;
onMounted(() => {
  updatePosition();
  resizeObserver = new ResizeObserver(() => {
    syncScroll();
    updatePosition();
  });
  if (menu.value) resizeObserver.observe(menu.value);
  window.addEventListener("resize", updatePosition);
});
onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  window.removeEventListener("resize", updatePosition);
});
defineExpose({ handleKeydown, contains: (target: Node) => !!menu.value?.contains(target) });
</script>

<style scoped lang="scss">
.referenceMenu {
  position: fixed;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: 220px;
  max-width: calc(100vw / var(--uiZoom, 1) - 16px);
  max-height: min(440px, calc(var(--appContentHeight, 100vh) - 16px));
  padding: 4px;
  border: 1px solid var(--el-border-color-light);
  border-radius: var(--ui-radius-large, var(--el-border-radius-base));
  background: var(--el-bg-color-overlay);
  box-shadow: var(--el-box-shadow-light);
  color: var(--el-text-color-regular);
  font-size: var(--el-font-size-base);
  line-height: 22px;
  pointer-events: auto;

  .searchBox {
    display: flex;
    align-items: center;
    flex-shrink: 0;
    gap: 6px;
    margin-bottom: 4px;
    padding: 4px 8px;
    border: 1px solid var(--el-border-color);
    border-radius: var(--el-border-radius-base);
    color: var(--el-text-color-secondary);

    &:focus-within { border-color: var(--el-color-primary); }

    input {
      width: 100%;
      min-width: 0;
      padding: 0;
      border: 0;
      outline: none;
      background: transparent;
      color: var(--el-text-color-primary);
      font: inherit;

      &::placeholder { color: var(--el-text-color-placeholder); }
    }
  }

  .menuBody {
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;

    .materialSection {
      .sectionTitle {
        margin: 6px 8px 2px;
        color: var(--el-text-color-secondary);
        font-size: 11px;
        font-weight: 400;
        line-height: 18px;
      }
    }
  }

  &.categorized {
    width: 400px;
    padding: 6px;
    .searchBox { margin-bottom: 6px; }
    .menuBody {
      display: grid;
      grid-template-columns: 88px minmax(0, 1fr);
      grid-template-rows: minmax(0, 1fr);
      height: min(308px, calc(var(--referenceRows) * var(--rowHeight)));
      overflow: hidden;
      .referenceCategories, .referenceSection {
        min-height: 0;
        overflow-y: auto;
        overscroll-behavior: contain;
      }
      .referenceCategories {
        padding-inline-end: 4px;
        border-inline-end: 1px solid var(--el-border-color-lighter);
        button { min-height: 40px; }
        .count { font-size: 12px; font-variant-numeric: tabular-nums; color: var(--el-text-color-secondary); }
        [aria-pressed="true"] {
          background: var(--el-fill-color);
          color: var(--el-text-color-primary);
          font-weight: 500;
        }
      }
      .referenceSection {
        padding-inline-start: 4px;
        scrollbar-width: thin;
        overflow-anchor: none;
        .menuItem {
          gap: 8px; height: var(--rowHeight); padding: 4px 6px; border-radius: var(--ui-radius);
          &:disabled { color: var(--el-text-color-secondary); }
          &:disabled .referenceThumbnail { opacity: .55; }
          .referenceThumbnail { width: 34px; height: 34px; border-radius: var(--ui-radius-small); }
          .itemName {
            display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
            white-space: normal; line-height: 18px; overflow-wrap: anywhere;
          }
        }
        mark { color: var(--el-color-primary); background: transparent; font-weight: 600; }
      }
      .noMatch {
        grid-column: 1 / -1;
        display: grid;
        place-items: center;
        color: var(--el-text-color-secondary);
      }
    }
  }

  .menuItem {
    display: flex;
    align-items: center;
    gap: 6px;
    box-sizing: border-box;
    width: 100%;
    min-height: 32px;
    padding: 4px 8px;
    border: 0;
    border-radius: var(--el-border-radius-small);
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;

    &:focus-visible { outline: 1px solid var(--el-color-primary); outline-offset: -1px; }
    &:disabled { color: var(--el-text-color-disabled); cursor: not-allowed; }

    .itemIcon { flex-shrink: 0; width: 22px; }

    .itemName {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }

  &:not(.categorized) .menuItem:hover:not(:disabled),
  .menuItem.active:not(:disabled) {
    background: var(--el-color-primary-light-9);
    color: var(--el-color-primary);
  }

  .libraryItem {
    flex-shrink: 0;
  }

  .materialPopup {
    position: fixed;
    box-sizing: border-box;
    width: 220px;
    max-width: calc(100vw / var(--uiZoom, 1) - 16px);
    max-height: min(360px, calc(var(--appContentHeight, 100vh) - 16px));
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 4px;
    border: 1px solid var(--el-border-color-light);
    border-radius: var(--ui-radius-large, var(--el-border-radius-base));
    background: var(--el-bg-color-overlay);
    box-shadow: var(--el-box-shadow-light);
  }
}
</style>
