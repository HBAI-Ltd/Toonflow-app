<template>
  <div class="workspaceHost">
    <workspacePage
      v-for="item in workspaceStore.openedProjects"
      :key="item.directory"
      :directory="item.directory"
      :active="visible && item.directory === workspaceStore.project?.directory"
      :style="item.directory === workspaceStore.project?.directory ? undefined : backgroundStyle" />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, watch } from "vue";
import { onBeforeRouteLeave, useRoute, useRouter } from "vue-router";
import axios from "axios";
import { ElMessage } from "element-plus";
import { t } from "@toonflow/i18n/vue";
import { publicWeb } from "@/stores/multiTenant";
import { useWorkspaceStore } from "@/stores/workspace";
import workspacePage from "./index.vue";

// App 用 KeepAlive 按此名称保留工作区，回首页后各项目继续运行，切回时不重新加载。
defineOptions({ name: "workspaceHost" });

const workspaceStore = useWorkspaceStore();
const route = useRoute();
const router = useRouter();
// ACT: 打开的项目全部常驻，内存随标签数增长；关闭标签或退出项目才卸载。
const visible = computed(() => route.path === "/workspace");
// 后台项目叠在下面，用行内样式隐藏，不改类名：Element Plus 的全局样式里有祖先位置按 class 属性匹配的选择器（如 `[class*=small] [class*=increase]`），
// 工作区根元素的 class 一变，浏览器就把它下面上万个元素的样式全部重算，切一次标签卡 70ms。
// content-visibility 让浏览器跳过后台项目的样式、排版和绘制，切回来时沿用原来的结果。
const backgroundStyle = { position: "absolute", inset: 0, opacity: 0, pointerEvents: "none", contentVisibility: "hidden" } as const;

// 刷新页面直接回到工作区时没有经过 openProject，把当前项目补进已打开的项目。
watch(() => workspaceStore.project, project => {
  if (project && !workspaceStore.openedProjects.some(item => item.directory === project.directory)) {
    workspaceStore.openedProjects = [...workspaceStore.openedProjects, project];
  }
}, { immediate: true });
// 文件、生成和保存均由服务端逐次授权。这里只让已打开的标签跟上撤销，网络错误时保留编辑现场。
watch(() => publicWeb.value && workspaceStore.openedProjects.filter(item => item.shared), (shared, _, onCleanup) => {
  if (!shared || !shared.length) return;
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let refreshing = false;
  async function refresh() {
    if (document.hidden || refreshing || !shared) return;
    refreshing = true;
    try {
      for (const project of shared) {
        if (signal.aborted) return;
        try {
          const access = await workspaceStore.checkProject(project.directory, signal);
          if (access.name && !signal.aborted) project.name = access.name;
        } catch (error) {
          if (signal.aborted || !axios.isAxiosError(error) || error.response?.status !== 404) continue;
          workspaceStore.closeProject(project.directory);
          ElMessage.warning(t`“${project.name}”已停止共享，未保存的修改无法写入原项目。`);
          if (workspaceStore.project?.directory !== project.directory) return;
          workspaceStore.project = workspaceStore.openedProjects[0] ?? null;
          await nextTick();
          if (!workspaceStore.project && visible.value) await router.replace("/home");
          return;
        }
      }
    } finally { refreshing = false; }
  }
  const timer = window.setInterval(refresh, 8000);
  window.addEventListener("focus", refresh, { signal });
  document.addEventListener("visibilitychange", refresh, { signal });
  window.addEventListener("toonflow:tenant-modules-changed", refresh, { signal });
  void refresh();
  onCleanup(() => { lifetime.abort(); window.clearInterval(timer); });
}, { immediate: true });
// 只有显示中的项目驱动加载遮罩，离开工作区时收起。
watch(visible, value => { if (!value) workspaceStore.projectLoading = false; });
// 离开工作区前逐个保存打开的项目。守卫只登记在宿主上：在首页时新建的项目页面若自己登记，会挂到首页的路由记录上且不再移除。
onBeforeRouteLeave(async () => {
  for (const leave of [...workspaceStore.leaveChecks.values()]) if (!await leave()) return false;
});
</script>

<style scoped lang="scss">
.workspaceHost {
  position: relative;
  height: calc(100dvh - var(--titleBarHeight, 0px));
}
</style>
