<template>
  <span ref="element" class="projectCover" aria-hidden="true">
    <img v-if="coverUrl && !failed" :src="coverUrl" alt="" draggable="false" decoding="async" @error="failed = true" />
    <icon-folder v-else :size="36" />
  </span>
</template>

<script setup lang="ts">
import { onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from "vue";
import { IconFolder } from "@tabler/icons-vue";
import { isThumbnailName } from "@toonflow/node-shared/mediaTypes";
import useWorkspaceFiles from "@/lib/workspaceFiles";

const props = defineProps<{ directory: string }>();
const element = ref<HTMLElement>();
const visible = ref(false);
const coverUrl = ref("");
const failed = ref(false);
let observer: IntersectionObserver | undefined;

onMounted(() => {
  observer = new IntersectionObserver(([entry]) => {
    if (!entry?.isIntersecting) return;
    visible.value = true;
    observer?.disconnect();
  }, { rootMargin: "200px" });
  if (element.value) observer.observe(element.value);
});
onBeforeUnmount(() => observer?.disconnect());
// 首页和项目页共用卡片，回到首页后只重新加载当前显示的那一份。
onDeactivated(() => {
  observer?.disconnect();
  visible.value = false;
});
onActivated(() => { if (element.value) observer?.observe(element.value); });

watch([visible, () => props.directory], async ([visible, directory], _previous, onCleanup) => {
  coverUrl.value = "";
  failed.value = false;
  if (!visible || !directory) return;
  const controller = new AbortController();
  let release = () => {};
  onCleanup(() => { controller.abort(); release(); });
  const files = useWorkspaceFiles(directory);
  const directories = ["assets"];
  try {
    const root = await files.list("", controller.signal);
    if (!root.entries.some(entry => entry.type === "directory" && entry.path === directories[0])) return;
    // ACT: 按目录层级和文件名查找首图，找到即停止；封面仍读取原图，大图优化可改用服务端缩略图。
    for (let index = 0; index < directories.length && !controller.signal.aborted; index++) {
      const { entries } = await files.list(directories[index]!, controller.signal).catch(() => ({ entries: [] }));
      if (controller.signal.aborted) return;
      const image = entries.find(entry => entry.type === "file" && /\.(avif|apng|bmp|gif|ico|jpe?g|png|svg|webp)$/i.test(entry.name) && !isThumbnailName(entry.name));
      if (image) {
        const preview = files.acquireUrl(image.path);
        release = preview.release;
        const url = await preview.url;
        if (!controller.signal.aborted) coverUrl.value = url;
        return;
      }
      directories.push(...entries.filter(entry => entry.type === "directory").map(entry => entry.path));
    }
  } catch {
    // 封面读取失败不影响打开项目，继续显示文件夹图标。
  }
});
</script>

<style lang="scss" scoped>
.projectCover {
  position: relative;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 100%;
  aspect-ratio: 4 / 3;
  overflow: hidden;
  color: var(--el-text-color-secondary);

  img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    pointer-events: none;
  }
}
</style>
