<template>
  <article class="adminPage overviewPage">
    <div class="pageActions inlineActions">
      <el-button size="small" text :icon="IconRefresh" :loading="loading" @click="refresh">{{ loadError ? translate("重试") : translate("刷新") }}</el-button>
    </div>
    <el-alert v-if="loadError" :title="loadError" type="error" :closable="false" showIcon />

    <ul v-if="stats.length" class="statGrid" :aria-busy="loading">
      <li v-for="stat in stats" :key="stat.label">
        <component :is="stat.to ? routeLink : 'div'" class="infoCard statCard" :to="stat.to">
          <span class="statLabel">
            <component :is="stat.icon" :size="16" aria-hidden="true" />{{ stat.label }}
            <icon-chevron-right v-if="stat.to" class="openStat" :size="14" aria-hidden="true" />
          </span>
          <strong class="statValue">{{ stat.value }}</strong>
          <span v-if="stat.note" class="statNote">{{ stat.note }}</span>
        </component>
      </li>
    </ul>
    <div v-if="!loading && !loadError && !stats.length && !sections.length" class="settingSection">
      <h3>{{ translate("可用功能") }}</h3>
      <div class="shortcuts">
        <routeLink v-for="item in shortcuts" :key="item.name" class="infoCard" :to="{ name: item.name }">
          <component :is="item.icon" :size="16" aria-hidden="true" />{{ item.label() }}
        </routeLink>
      </div>
    </div>

    <!-- 各模块登记的区块；刷新时重新创建。 -->
    <component :is="section" v-for="(section, index) in sections" :key="`${index}:${refreshCount}`" :request="request" @sessionExpired="emit('sessionExpired')" />
  </article>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { IconChevronRight, IconRefresh } from "@tabler/icons-vue";
import { ElAlert, ElButton } from "element-plus";
import routeLink from "./routeLink.vue";
import { adminShellKey } from "./types";
import type { AdminRequest } from "./types";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";

// 总览是外壳自带的页面，它不认识任何一个模块：顶部的数字和下面的区块都由各模块登记，各出各的；这里只负责读总览接口。
const props = defineProps<{ request: AdminRequest; enabled: boolean; saving: boolean; creationUrl: string }>();
const emit = defineEmits<{ sessionExpired: [] }>();
const overview = ref<Record<string, unknown>>();
const loading = ref(false);
const loadError = ref("");
const refreshCount = ref(0);
const shell = inject(adminShellKey);
const modules = computed(() => shell?.modules ?? []);
const sections = computed(() => modules.value.flatMap(module => module.overviewSections ?? []));
const shortcuts = computed(() => modules.value.flatMap(module => module.menu).filter(item => !item.visible || item.visible()));
const stats = computed(() => modules.value.flatMap(module =>
  (module.overviewStats?.(overview.value) ?? []).map(stat => {
    // 快捷入口只连到模块自身当前可见的页面。
    if (!stat.to || module.menu.some(item => item.name === stat.to?.name && shortcuts.value.includes(item))) return stat;
    return { ...stat, to: undefined };
  })
));
let controller = new AbortController();

async function load() {
  controller.abort();
  const request = controller = new AbortController();
  loading.value = true;
  loadError.value = "";
  try {
    // “今日”按管理员所在时区的零点起算。
    const since = new Date().setHours(0, 0, 0, 0);
    const result = await props.request<Record<string, unknown>>({ method: "GET", url: "/api/multiTenant/overview", params: { since }, signal: request.signal });
    if (!request.signal.aborted) overview.value = result;
  } catch (cause) {
    if (request.signal.aborted) return;
    if ((cause as { status?: number } | null)?.status === 401) emit("sessionExpired");
    loadError.value = cause instanceof Error ? cause.message : translate("读取失败，请重试");
  } finally { if (!request.signal.aborted) loading.value = false; }
}

function refresh() {
  if (loading.value) return;
  refreshCount.value++;
  void load();
}

onMounted(load);
watch(modules, load);
onBeforeUnmount(() => controller.abort());
</script>

<style lang="scss" scoped>
.overviewPage {
  .shortcuts {
    display: flex;
    gap: 12px;
    flex-wrap: wrap;
    a { display: inline-flex; align-items: center; gap: 8px; }
  }
  a {
    text-decoration: none;
    color: var(--el-text-color-primary);
    &:hover, &:focus-visible {
      border-color: var(--el-color-primary);
      .statLabel, .openStat { color: var(--el-color-primary); }
    }
  }
  .statGrid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 170px), 1fr));
    gap: 12px;
    margin: 0;
    padding: 0;
    list-style: none;

    li { min-width: 0; }
    .statCard {
      height: 100%;
      display: flex;
      flex-direction: column;
      gap: 6px;

      .openStat { margin-inline-start: auto; }
      .statLabel { display: flex; align-items: center; gap: 6px; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.5; svg { flex-shrink: 0; } }
      .statValue { font-size: 20px; font-weight: 600; line-height: 1.4; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
      .statNote { color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.5; }
    }
    @media (max-width: 600px) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
      li:last-child:nth-child(odd) { grid-column: 1 / -1; }
      .statCard.infoCard {
        padding: 10px 12px;
        .statLabel { gap: 4px; > svg:not(.openStat) { display: none; } }
        .statValue { font-size: 17px; }
      }
    }
  }
}
</style>
