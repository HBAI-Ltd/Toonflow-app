<template>
  <section ref="listRoot" class="projectList" aria-labelledby="projectListTitle">
    <div class="projectListHeader">
      <h2 id="projectListTitle" class="projectListTitle">{{ publicWeb ? "最近项目" : "项目" }}</h2>
      <div v-if="publicWeb" class="headerActions">
        <span v-if="readStorage && storage?.text" class="storageUsage" :class="{ storageFull: storage.warning }" :title="storage.title">{{ storage.text }}</span>
        <tenantOutlet point="project.actions" />
        <el-button :icon="IconFolderOpen" :disabled="disabled" @click="openExisting">打开已有项目</el-button>
      </div>
    </div>
    <projectGrid v-if="visited" :projects="workspaceStore.recentProjects" :disabled="disabled" :loading="loading" @create="emit('create')" @open="emit('open', $event)" />
    <template v-if="publicWeb && showScenes && workspaceStore.recentScenes.length">
      <h2 class="sceneTitle">最近的白模场景</h2>
      <div class="projectItems">
        <projectCard v-for="scene in workspaceStore.recentScenes" :key="scene.directory" :project="scene" actionLabel="打开白模场景" :disabled="disabled" @select="emit('openScene', scene.directory)" />
      </div>
    </template>
    <projectPicker v-if="publicWeb" ref="projectPickerRef" />
  </section>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from "vue";
import { IconFolderOpen } from "@tabler/icons-vue";
import { locale } from "@toonflow/i18n/vue";
import type { MemberIndicator } from "@toonflow/multi-tenant-scaffold/member/types";
import { publicWeb } from "@/stores/multiTenant";
import { useTenantIndicator } from "@/pages/multiTenant/tenantUi";
import tenantOutlet from "@/pages/multiTenant/tenantOutlet.vue";
import { useWorkspaceStore, type Project } from "@/stores/workspace";
import projectPicker from "@/pages/home/projectPicker.vue";
import projectCard from "./projectCard.vue";
import projectGrid from "./projectGrid.vue";

const props = defineProps<{ disabled: boolean; loading: boolean; showScenes: boolean }>();
const emit = defineEmits<{ create: []; open: [project: Project]; openScene: [directory: string] }>();
const workspaceStore = useWorkspaceStore();
const listRoot = ref<HTMLElement>();
const projectPickerRef = ref<InstanceType<typeof projectPicker>>();
const readStorage = useTenantIndicator("workspace.storage");
let pending: AbortController | undefined;
const storage = ref<MemberIndicator>();
// 项目页和首页常驻，切回项目页、项目列表变化或创建结束后才刷新当前模块的信息。
const visible = ref(false);
// 首页常驻时先不挂载整份项目列表，首次进入项目页后保留卡片的操作状态。
const visited = ref(false);
const visibility = new IntersectionObserver(([entry]) => {
  visible.value = !!entry?.isIntersecting;
  if (visible.value) visited.value = true;
  if (visited.value && !publicWeb.value) visibility.disconnect();
});
let loadedAt = 0;
// 获得焦点引起的重读 10 秒内只做一次，来回切窗口时不反复让服务端统计。
function refreshOnFocus() { if (visible.value && !document.hidden && Date.now() - loadedAt >= 10000) void loadStorage(); }
function refreshOnChange() { if (visible.value) void loadStorage(); }
onMounted(() => {
  if (!listRoot.value) return;
  visibility.observe(listRoot.value);
  if (!publicWeb.value) return;
  window.addEventListener("focus", refreshOnFocus);
  window.addEventListener("toonflow:projects-changed", refreshOnChange);
  document.addEventListener("visibilitychange", refreshOnFocus);
});
onUnmounted(() => {
  pending?.abort();
  visibility.disconnect();
  window.removeEventListener("focus", refreshOnFocus);
  window.removeEventListener("toonflow:projects-changed", refreshOnChange);
  document.removeEventListener("visibilitychange", refreshOnFocus);
});
watch([readStorage, visible, () => workspaceStore.recentProjects.length, () => workspaceStore.recentScenes.length, () => props.loading, locale], ([read, shown, , , busy], [previous]) => {
  if (read !== previous) {
    pending?.abort();
    storage.value = undefined;
    loadedAt = 0;
  }
  if (read && shown && !busy) void loadStorage();
});

async function loadStorage() {
  const read = readStorage.value;
  if (!read) return;
  pending?.abort();
  const controller = new AbortController();
  pending = controller;
  loadedAt = Date.now();
  try {
    const result = await read(controller.signal);
    if (!controller.signal.aborted && read === readStorage.value) storage.value = result;
  } catch (error) {
    if (!controller.signal.aborted) console.warn("读取项目空间用量失败", error);
  } finally {
    if (pending === controller) pending = undefined;
  }
}

// 多租户下“移除项目”只是从列表里拿掉：从这里列出本人名下的全部项目，选中的打开后回到列表。对话框里也能删除项目，关掉后重新读用量。
async function openExisting() {
  const project = await projectPickerRef.value?.choose();
  if (visible.value) void loadStorage();
  if (project) emit("open", { directory: project.id, name: project.name, lastOpenedAt: Date.now() });
}
</script>

<style lang="scss" scoped>
.projectList {
  max-width: 1280px;
  margin: 0 auto;

  .projectListHeader {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 12px;
    margin-bottom: 20px;

    .projectListTitle {
      margin: 0;
      font-size: 22px;
      font-weight: 600;
      line-height: 1.5;
    }

    .headerActions {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 12px;
      min-width: 0;

      .storageUsage {
        color: var(--el-text-color-secondary);
        font-size: 13px;
        font-variant-numeric: tabular-nums;

        &.storageFull { color: var(--el-color-danger); }
      }

      .el-button { margin: 0; }
    }
  }

  .sceneTitle {
    margin: 28px 0 16px;
    font-size: 18px;
    font-weight: 600;
  }

  .projectItems {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 220px), 1fr));
    grid-auto-rows: 1fr;
    gap: 20px;
  }
}
</style>
