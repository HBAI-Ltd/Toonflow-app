<template>
  <div class="assetBrowser" role="region" aria-label="素材库">
    <aside class="browserSidebar" aria-label="素材目录">
      <button class="allAssets" :class="{ active: folder === '.' && !selectedTag }" type="button" :disabled="navigationLocked" @click="navigateTo('.')">
        <icon-layout-grid :size="19" aria-hidden="true" />
        <span>{{ team ? '团队素材库' : '全部素材' }}</span>
        <span class="assetCount">{{ allFiles.length }}</span>
      </button>
      <div class="directoryHeading"><span>文件夹</span><span>{{ allEntries.length - allFiles.length }}</span></div>
      <el-scrollbar v-if="directoryTree.length || tagCounts.length" class="directoryScroll">
        <el-tree class="directoryTree" :data="directoryTree" nodeKey="path" :props="{ label: 'name' }" :icon="IconChevronRight" :currentNodeKey="folder === '.' ? undefined : folder" :expandOnClickNode="false" :defaultExpandAll="generalSettings.assetFoldersExpanded" :defaultExpandedKeys="expandedFolders" :autoExpandParent="false" highlightCurrent emptyText="" @nodeClick="selectDirectory" @nodeExpand="(entry: DirectoryEntry) => emit('expandFolder', entry.path)" @nodeCollapse="(entry: DirectoryEntry) => emit('collapseFolder', entry.path)">
          <template #default="{ data, node }">
            <span class="directoryEntry" :title="data.source.error ? data.name + '：' + data.source.error : data.name" :aria-disabled="navigationLocked" @contextmenu.prevent.stop="!canSelect && !data.source.member && emit('menu', $event, data.source)">
              <span class="folderIcon">
                <component :is="node.expanded && !node.isLeaf ? IconFolderOpen : IconFolder" :size="17" aria-hidden="true" />
                <component :is="data.source.error ? IconCloudOff : IconCloud" v-if="data.source.remote" class="remoteBadge" :class="{ unavailable: data.source.error }" :size="10" role="img" :aria-label="data.source.error ? '远端文件夹无法访问' : '远端文件夹'" />
              </span>
              <span class="directoryName">{{ data.name }}</span>
            </span>
          </template>
        </el-tree>
        <template v-if="tagCounts.length">
          <div class="directoryHeading"><span>标签</span><span>{{ tagCounts.length }}</span></div>
          <button v-for="[tag, count] in tagCounts" :key="tag" class="tagButton" :class="{ active: selectedTag === tag }" type="button" :aria-pressed="selectedTag === tag" :disabled="navigationLocked" @click="selectTag(tag)">
            <icon-tag :size="16" aria-hidden="true" />
            <span class="tagName" :title="tag">{{ tag }}</span>
            <span class="assetCount">{{ count }}</span>
          </button>
        </template>
      </el-scrollbar>
    </aside>

    <section class="browserMain">
      <header class="browserHeader">
        <nav class="breadcrumb" aria-label="当前目录">
          <button type="button" :disabled="navigationLocked" @click="navigateTo('.')">{{ team ? '团队素材库' : '素材库' }}</button>
          <template v-for="part in breadcrumb" :key="part.path">
            <icon-chevron-right :size="13" aria-hidden="true" />
            <button type="button" :disabled="navigationLocked" :aria-current="part.path === folder ? 'page' : undefined" @click="navigateTo(part.path)">{{ part.name }}</button>
          </template>
        </nav>
        <div class="headingRow">
          <div class="directoryTitle">
            <div class="titleLine">
              <h2 :title="currentDirectory?.name ?? selectedTag">{{ currentDirectory?.name ?? selectedTag ?? (team ? '团队成员' : '全部素材') }}</h2>
              <el-button v-if="currentDirectory && !currentDirectory.member && !canSelect" class="directoryMore" text :icon="IconDots" :aria-label="'更多 ' + currentDirectory.name" title="目录操作" @click="emit('menu', $event, currentDirectory)" />
            </div>
            <p>{{ scopeFiles.length }} 个素材<span v-if="scopeDirectories.length"> · {{ scopeDirectories.length }} 个文件夹</span></p>
          </div>
          <el-input v-model="searchQuery" class="searchInput" :prefixIcon="IconSearch" :placeholder="folder === '.' ? '搜索全部素材' : '搜索当前文件夹'" aria-label="搜索素材" clearable @keydown.esc="clearSearch" />
          <div v-if="!canSelect" class="headerActions">
            <el-button class="createButton" :icon="IconFolderPlus" :disabled="teamRoot || newFolderParent !== undefined || loading" @click="emit('startFolder')">新建文件夹</el-button>
            <el-button v-if="!publicWeb" class="remoteButton" :icon="IconCloudPlus" :disabled="newFolderParent !== undefined || loading" @click="emit('addRemote')">添加远端文件夹</el-button>
            <el-button class="uploadButton" type="primary" :icon="IconUpload" :loading="uploading" :disabled="teamRoot || newFolderParent !== undefined || loading || selecting" @click="emit('upload')">本地上传</el-button>
          </div>
        </div>
        <p v-if="team" class="teamNotice">团队成员都能查看、修改和删除这里的素材原件。<template v-if="teamRoot && !canSelect">请先选择成员文件夹，再上传素材或新建文件夹。</template></p>
        <div v-if="!accept || filters.length > 2" class="filterRow" role="group" aria-label="素材类型">
          <div class="typeFilters">
            <button v-for="item in filters" :key="item.value" class="filterButton" :class="{ active: selectedKind === item.value }" type="button" :aria-pressed="selectedKind === item.value" @click="selectedKind = item.value">
              {{ item.label }}<span>{{ item.count }}</span>
            </button>
          </div>
          <div class="markFilter">
            <button v-if="selectedTag || selectedColor || minRating" class="filterButton" type="button" @click="clearMarkFilters">清除筛选</button>
            <div class="colorFilter" role="group" aria-label="按颜色筛选">
              <button v-for="(color, name) in assetColors" :key="name" class="colorDot" :class="{ active: selectedColor === name }" type="button" :aria-pressed="selectedColor === name" :aria-label="translate(color.label)" :title="translate(color.label)" :style="{ background: color.value }" @click="selectedColor = selectedColor === name ? undefined : name" />
            </div>
            <div class="ratingFilter" role="group" aria-label="按评级筛选">
              <button v-for="star in 5" :key="star" class="ratingStar" :class="{ active: star <= minRating }" type="button" :aria-pressed="star === minRating" :aria-label="t`${star} 星及以上`" :title="t`${star} 星及以上`" @click="minRating = minRating === star ? 0 : star">
                <icon-star :size="16" :fill="star <= minRating ? 'currentColor' : 'none'" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </header>

      <form v-if="newFolderParent !== undefined" class="newFolderRow" @submit.prevent="emit('saveFolder')">
        <icon-folder-plus :size="20" aria-hidden="true" />
        <el-input ref="folderInput" v-model="newFolderName" class="folderNameInput" aria-label="新文件夹名称" :disabled="folderSaving" @keydown.esc.prevent.stop="emit('cancelFolder')" />
        <el-button type="primary" nativeType="submit" :loading="folderSaving" :disabled="!newFolderName.trim()">创建</el-button>
        <el-button text :disabled="folderSaving" @click="emit('cancelFolder')">取消</el-button>
      </form>

      <el-scrollbar v-loading="loading" class="assetScroll" aria-label="素材列表">
        <div v-if="displayEntries.length" class="assetGrid">
          <article v-for="entry in displayEntries" :key="entry.path" class="assetCard" :class="{ picked: selectionOrder?.has(entry.path) }" :draggable="!canSelect && entry.type === 'file'" @dragstart="emit('drag', $event, entry)" @contextmenu.prevent.stop="!canSelect && !entry.member && emit('menu', $event, entry)">
            <component :is="canSelect || entry.type === 'directory' || mediaKind(entry) ? 'button' : 'div'" class="assetOpen" :type="canSelect || entry.type === 'directory' || mediaKind(entry) ? 'button' : undefined" :disabled="entry.type === 'directory' ? navigationLocked : canSelect && (selecting || !canSelect(entry))" :aria-pressed="entry.type === 'file' && selectionOrder ? selectionOrder.has(entry.path) : undefined" :aria-label="entry.type === 'directory' ? '打开文件夹 ' + entry.name : canSelect ? '引用素材 ' + assetDisplayName(entry) : mediaKind(entry) ? '预览素材 ' + assetDisplayName(entry) : undefined" @click="openEntry(entry, $event)">
              <span class="assetVisual" :class="entry.type === 'directory' ? 'folderVisual' : mediaKind(entry) + 'Visual'">
                <mentionThumbnail v-if="mediaKind(entry) === 'image'" class="assetImage" :thumbnail="{ url: entry.path, mimeType: getMediaMimeType({ name: entry.path, type: '' }) }" globalAsset><span class="imageError"><icon-photo :size="38" aria-hidden="true" /></span></mentionThumbnail>
                <icon-folder v-else-if="entry.type === 'directory'" :size="58" stroke="1.25" aria-hidden="true" />
                <template v-else-if="mediaKind(entry) === 'video'"><mentionThumbnail class="assetVideo" @loadedmetadata.capture="readDuration(entry, $event)" @durationchange.capture="readDuration(entry, $event)" :thumbnail="{ url: entry.path, mimeType: mentionAssetType(entry.path).mimeType }" globalAsset><icon-video class="mediaBackdrop" :size="76" stroke="1" aria-hidden="true" /></mentionThumbnail><span class="playButton"><icon-player-play :size="22" fill="currentColor" aria-hidden="true" /></span></template>
                <icon-music v-else-if="mediaKind(entry) === 'audio'" :size="52" stroke="1.25" aria-hidden="true" />
                <icon-file v-else :size="52" stroke="1.25" aria-hidden="true" />
                <transition v-if="selectionOrder" name="selection">
                  <span v-if="selectionOrder.has(entry.path)" class="selectionBadge" aria-hidden="true">{{ selectionOrder.get(entry.path) }}</span>
                </transition>
                <span v-if="mediaKind(entry)" class="mediaBadge">{{ typeLabel(entry) }}</span>
                <span v-if="entry.rating" class="ratingBadge" role="img" :aria-label="t`${entry.rating} 星`"><icon-star v-for="star in entry.rating" :key="star" :size="12" fill="currentColor" aria-hidden="true" /></span>
              </span>
              <span class="assetName" :title="entry.tags?.length ? `${entry.name}\n${entry.tags.join('、')}` : entry.name"><span v-if="entry.color" class="nameColor" :style="{ background: assetColors[entry.color].value }" role="img" :aria-label="translate(assetColors[entry.color].label)" />{{ assetDisplayName(entry) }}</span>
            </component>
            <div class="cardFooter">
              <span class="assetDetails" :title="assetPathLabel(entries, entry.path)">{{ entry.type === 'directory' ? `${entry.children?.length ?? 0} 个项目` : folder === '.' && entry.path.includes('/') ? assetPathLabel(entries, entry.path.slice(0, entry.path.lastIndexOf('/'))) : typeLabel(entry) }}</span>
              <el-button v-if="canSelect && mediaKind(entry)" class="moreButton" text :icon="IconEye" :disabled="selecting" :aria-label="'预览 ' + assetDisplayName(entry)" title="预览" @click="emit('preview', entry, displayEntries, $event)" />
              <el-button v-if="!canSelect && !entry.member" class="moreButton" text :icon="IconDots" :aria-label="'更多 ' + assetDisplayName(entry)" title="更多操作" @click="emit('menu', $event, entry)" />
            </div>
          </article>
        </div>
        <div v-else-if="!loading" class="emptyState">
          <icon-search v-if="searchQuery.trim()" :size="40" stroke="1.25" aria-hidden="true" />
          <icon-folder v-else :size="44" stroke="1.25" aria-hidden="true" />
          <span>{{ searchQuery.trim() ? '没有找到匹配的素材' : currentDirectory?.error ?? '暂无素材' }}</span>
        </div>
      </el-scrollbar>
    </section>
  </div>
</template>

<script setup lang="ts">
import { acceptsMediaFile, getMediaMimeType } from "@toonflow/node-shared/mediaTypes";
import { computed, nextTick, ref, watch } from "vue";
import { t, translate } from "@toonflow/i18n/vue";
import type { InputInstance } from "element-plus";
import { IconChevronRight, IconCloud, IconCloudOff, IconCloudPlus, IconDots, IconEye, IconFile, IconFolder, IconFolderOpen, IconFolderPlus, IconLayoutGrid, IconMusic, IconPhoto, IconPlayerPlay, IconSearch, IconStar, IconTag, IconUpload, IconVideo } from "@tabler/icons-vue";
import { mentionAssetType } from "@toonflow/contracts/agent/mentionSources";
import { assetColors, type AssetColor } from "@toonflow/contracts/assetMarks";
import { assetPathLabel, matchesAssetName, useAssetLabels, type AssetEntry } from "@/lib/assetUrl";
import mentionThumbnail from "@/components/agent/mentionThumbnail.vue";
import { publicWeb } from "@/stores/multiTenant";
import { generalSettings } from "@/stores/settings";

type MediaKind = "image" | "audio" | "video";
type DirectoryEntry = { name: string; path: string; children: DirectoryEntry[]; source: AssetEntry };

const props = defineProps<{
  entries: AssetEntry[];
  loading?: boolean;
  uploading?: boolean;
  newFolderParent?: string;
  folderSaving?: boolean;
  mediaKind: (entry: AssetEntry) => MediaKind | undefined;
  canSelect?: (entry: AssetEntry) => boolean;
  selecting?: boolean;
  accept?: string;
  selectionOrder?: Map<string, number>;
  expandedFolders: string[];
}>();
const folder = defineModel<string>("folder", { default: "." });
const { assetDisplayName, readDuration } = useAssetLabels();
const searchQuery = defineModel<string>("searchQuery", { default: "" });
const newFolderName = defineModel<string>("newFolderName", { default: "" });
const emit = defineEmits<{
  upload: [];
  startFolder: [];
  addRemote: [];
  saveFolder: [];
  cancelFolder: [];
  preview: [entry: AssetEntry, visible: AssetEntry[], event: MouseEvent];
  menu: [event: MouseEvent, entry: AssetEntry];
  drag: [event: DragEvent, entry: AssetEntry];
  select: [entry: AssetEntry];
  expandFolder: [path: string];
  collapseFolder: [path: string];
}>();

const folderInput = ref<InputInstance>();
const selectedKind = ref<"all" | MediaKind | "other">("all");
const navigationLocked = computed(() => props.folderSaving || props.newFolderParent !== undefined);
const team = computed(() => props.entries.some(entry => entry.member));
const teamRoot = computed(() => team.value && folder.value === ".");
const allEntries = computed(() => {
  const items: AssetEntry[] = [];
  function collectEntries(entries: AssetEntry[]) {
    for (const entry of entries) {
      if (entry.draft || !matchesAccept(entry)) continue;
      items.push(entry);
      if (entry.children) collectEntries(entry.children);
    }
  }
  collectEntries(props.entries);
  return items;
});
function matchesAccept(entry: AssetEntry) {
  return !props.accept || entry.type === "directory" || acceptsMediaFile(props.accept, { name: entry.name, type: "" });
}
const allFiles = computed(() => allEntries.value.filter(entry => entry.type === "file"));
const currentDirectory = computed(() => allEntries.value.find(entry => entry.path === folder.value && entry.type === "directory"));
const scopeEntries = computed(() => folder.value === "." ? allFiles.value
  : searchQuery.value.trim() ? allFiles.value.filter(entry => entry.path.startsWith(folder.value + "/"))
  : (currentDirectory.value?.children ?? []).filter(entry => !entry.draft && matchesAccept(entry)));
const scopeFiles = computed(() => scopeEntries.value.filter(entry => entry.type === "file"));
const scopeDirectories = computed(() => teamRoot.value ? props.entries : scopeEntries.value.filter(entry => entry.type === "directory"));
const directoryTree = computed(() => {
  function foldersOnly(entries: AssetEntry[]): DirectoryEntry[] {
    return entries.filter(entry => entry.type === "directory" && !entry.draft).map(entry => ({ name: entry.name, path: entry.path, children: foldersOnly(entry.children ?? []), source: entry }));
  }
  return foldersOnly(props.entries);
});
const breadcrumb = computed(() => folder.value === "." ? [] : folder.value.split("/").map((name, index, parts) => ({
  name: index === 0 ? assetPathLabel(props.entries, name) : name, path: parts.slice(0, index + 1).join("/"),
})));
const filters = computed(() => [
  { value: "all" as const, label: translate("全部"), count: scopeFiles.value.length },
  { value: "image" as const, label: translate("图片"), count: scopeFiles.value.filter(entry => props.mediaKind(entry) === "image").length },
  { value: "video" as const, label: translate("视频"), count: scopeFiles.value.filter(entry => props.mediaKind(entry) === "video").length },
  { value: "audio" as const, label: translate("音频"), count: scopeFiles.value.filter(entry => props.mediaKind(entry) === "audio").length },
  { value: "other" as const, label: translate("其他"), count: scopeFiles.value.filter(entry => !props.mediaKind(entry)).length },
].filter(item => !props.accept || item.value === "all" || item.count > 0));
// 标签像智能文件夹一样作用于全部素材；颜色与评级在当前范围内叠加筛选，评级为“至少 N 星”。
const selectedTag = ref<string>();
const selectedColor = ref<AssetColor>();
const minRating = ref(0);
const tagCounts = computed(() => {
  const counts = new Map<string, number>();
  for (const entry of allFiles.value) entry.tags?.forEach(tag => counts.set(tag, (counts.get(tag) ?? 0) + 1));
  return [...counts].toSorted(([left], [right]) => left.localeCompare(right, "zh-CN", { numeric: true }));
});
const displayEntries = computed(() => {
  const query = searchQuery.value.trim().toLocaleLowerCase();
  const marked = selectedTag.value || selectedColor.value || minRating.value;
  // 团队首页直接显示成员目录，搜索或筛选时仍能跨目录查找所有素材。
  const items = teamRoot.value && !marked && selectedKind.value === "all"
    ? query ? [...props.entries, ...scopeEntries.value] : props.entries : scopeEntries.value;
  return items.filter(entry => {
    if (query && !matchesAssetName(entry, query) && !entry.tags?.some(tag => tag.toLocaleLowerCase().includes(query))) return false;
    if (marked && (entry.type !== "file" || (selectedTag.value && !entry.tags?.includes(selectedTag.value))
      || (selectedColor.value && entry.color !== selectedColor.value) || (entry.rating ?? 0) < minRating.value)) return false;
    if (selectedKind.value === "all") return true;
    return entry.type === "file" && (props.mediaKind(entry) ?? "other") === selectedKind.value;
  }).toSorted((left, right) => Number(right.type === "directory") - Number(left.type === "directory") || left.name.localeCompare(right.name, "zh-CN", { numeric: true }));
});

function selectDirectory(entry: DirectoryEntry) {
  navigateTo(entry.path);
}

function navigateTo(path: string) {
  if (navigationLocked.value) return;
  if (team.value && (path === "." || props.entries.some(entry => entry.member && entry.path === path))) {
    searchQuery.value = "";
    clearMarkFilters();
  }
  folder.value = path;
  selectedKind.value = "all";
  selectedTag.value = undefined;
}

function selectTag(tag: string) {
  if (selectedTag.value === tag) return navigateTo(".");
  navigateTo(".");
  selectedTag.value = tag;
}

function clearMarkFilters() {
  selectedTag.value = undefined;
  selectedColor.value = undefined;
  minRating.value = 0;
}

function openEntry(entry: AssetEntry, event: MouseEvent) {
  if (entry.type === "directory") navigateTo(entry.path);
  else if (props.canSelect) {
    if (!props.selecting && props.canSelect(entry)) emit("select", entry);
  }
  else if (props.mediaKind(entry)) emit("preview", entry, displayEntries.value, event);
}

function clearSearch(event: Event) {
  if (searchQuery.value) {
    event.stopPropagation();
    searchQuery.value = "";
  }
}

function typeLabel(entry: AssetEntry) {
  if (entry.type === "directory") return translate("文件夹");
  const kind = props.mediaKind(entry);
  return kind === "image" ? translate("图片") : kind === "video" ? translate("视频") : kind === "audio" ? translate("音频") : entry.name.split(".").length > 1 ? t`${entry.name.split(".").at(-1)?.toLocaleUpperCase()} 文件` : translate("文件");
}

watch(() => props.newFolderParent, async parent => {
  if (parent === undefined) return;
  await nextTick();
  folderInput.value?.select();
}, { immediate: true });

watch(allEntries, () => {
  if (folder.value !== "." && !currentDirectory.value) folder.value = ".";
  if (selectedTag.value && !tagCounts.value.some(([tag]) => tag === selectedTag.value)) selectedTag.value = undefined;
});

// 进入子文件夹时展开其上级目录，保证目录树中的当前位置可见。
watch(folder, path => {
  const parent = path.split("/").slice(0, -1).join("/");
  if (parent) emit("expandFolder", parent);
});
</script>

<style scoped lang="scss">
.assetBrowser {
  container: assetBrowser / inline-size;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
  flex: 1;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  color: var(--el-text-color-primary);

  button:focus-visible {
    outline: 2px solid var(--el-color-primary);
    outline-offset: -2px;
  }
  .browserSidebar {
    grid-row: 1 / -1;
    display: flex;
    flex-direction: column;
    width: clamp(180px, 21cqw, 210px);
    min-width: 0;
    padding: 2px 12px 2px 2px;

    .allAssets {
      display: flex;
      align-items: center;
      gap: 10px;
      width: 100%;
      padding: 10px 12px;
      border: 0;
      border-radius: var(--el-border-radius-base);
      color: var(--el-text-color-regular);
      background: transparent;
      font: inherit;
      font-size: 14px;
      cursor: pointer;

      &.active {
        color: var(--el-color-primary);
        background: var(--el-color-primary-light-9);
      }

      &:hover { background: var(--el-fill-color-light); }
      &.active:hover { background: var(--el-color-primary-light-9); }

      .assetCount {
        margin-left: auto;
        font-size: 12px;
        font-variant-numeric: tabular-nums;
        opacity: 0.75;
      }
    }

    .directoryHeading {
      display: flex;
      justify-content: space-between;
      margin: 14px 12px 6px;
      color: var(--el-text-color-secondary);
      font-size: 12px;
    }

    .directoryScroll {
      flex: 1;
      min-height: 0;

      // 左内边距与目录树的展开箭头占位等宽，标签图标和文件夹图标对齐。
      .tagButton {
        display: flex;
        align-items: center;
        gap: 8px;
        width: 100%;
        height: 38px;
        padding: 0 12px 0 24px;
        border: 0;
        border-radius: var(--el-border-radius-base);
        color: var(--el-text-color-regular);
        background: transparent;
        font: inherit;
        font-size: 13px;
        cursor: pointer;

        &:hover { background: var(--el-fill-color); }
        &.active { color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
        > svg { flex-shrink: 0; }
        .tagName { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .assetCount { margin-left: auto; font-size: 12px; font-variant-numeric: tabular-nums; opacity: 0.75; }
      }

      .directoryTree {
        background: transparent;
        --el-tree-node-hover-bg-color: var(--el-fill-color);

        :deep(.el-tree-node__content) {
          height: 38px;
          border-radius: var(--el-border-radius-base);
        }

        :deep(.el-tree-node.is-current > .el-tree-node__content) {
          color: var(--el-color-primary);
          background: var(--el-color-primary-light-9);
        }

        .directoryEntry {
          display: flex;
          flex: 1;
          align-items: center;
          gap: 8px;
          min-width: 0;
          padding-right: 10px;
          font-size: 13px;

          .folderIcon {
            position: relative;
            display: flex;
            flex-shrink: 0;

            .remoteBadge {
              position: absolute;
              right: -4px;
              bottom: -3px;
              padding: 1px;
              border-radius: 50%;
              color: var(--el-color-primary);
              background: var(--el-bg-color-overlay);

              &.unavailable { color: var(--el-color-danger); }
            }
          }
          .directoryName { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        }
      }
    }
  }

  .browserMain {
    grid-row: 1 / -1;
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    overflow-y: auto;

    .browserHeader {
      flex-shrink: 0;
      padding: 0 16px;

      .breadcrumb {
        display: flex;
        align-items: center;
        gap: 7px;
        min-height: 20px;
        overflow-x: auto;
        color: var(--el-text-color-placeholder);
        font-size: 12px;

        svg { flex-shrink: 0; }

        button {
          flex-shrink: 0;
          max-width: 180px;
          overflow: hidden;
          padding: 2px 0;
          border: 0;
          color: var(--el-text-color-secondary);
          background: transparent;
          font: inherit;
          text-overflow: ellipsis;
          white-space: nowrap;
          cursor: pointer;

          &:hover { color: var(--el-color-primary); }
          &[aria-current="page"] { color: var(--el-text-color-primary); }
        }
      }

      .headingRow {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 10px;
        margin-top: 8px;

        .directoryTitle {
          display: flex;
          flex-wrap: wrap;
          align-items: baseline;
          gap: 2px 10px;
          min-width: 0;
          max-width: 100%;
          margin-inline-end: auto;

          .titleLine {
            display: flex;
            align-items: center;
            min-width: 0;
            gap: 6px;

            h2 {
              overflow: hidden;
              margin: 0;
              font-size: 18px;
              font-weight: 600;
              line-height: 1.5;
              text-overflow: ellipsis;
              white-space: nowrap;
            }

            .directoryMore { flex-shrink: 0; padding: 6px; }
          }

          p { margin: 0; color: var(--el-text-color-secondary); font-size: 12px; }
        }

        .searchInput { flex: 1 1 170px; min-width: 0; max-width: 230px; }

        .headerActions {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 8px;
          max-width: 100%;

          .el-button {
            margin: 0;
            max-width: 100%;
            height: auto;
            min-height: 32px;
            white-space: normal;
            overflow-wrap: anywhere;
          }
        }
      }

      .teamNotice {
        margin: 10px 0 0;
        font-size: var(--el-font-size-small);
        color: var(--el-text-color-regular);
        line-height: 1.5;
      }

      .filterRow {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 10px 12px;
        margin-top: 12px;

        .typeFilters { display: flex; flex-wrap: wrap; gap: 4px; }

        .filterButton {
          display: inline-flex;
          flex-shrink: 0;
          align-items: center;
          gap: 6px;
          padding: 8px 9px;
          border: 0;
          border-radius: var(--ui-radius-large);
          color: var(--el-text-color-secondary);
          background: transparent;
          font: inherit;
          font-size: 13px;
          cursor: pointer;

          span { opacity: 0.6; font-size: 12px; font-variant-numeric: tabular-nums; }
          &:hover { color: var(--el-text-color-primary); }
          &.active { color: var(--el-text-color-primary); background: var(--el-fill-color); font-weight: 600; }
        }

        .markFilter {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 10px 12px;

          .colorFilter {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            gap: 6px;

            .colorDot {
              width: 18px;
              height: 18px;
              padding: 0;
              border: 1px solid var(--el-border-color);
              border-radius: 50%;
              cursor: pointer;

              &.active { border: 2px solid var(--el-color-primary); box-shadow: inset 0 0 0 2px var(--el-bg-color); }
            }
          }

          .ratingFilter {
            display: flex;
            align-items: center;
            gap: 2px;
            padding-inline-start: 12px;
            border-inline-start: 1px solid var(--el-border-color-lighter);

            .ratingStar {
              display: flex;
              padding: 2px;
              border: 0;
              color: var(--el-text-color-placeholder);
              background: transparent;
              cursor: pointer;

              &.active { color: var(--el-color-warning); }
              &:hover { color: var(--el-color-warning-light-3); }
            }
          }
        }
      }
    }

    .newFolderRow {
      display: flex;
      flex-wrap: wrap;
      flex-shrink: 0;
      align-items: center;
      gap: 10px;
      margin: 12px 16px 0;
      padding: 12px;
      border: 1px solid var(--el-border-color-light);
      border-radius: var(--el-border-radius-base);
      background: var(--el-fill-color-light);

      > svg { flex-shrink: 0; color: var(--el-text-color-secondary); }
      .folderNameInput { flex: 1 1 160px; min-width: 0; max-width: 320px; }
      :deep(.el-button + .el-button) { margin-left: 0; }
    }

    .assetScroll {
      flex: 1 0 160px;
      min-height: 0;

      .assetGrid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(clamp(152px, 17.5cqw, 184px), 1fr));
        gap: 12px;
        padding: 14px 16px;

        .assetCard {
          min-width: 0;
          overflow: hidden;
          border: 1px solid var(--el-border-color-lighter);
          border-radius: var(--ui-radius-large);
          background: var(--el-bg-color-overlay);
          transition: border-color 0.15s;

          &:hover { border-color: var(--el-border-color); }
          &.picked { border-color: var(--el-color-primary); box-shadow: inset 0 0 0 1px var(--el-color-primary); }

          .assetOpen {
            display: block;
            width: 100%;
            padding: 0;
            border: 0;
            color: inherit;
            background: transparent;
            font: inherit;
            text-align: left;
            cursor: default;

            &[type="button"] { cursor: pointer; }
            &:disabled { cursor: not-allowed; opacity: 0.4; }
            &:focus-visible {
              outline: none;

              .assetName { text-decoration: underline 2px; text-underline-offset: 2px; }
            }

            .assetVisual {
              position: relative;
              display: flex;
              align-items: center;
              justify-content: center;
              aspect-ratio: 4 / 3;
              overflow: hidden;
              color: var(--el-text-color-placeholder);
              background: var(--el-fill-color-light);

              &.folderVisual, &.videoVisual, &.audioVisual { color: var(--el-text-color-secondary); }

              .assetImage {
                width: 100%;
                height: 100%;

                .imageError { display: flex; align-items: center; justify-content: center; width: 100%; height: 100%; color: var(--el-text-color-placeholder); }
              }

              .assetVideo {
                position: absolute;
                inset: 0;
                width: 100%;
                height: 100%;
                border-radius: 0;

                .mediaBackdrop { opacity: 0.14; }
              }

              .playButton {
                position: absolute;
                display: flex;
                align-items: center;
                justify-content: center;
                width: 43px;
                height: 43px;
                border: 1px solid var(--el-border-color-lighter);
                border-radius: 50%;
                background: var(--el-bg-color-overlay);

                svg { margin-left: 2px; }
              }

              .selectionBadge {
                position: absolute;
                inset-block-start: 8px;
                inset-inline-end: 8px;
                display: grid;
                place-items: center;
                min-width: 24px;
                height: 24px;
                padding-inline: 5px;
                border-radius: 12px;
                background: var(--el-color-primary);
                color: var(--el-color-white);
                font-size: 12px;
                font-weight: 600;
              }

              .ratingBadge {
                position: absolute;
                inset-block-start: 9px;
                inset-inline-start: 10px;
                display: flex;
                align-items: center;
                gap: 1px;
                height: 21px;
                padding: 0 7px;
                border-radius: var(--ui-radius-small);
                color: var(--el-color-warning);
                background: color-mix(in srgb, var(--el-bg-color-overlay) 90%, transparent);
              }

              .mediaBadge {
                position: absolute;
                bottom: 9px;
                left: 10px;
                padding: 3px 7px;
                border-radius: var(--ui-radius-small);
                color: var(--el-text-color-regular);
                background: color-mix(in srgb, var(--el-bg-color-overlay) 90%, transparent);
                font-size: 12px;
                line-height: 15px;
              }
            }

            .assetName {
              display: block;
              overflow: hidden;
              padding: 9px 11px 0;
              font-size: 14px;
              font-weight: 500;
              line-height: 20px;
              text-overflow: ellipsis;
              white-space: nowrap;

              .nameColor {
                display: inline-block;
                width: 9px;
                height: 9px;
                margin-inline-end: 6px;
                border: 1px solid var(--el-border-color);
                border-radius: 50%;
                vertical-align: 1px;
              }
            }
          }

          .cardFooter {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 6px;
            padding: 1px 6px 5px 11px;

            .assetDetails { min-width: 0; overflow: hidden; color: var(--el-text-color-secondary); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
            .moreButton { flex-shrink: 0; width: 27px; height: 27px; padding: 4px; color: var(--el-text-color-secondary); }
          }
        }
      }

      .emptyState {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 14px;
        min-height: 250px;
        padding: 40px 20px;
        color: var(--el-text-color-placeholder);
        font-size: 13px;
      }
    }
  }
}

@container assetBrowser (max-width: 640px) {
  .assetBrowser {
    .browserSidebar {
      grid-column: 1 / -1;
      grid-row: 1;
      width: auto;
      padding: 10px 12px;
      .allAssets { padding: 9px 10px; }
      .directoryHeading { margin: 12px 10px 6px; }
      .directoryScroll { flex: 0 1 auto; max-height: 120px; }
    }
    .browserMain {
      grid-column: 1 / -1;
      grid-row: 2;
      min-height: min(320px, 72dvh);
      .browserHeader { padding: 12px 10px 0; }
      .newFolderRow { gap: 6px; margin-inline: 10px; padding: 8px; > svg { display: none; } }
      // 窄屏筛选区会换行，随素材一起滚动，避免列表只剩一小截。
      .assetScroll {
        flex: none;
        height: auto;
        .assetGrid { grid-template-columns: repeat(auto-fill, minmax(min(100%, 124px), 1fr)); padding: 12px 10px; gap: 10px; }
      }
    }
  }
}

@container assetBrowser (max-width: 440px) {
  .assetBrowser .browserMain .browserHeader {
    .headingRow {
      .searchInput { max-width: none; }
      .headerActions {
        width: 100%;
        .el-button { flex: 1 1 auto; padding-inline: 8px; }
      }
    }
    .filterRow {
      .filterButton { gap: 5px; padding-inline: 4px; }
      .markFilter {
        .ratingFilter { padding-inline-start: 0; border: 0; }
      }
    }
  }
}
</style>
