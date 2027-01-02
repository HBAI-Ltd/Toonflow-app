<template>
  <div class="exampleRoleGallery">
    <div class="exampleViewTabs" role="tablist" :aria-label="`${role.name}示例视图`">
      <button v-for="view in characterViews" :key="view.value" type="button" role="tab" :aria-selected="activeView === view.value" :class="{ active: activeView === view.value }" @click="activeView = view.value">{{ view.label }}</button>
    </div>
    <div class="galleryActions">
      <el-button size="small" text type="primary" :loading="exporting" @click="handleExport">导出长图</el-button>
      <el-button size="small" text type="primary" :loading="sharing" @click="handleShare">分享</el-button>
    </div>

    <button v-if="activeView !== 'expressions'" type="button" class="exampleMainImage" :aria-label="`放大查看${role.name}的${viewLabel}`" @click="previewImage(activeImage, `${role.name} · ${viewLabel}`)">
      <img :src="activeImage" :alt="`${role.name}的 AI 示例${viewLabel}`" loading="lazy" decoding="async" />
      <span class="exampleViewBadge">{{ viewLabel }} · 点击放大</span>
    </button>

    <div v-else class="expressionGrid">
      <button v-for="(expression, index) in role.expressions" :key="expression.label" type="button" class="expressionItem" :aria-label="`放大查看${role.name}的${expression.label}表情`" @click="previewImage(expression.image, `${role.name} · 表情 ${index + 1} · ${expression.label}`)">
        <img :src="expression.image" :alt="`${role.name}的${expression.label}表情示例`" loading="lazy" decoding="async" />
        <span>{{ index + 1 }}. {{ expression.label }}</span>
      </button>
    </div>

    <el-dialog v-model="previewVisible" :title="previewTitle" width="min(1100px, calc(100vw - 32px))" append-to-body>
      <img class="examplePreviewImage" :src="previewSrc" :alt="previewTitle" />
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { ElMessage } from "element-plus";
import type { ExampleRole } from "@/lib/exampleRoles";
import { downloadRoleGalleryLongImage, shareRoleGalleryLongImage } from "@/lib/roleGalleryExport";

const props = defineProps<{ role: ExampleRole }>();

type CharacterView = "image" | "threeView" | "expressions";

const characterViews: { label: string; value: CharacterView }[] = [
  { label: "立绘", value: "image" },
  { label: "三视图", value: "threeView" },
  { label: "6 张表情", value: "expressions" },
];
const activeView = ref<CharacterView>("image");
const previewVisible = ref(false);
const previewSrc = ref("");
const previewTitle = ref("");
const exporting = ref(false);
const sharing = ref(false);

async function handleExport() {
  exporting.value = true;
  try {
    const result = await downloadRoleGalleryLongImage(props.role);
    ElMessage.success(result.fromCache ? "已导出长图（来自 7 天缓存）" : "角色设定长图已导出");
  } catch (error) {
    ElMessage.error(`导出长图失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    exporting.value = false;
  }
}

async function handleShare() {
  sharing.value = true;
  try {
    const result = await shareRoleGalleryLongImage(props.role);
    if (result === "shared") ElMessage.success("已调起系统分享");
    else if (result === "copied") ElMessage.success("已复制角色设定，可粘贴分享");
    else if (result === "downloaded") ElMessage.success("当前环境不支持系统分享，已下载长图");
  } catch (error) {
    ElMessage.error(`分享失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    sharing.value = false;
  }
}

const viewLabel = computed(() => characterViews.find(view => view.value === activeView.value)?.label ?? "立绘");
const activeImage = computed(() => activeView.value === "threeView" ? props.role.threeView : props.role.image);

function previewImage(src: string, title: string) {
  previewSrc.value = src;
  previewTitle.value = `${title}（AI 示例）`;
  previewVisible.value = true;
}
</script>

<style scoped lang="scss">
.exampleViewTabs {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 1px;
  padding: 8px 8px 0;

  button {
    padding: 6px 4px;
    border: 0;
    border-radius: 5px;
    color: var(--el-text-color-secondary);
    background: transparent;
    font-size: 12px;
    cursor: pointer;

    &:hover { color: var(--el-color-primary); background: var(--el-fill-color-light); }
    &.active { color: var(--el-color-primary); background: var(--el-color-primary-light-9); font-weight: 600; }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 1px; }
  }
}

.galleryActions {
  display: flex;
  justify-content: flex-end;
  gap: 4px;
  padding: 4px 8px 0;
}

.exampleMainImage {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 16 / 10;
  padding: 0;
  border: 0;
  overflow: hidden;
  background: #eef1f4;
  cursor: zoom-in;

  img { width: 100%; height: 100%; object-fit: contain; }
  &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -3px; }
}

.exampleViewBadge {
  position: absolute;
  top: 10px;
  left: 10px;
  padding: 3px 7px;
  border-radius: 4px;
  color: #fff;
  background: rgb(15 23 42 / 72%);
  font-size: 11px;
  pointer-events: none;
}

.expressionGrid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  padding: 10px;
}

.expressionItem {
  min-width: 0;
  padding: 0;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
  overflow: hidden;
  color: var(--el-text-color-regular);
  background: var(--el-bg-color);
  cursor: zoom-in;
  text-align: left;

  img { display: block; width: 100%; aspect-ratio: 4 / 3; object-fit: contain; background: #eef1f4; }
  span { display: block; padding: 5px 7px; font-size: 11px; }
  &:hover { border-color: var(--el-color-primary); }
  &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 1px; }
}

.examplePreviewImage {
  display: block;
  width: 100%;
  max-height: 72vh;
  object-fit: contain;
  background: var(--el-fill-color-light);
}
</style>
