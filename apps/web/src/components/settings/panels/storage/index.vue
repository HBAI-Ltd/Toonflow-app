<template>
  <div class="storage">
    <el-skeleton v-if="loading" :rows="4" animated />
    <el-alert v-else-if="loadError" :title="loadError" type="error" :closable="false" showIcon>
      <el-button type="primary" link @click="load">{{ translate("重试") }}</el-button>
    </el-alert>
    <template v-else-if="state">
      <section class="settingSection" aria-labelledby="storageLocationTitle">
        <div class="settingHeader">
          <div class="settingInfo">
            <h3 id="storageLocationTitle">{{ isAdmin ? translate("当前存储位置") : translate("存储位置") }}</h3>
            <p v-if="isAdmin" class="description">{{ translate("所有成员的项目文件都存放在这里。更换位置后需重启服务。") }}</p>
            <p v-else class="description">项目文件可保存在本机磁盘或云端。多租户部署多个实例时，所有实例必须共用同一处文件存储。更换后重新启动生效。</p>
          </div>
          <el-button v-if="isAdmin && alternatives.length" size="small" :aria-expanded="showOther" aria-controls="otherLocations" @click="showOther = !showOther">
            {{ showOther ? translate("收起其他位置") : translate("更换存储位置") }}
          </el-button>
          <el-button class="installButton" size="small" type="primary" :icon="IconUpload" :disabled="migrationLocked" @click="installVisible = true">安装驱动</el-button>
        </div>
      </section>
      <el-alert v-if="state.unavailable" class="unavailableAlert" :title="state.unavailable" type="error" :closable="false" showIcon />
      <el-alert v-if="state.locked" class="lockedAlert" title="文件存储由启动参数指定，不能在这里修改" type="info" :closable="false" showIcon />
      <el-alert v-else-if="state.pending && state.migration?.status !== 'done'" class="savedAlert" title="已保存，重新启动后生效" type="success" :closable="false" showIcon />
      <section v-if="state.migration" class="migrationCard" aria-live="polite">
        <template v-if="state.migration.status === 'running'">
          <p class="migrationTitle">{{ t`正在把文件迁移到 ${state.migration.target}` }}</p>
          <el-progress :percentage="migrationPercent" :strokeWidth="8" />
          <p class="migrationNote">{{ state.migration.total ? t`已处理 ${state.migration.copied + state.migration.skipped} / ${state.migration.total} 个文件` : "正在统计文件…" }} · 迁移期间请暂停使用</p>
        </template>
        <el-alert v-else-if="state.migration.status === 'done'" :title="t`已复制并核对 ${state.migration.copied} 个文件（${formatBytes(state.migration.bytes)}），另有 ${state.migration.skipped} 个文件内容相同。原文件已保留，请重启服务以使用新位置。`" type="success" :closable="false" showIcon />
        <el-alert v-else :title="state.migration.error" type="error" :closable="false" showIcon>
          <ul v-if="state.migration.conflicts.length" class="conflictList">
            <li v-for="path in state.migration.conflicts.slice(0, 10)" :key="path" dir="ltr">{{ path }}</li>
            <li v-if="state.migration.conflicts.length > 10">{{ t`等 ${state.migration.conflicts.length} 个文件` }}</li>
          </ul>
        </el-alert>
      </section>

      <driverCards :items="visibleOptions" label="存储位置" :locked="state.locked" :removing="removing" :disabled="migrationLocked" @configure="openConfig" @uninstall="uninstall" />
      <div v-if="isAdmin && alternatives.length" v-show="showOther" id="otherLocations">
        <driverCards :items="alternatives" :label="translate('其他存储位置')" :locked="state.locked" :removing="removing" :disabled="migrationLocked" @configure="openConfig" @uninstall="uninstall" />
      </div>
      <storageDialog v-model="dialogVisible" :driver="selectedDriver" :state="state" @saved="apply" />
      <installDriverDialog v-model="installVisible" :aiAvailable="state.mode === 'standalone'" :assistant="assistant" :prompt="driverPrompt" :install="installDriver" @installed="installed" />
    </template>
  </div>
</template>

<script setup lang="ts">
import { t, translate } from "@toonflow/i18n/vue";
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { IconCloud, IconDeviceDesktop, IconUpload } from "@tabler/icons-vue";
import http from "@/lib/http";
import driverCards from "@/components/drivers/driverCards.vue";
import installDriverDialog from "@/components/drivers/installDriverDialog.vue";
import { modelChoices } from "@/stores/settings";
import { driverPrompt } from "./driverPrompt";
import storageDialog from "./storageDialog.vue";
import type { StorageState } from "./types";

// 文件存储在启动时确定：这里只写入本机启动配置，重新启动后才生效。可选项是“本机磁盘”加上已有的驱动，界面不认识任何一家云的字段。
const state = ref<StorageState | null>(null);
const loading = ref(true);
const loadError = ref("");
const removing = ref("");
const dialogVisible = ref(false);
const installVisible = ref(false);
const isAdmin = computed(() => state.value?.mode === "multiTenant");
const migrationLocked = computed(() => state.value?.migration?.status === "running" || state.value?.migration?.status === "done");
const showOther = ref(false);
const selectedName = ref("local");
const controller = new AbortController();
const selectedDriver = computed(() => state.value?.drivers.find(item => item.name === selectedName.value));
const options = computed(() => {
  const value = state.value;
  if (!value) return [];
  const { current, saved } = value;
  const summary = (name: string) => [current, saved].flatMap(item => "config" in item && item.driver === name && item.summary ? [item.summary] : [])[0] ?? "";
  return [
    {
      name: "local", displayName: translate("本机磁盘"), description: isAdmin.value ? translate("本机磁盘仅支持单实例。多个实例需要共用同一处文件存储。") : translate("项目文件放在这台电脑的磁盘上。"), version: "", builtin: true,
      summary: "config" in saved ? "" : saved.projectsDirectory,
    },
    ...value.drivers.map(item => ({ name: item.name, displayName: item.displayName, description: item.description, version: item.version, builtin: item.builtin, summary: summary(item.name) })),
  ].map(item => {
    const selected = saved.driver === item.name;
    return {
      ...item, current: current.driver === item.name, saved: selected, icon: item.name === "local" ? IconDeviceDesktop : IconCloud,
      actionLabel: !selected ? translate("使用") : item.name === "local" ? translate("设置") : translate("配置"),
    };
  });
});

const visibleOptions = computed(() => isAdmin.value ? options.value.filter(item => item.current || item.saved) : options.value);
const alternatives = computed(() => options.value.filter(item => !item.current && !item.saved));
function installed(next: StorageState) {
  apply(next);
  showOther.value = true;
}

// 生成助手只在单机模式可用，打开前检查浏览器工具。
const assistant = {
  get ready() { return !!modelChoices.value.length; },
  get description() { return translate("让 AI 读取存储服务的接口文档并生成驱动代码，遇到登录可手动操作。"); },
  dialog: defineAsyncComponent(() => import("./storageAgentDialog.vue")),
  async prepare(signal: AbortSignal) {
    const { tools } = await http<{ tools: { name: string; enabled: boolean; loadError?: string }[] }>({ method: "GET", url: "/api/tools/get", signal });
    signal.throwIfAborted();
    const browser = tools.find(tool => tool.name === "browser");
    if (!browser) throw new Error(translate("未安装网页浏览器工具，请在「插件市场」的「工具」中安装"));
    if (!browser.enabled) throw new Error(translate("网页浏览器工具已停用，请在「插件市场」的「工具」中启用"));
    if (browser.loadError) throw new Error(t`浏览器工具加载失败：${browser.loadError}`);
    return { askUserEnabled: tools.some(tool => tool.name === "askUser" && tool.enabled && !tool.loadError) };
  },
};

function apply(next: StorageState) {
  state.value = next;
  if (next.unavailable || !visibleOptions.value.length) showOther.value = true;
}
const installDriver = (source: string, force: boolean) => http<StorageState>({ method: "POST", url: "/api/storage/drivers/install", data: { source, force } });
const migrationPercent = computed(() => {
  const value = state.value?.migration;
  return value?.total ? Math.floor((value.copied + value.skipped) / value.total * 100) : 0;
});
function formatBytes(value: number) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit++; }
  return `${unit ? size.toFixed(1) : size} ${units[unit]}`;
}
// 迁移在服务端后台进行：进行中时每隔一会儿重新读一次状态，结束后停止。
let pollTimer: ReturnType<typeof setTimeout> | undefined;
// 每次拿到新的状态对象（包括读取失败时复制出的一份）都重新安排下一次读取。
watch(() => state.value?.migration, migration => {
  clearTimeout(pollTimer);
  if (migration?.status !== "running") return;
  pollTimer = setTimeout(async () => {
    try { apply(await http<StorageState>({ method: "GET", url: "/api/storage/get", signal: controller.signal })); }
    catch { if (!controller.signal.aborted && state.value?.migration) state.value = { ...state.value, migration: { ...state.value.migration } }; }
  }, 1500);
});
const message = (cause: unknown, fallback: string) => cause instanceof Error ? cause.message : translate(fallback);

async function load() {
  loading.value = true;
  loadError.value = "";
  try { apply(await http<StorageState>({ method: "GET", url: "/api/storage/get", signal: controller.signal })); }
  catch (cause) { if (!controller.signal.aborted) loadError.value = message(cause, "读取失败，请重试"); }
  finally { loading.value = false; }
}

function openConfig(name: string) {
  selectedName.value = name;
  dialogVisible.value = true;
}

async function uninstall(name: string) {
  if (removing.value) return;
  removing.value = name;
  try {
    apply(await http<StorageState>({ method: "DELETE", url: "/api/storage/drivers/uninstall", data: { name }, signal: controller.signal }));
    ElMessage.success(translate("驱动已卸载"));
  } catch (cause) {
    if (!controller.signal.aborted) ElMessage.error(message(cause, "操作失败，请重试"));
  } finally { removing.value = ""; }
}

onMounted(load);
onBeforeUnmount(() => { controller.abort(); clearTimeout(pollTimer); });
</script>

<style lang="scss" scoped>
.storage {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 0 4px 8px;

  .settingSection {
    .settingHeader {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 12px 24px;

      .installButton { flex-shrink: 0; }
      .settingInfo {
        // 窄屏下放不下一行时，按钮换到说明下面，说明不被挤成很窄的一列。
        flex: 1 1 260px;
        min-width: 0;

        h3 {
          margin: 0;
          color: var(--el-text-color-primary);
          font-size: 14px;
          font-weight: 600;
        }
        .description {
          margin: 6px 0 0;
          color: var(--el-text-color-secondary);
          font-size: 12px;
          line-height: 1.6;
        }
      }
    }
  }

  .migrationCard {
    display: grid;
    gap: 8px;

    .migrationTitle { margin: 0; color: var(--el-text-color-primary); font-size: 13px; font-weight: 500; overflow-wrap: anywhere; }
    .migrationNote { margin: 0; color: var(--el-text-color-secondary); font-size: 12px; }
    .conflictList { margin: 6px 0 0; padding-inline-start: 18px; font-size: 12px; line-height: 1.6; }
  }
}
</style>
