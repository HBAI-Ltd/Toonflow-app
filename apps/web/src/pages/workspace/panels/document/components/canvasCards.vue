<template>
  <div ref="scrollElement" v-loading="loading" class="canvasCards" :class="{ allCanvases: !canvasPath }" role="region" :aria-label="canvasPath ? canvasName(canvasPath) : '全部画布节点'">
    <el-alert v-if="loadError" class="loadError" :title="loadError" type="error" :closable="false" showIcon />
    <section v-for="group in groups" :key="group.path" class="canvasGroup">
      <h3 v-if="!canvasPath" class="canvasName" :title="group.path"><icon-vector :size="16" aria-hidden="true" /><span>{{ canvasName(group.path) }}</span></h3>
      <div class="cardGrid">
        <button v-for="node in group.nodes" :key="node.nodeId" class="nodeCard" type="button" :title="node.label" :data-text-path="node.text === undefined ? node.textPath : undefined"
          @click="open({ canvasPath: node.canvasPath, nodeId: node.nodeId, label: node.label })">
          <span class="cardVisual">
            <img v-if="thumbnailSource(node)" class="cardImage" :src="thumbnailSource(node)" alt="" loading="lazy" draggable="false" @error="failedThumbnails.add(node.thumbnail!.url)" />
            <mentionThumbnail v-else-if="node.thumbnail?.mimeType.startsWith('image/')" class="cardImage" :thumbnail="node.thumbnail" :directory="directory">
              <component :is="getNodeIcon(node.nodeType) ?? IconBox" :size="44" stroke="1.25" />
            </mentionThumbnail>
            <span v-else-if="cardText(node)" class="cardText">{{ cardText(node) }}</span>
            <component v-else :is="getNodeIcon(node.nodeType) ?? IconBox" :size="44" stroke="1.25" aria-hidden="true" />
            <span v-if="node.thumbnail?.mimeType.startsWith('video/')" class="playButton"><icon-player-play :size="18" fill="currentColor" aria-hidden="true" /></span>
          </span>
          <span class="cardName"><component :is="getNodeIcon(node.nodeType) ?? IconBox" :size="15" aria-hidden="true" /><span>{{ node.label }}</span></span>
        </button>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowReactive, shallowRef, watch } from "vue";
import { IconBox, IconPlayerPlay, IconVector } from "@tabler/icons-vue";
import { thumbnailKind } from "@toonflow/node-shared/mediaTypes";
import mentionThumbnail from "@/components/agent/mentionThumbnail.vue";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { documentError } from "../documentSession";
import { getNodeIcon } from "../../canvas/loadNodeComponent";
import type { DocumentNode, DocumentNodeOptions } from "../../canvas/canvasFiles";
import type { TreeSelection } from "./fileTree.vue";

const props = defineProps<{
  directory: string;
  // 不传时显示全部画布，按画布分组。
  canvasPath?: string;
  revision?: number;
  savedExcerpt: (canvasPath: string, nodeId: string) => string | undefined;
  readNodes: (directory: string, options?: DocumentNodeOptions) => Promise<DocumentNode[]>;
  open: (selection: TreeSelection) => void;
}>();
const files = useWorkspaceFiles(() => props.directory);
const scrollElement = ref<HTMLElement>();
const nodes = shallowRef<DocumentNode[]>([]);
const loading = ref(false);
const loadError = ref("");
const texts = shallowReactive(new Map<string, string>());
const failedThumbnails = shallowReactive(new Set<string>());
const collator = new Intl.Collator("zh-CN", { numeric: true });
const groups = computed(() => {
  const byCanvas = new Map<string, DocumentNode[]>();
  for (const node of nodes.value) {
    const list = byCanvas.get(node.canvasPath);
    if (list) list.push(node);
    else byCanvas.set(node.canvasPath, [node]);
  }
  return [...byCanvas].map(([path, items]) => ({ path, nodes: items.sort((left, right) => collator.compare(left.label, right.label)) }))
    .sort((left, right) => collator.compare(left.path, right.path));
});
let controller: AbortController | undefined;
let observer: IntersectionObserver | undefined;

function canvasName(path: string) {
  return path.split("/").at(-1)!.replace(/\.json$/i, "");
}

// 图片和已有封面的视频读服务端缩略图；图片没有缩略图时改读原图，视频没有封面时不显示画面。
function thumbnailSource(node: DocumentNode) {
  const url = node.thumbnail?.url;
  if (url && thumbnailKind(url) && !failedThumbnails.has(url)) return files.thumbnailUrl(url, 512);
}

function cardText(node: DocumentNode) {
  return (props.savedExcerpt(node.canvasPath, node.nodeId) ?? node.text ?? (node.textPath ? texts.get(node.textPath) : undefined))?.trimStart();
}

// ACT: 正文在文件里的节点，卡片进入可见区域时才读开头 800 字节，每次加载每张卡片只读一次；读不到时显示节点图标。
async function readExcerpt(path: string) {
  const signal = controller?.signal;
  try {
    const text = await files.readText(path, 800, signal);
    if (!signal?.aborted) texts.set(path, text.replace(/�+$/, ""));
  } catch { /* 读不到正文不影响浏览卡片。 */ }
}

watch(() => [props.directory, props.canvasPath, props.revision] as const, async ([directory, canvasPath]) => {
  controller?.abort();
  const current = controller = new AbortController();
  texts.clear();
  loading.value = true;
  loadError.value = "";
  try {
    const result = await props.readNodes(directory, { canvasPath, signal: current.signal, onError: (path, error) => {
      if (!current.signal.aborted) loadError.value = `无法读取“${path}”的节点，其余画布仍可浏览：${documentError(error)}`;
    } });
    if (!current.signal.aborted) nodes.value = result;
  } catch (error) {
    if (!current.signal.aborted) loadError.value = documentError(error);
  } finally {
    if (controller === current) loading.value = false;
  }
}, { immediate: true });

watch(groups, () => {
  observer?.disconnect();
  scrollElement.value?.querySelectorAll<HTMLElement>("[data-text-path]").forEach(element => observer?.observe(element));
}, { flush: "post" });

onMounted(() => {
  observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting || !(entry.target instanceof HTMLElement)) continue;
      observer?.unobserve(entry.target);
      if (entry.target.dataset.textPath) void readExcerpt(entry.target.dataset.textPath);
    }
  }, { root: scrollElement.value, rootMargin: "200px 0px" });
});

onBeforeUnmount(() => {
  controller?.abort();
  observer?.disconnect();
});
</script>

<style scoped lang="scss">
.canvasCards {
  container: canvasCards / inline-size;
  position: relative;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  overflow: auto;
  background: var(--el-bg-color);
  color: var(--el-text-color-primary);

  .loadError { margin: 12px 20px 0; width: auto; }

  .canvasGroup { padding: 20px; }

  // 全部画布：左侧一列画布名称，滚动时停在分组顶部；右侧是这个画布的节点卡片。
  &.allCanvases .canvasGroup {
    display: grid;
    grid-template-columns: 160px minmax(0, 1fr);
    gap: 20px;

    & + .canvasGroup { border-top: 1px solid var(--el-border-color-lighter); }

    .canvasName {
      position: sticky;
      top: 20px;
      align-self: start;
      display: flex;
      align-items: center;
      gap: 8px;
      margin: 0;
      font-size: 14px;
      font-weight: 600;
      line-height: 20px;

      svg { flex-shrink: 0; color: var(--el-text-color-secondary); }
      span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    }
  }

  .cardGrid {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 16px;

    .nodeCard {
      display: block;
      min-width: 0;
      padding: 0;
      overflow: hidden;
      border: 1px solid var(--el-border-color-lighter);
      border-radius: var(--ui-radius-large);
      color: inherit;
      background: var(--el-bg-color-overlay);
      font: inherit;
      text-align: left;
      cursor: pointer;
      transition: border-color 0.15s;

      &:hover { border-color: var(--el-border-color); }
      &:focus-visible {
        outline: none;

        .cardName > span { text-decoration: underline 2px; text-underline-offset: 2px; }
      }

      .cardVisual {
        position: relative;
        display: flex;
        align-items: center;
        justify-content: center;
        aspect-ratio: 4 / 3;
        overflow: hidden;
        color: var(--el-text-color-placeholder);
        background: var(--el-fill-color-light);

        .cardImage {
          width: 100%;
          height: 100%;
          border-radius: 0;
          object-fit: cover;
          background: transparent;
          color: var(--el-text-color-placeholder);
        }

        .cardText {
          align-self: stretch;
          width: 100%;
          box-sizing: border-box;
          padding: 12px 14px;
          overflow: hidden;
          color: var(--el-text-color-regular);
          font-size: 12px;
          line-height: 1.7;
          white-space: pre-wrap;
          overflow-wrap: anywhere;
          mask-image: linear-gradient(to bottom, #000 70%, transparent);
        }

        .playButton {
          position: absolute;
          display: flex;
          align-items: center;
          justify-content: center;
          width: 40px;
          height: 40px;
          border: 1px solid var(--el-border-color-lighter);
          border-radius: 50%;
          color: var(--el-text-color-regular);
          background: var(--el-bg-color-overlay);

          svg { margin-left: 2px; }
        }
      }

      .cardName {
        display: flex;
        align-items: center;
        gap: 7px;
        padding: 11px 13px;
        font-size: 14px;
        font-weight: 500;
        line-height: 20px;

        svg { flex-shrink: 0; color: var(--el-text-color-secondary); }
        span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      }
    }
  }

  @container canvasCards (max-width: 760px) {
    .canvasGroup { padding: 12px; }
    &.allCanvases .canvasGroup {
      grid-template-columns: minmax(0, 1fr);
      gap: 10px;
      .canvasName { position: static; min-width: 0; }
    }
    .cardGrid {
      grid-template-columns: repeat(auto-fill, minmax(min(100%, 128px), 1fr));
      gap: 10px;
    }
  }
}
</style>
