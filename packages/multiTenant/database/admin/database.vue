<template>
  <article class="adminPage database">
    <el-skeleton v-if="loading" :rows="4" animated />
    <el-alert v-else-if="loadError" :title="loadError" type="error" :closable="false" showIcon>
      <el-button type="primary" link @click="load">{{ translate("重试") }}</el-button>
    </el-alert>
    <template v-else-if="state">
      <p class="pageDescription">{{ translate("账号、项目登记、余额与站点设置保存在这里。更换后重启服务生效，原数据库会保留。") }}</p>
      <el-alert v-if="state.unavailable" class="unavailableAlert" :title="state.unavailable" type="error" :closable="false" showIcon />
      <el-alert v-if="state.locked" class="lockedAlert" title="数据库由启动参数指定，不能在这里修改" type="info" :closable="false" showIcon />
      <el-alert v-else-if="state.pending && state.migration?.status !== 'done'" class="savedAlert" title="已保存，重新启动后生效" type="success" :closable="false" showIcon />
      <section v-if="state.migration" class="migrationCard" aria-live="polite">
        <template v-if="state.migration.status === 'running'">
          <p class="migrationTitle">{{ t`正在把数据迁移到 ${state.migration.target}` }}</p>
          <el-progress :percentage="migrationPercent" :strokeWidth="8" />
          <p class="migrationNote">{{ state.migration.progress.table ? t`正在复制 ${state.migration.progress.table}（已复制 ${state.migration.progress.rows} 行）` : "正在建表…" }} · 迁移期间所有写操作暂停，成员不能创作和登录</p>
        </template>
        <template v-else-if="state.migration.status === 'done'">
          <el-alert :title="t`迁移完成：复制了 ${state.migration.tables.length} 张表，共 ${migratedRows} 行，已核对。请重新启动服务，重启后生效；重启前所有写操作都会暂停。`" type="success" :closable="false" showIcon />
          <p v-if="state.migration.skipped.length" class="migrationNote">{{ t`这些表在新库里没有对应的模块，没有复制：${state.migration.skipped.join("、")}` }}</p>
        </template>
        <el-alert v-else :title="state.migration.error" type="error" :closable="false" showIcon>
          <p class="migrationNote">没有切换，仍在用原来的数据库。新库里可能已经留下一部分数据，请改用空库重试。</p>
        </el-alert>
      </section>

      <el-alert v-if="!driverUi" :title="translate('当前后台未提供数据库驱动管理界面。')" type="warning" :closable="false" showIcon />
      <template v-else>
        <section v-if="active.length" class="settingSection" aria-labelledby="databaseTitle">
          <div class="settingHeader">
            <h3 id="databaseTitle">{{ translate("当前连接") }}</h3>
            <el-button v-if="available.length && !state.unavailable" size="small" :aria-expanded="showDrivers" aria-controls="otherDrivers" @click="showDrivers = !showDrivers">
              {{ showDrivers ? translate("收起其他驱动") : state.locked ? translate("查看其他驱动") : translate("更换数据库") }}
            </el-button>
          </div>
          <component :is="driverUi.cards" :items="active" :label="translate('当前连接')" :locked="state.locked || busyMigration" :removing="removing" :disabled="busyMigration" @configure="openConfig" @uninstall="uninstall" />
        </section>
        <section v-show="showDrivers || !active.length || !available.length || state.unavailable" id="otherDrivers" class="settingSection" aria-labelledby="databaseDriversTitle">
          <div class="settingHeader">
            <div class="settingInfo">
              <h3 id="databaseDriversTitle">{{ translate("其他数据库驱动") }}</h3>
              <p class="description">{{ translate("选择驱动后可测试连接，再决定只切换连接或迁移现有数据。") }}</p>
            </div>
            <el-button class="installButton" size="small" :icon="IconUpload" :disabled="busyMigration || !!removing" @click="installVisible = true">{{ translate("安装驱动") }}</el-button>
          </div>
          <component :is="driverUi.cards" :items="available" :label="translate('其他数据库驱动')" :locked="state.locked || busyMigration" :removing="removing" :disabled="busyMigration" @configure="openConfig" @uninstall="uninstall" />
        </section>
      </template>
      <databaseDialog :request="request" v-model="dialogVisible" :driver="selectedDriver" :state="state" @saved="apply" />
      <component :is="driverUi.install" v-if="driverUi" v-model="installVisible" :aiAvailable="false" :install="installDriver" :prompt="driverPrompt" @installed="installed" />
    </template>
  </article>
</template>

<script setup lang="ts">
import { t, translate } from "@toonflow/i18n/vue";
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { ElAlert, ElButton, ElMessage, ElProgress, ElSkeleton } from "element-plus";
import "element-plus/es/components/progress/style/css";
import "element-plus/es/components/skeleton/style/css";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/message/style/css";
import { IconDatabase, IconDeviceDesktop, IconUpload } from "@tabler/icons-vue";
import { driverUiKey, type AdminRequest } from "@toonflow/multi-tenant-scaffold/admin/types";
import databaseDialog from "./databaseDialog.vue";
import { driverPrompt } from "./driverPrompt";
import type { DatabaseState } from "./types";

// 后台“数据库”页：和“文件存储”一样按驱动接入，只写入本机启动配置，重新启动后才生效。界面不认识任何一家云的字段，配置项由驱动声明。
defineOptions({ inheritAttrs: false });
const { request } = defineProps<{ request: AdminRequest }>();
const driverUi = inject(driverUiKey);
const state = ref<DatabaseState | null>(null);
const loading = ref(true);
const loadError = ref("");
const removing = ref("");
const dialogVisible = ref(false);
const installVisible = ref(false);
const selectedName = ref("sqlite");
const controller = new AbortController();
const selectedDriver = computed(() => state.value?.drivers.find(item => item.name === selectedName.value));
// 迁移中或已经切换、等待重启时不能再改。
const busyMigration = computed(() => state.value?.migration?.status === "running" || state.value?.migration?.status === "done");
const options = computed(() => {
  const value = state.value;
  if (!value) return [];
  const { current, saved } = value;
  const summary = (name: string) => [current, saved].find(item => item.driver === name && item.summary)?.summary ?? "";
  return value.drivers.map(item => ({
    name: item.name, displayName: item.displayName, description: item.description, version: item.version, builtin: item.builtin,
    summary: summary(item.name), current: current.driver === item.name, saved: saved.driver === item.name,
    icon: item.name === "sqlite" ? IconDeviceDesktop : IconDatabase, actionLabel: saved.driver === item.name ? translate("配置") : translate("使用"),
  }));
});
const active = computed(() => options.value.filter(item => item.current || item.saved));
const available = computed(() => options.value.filter(item => !item.current && !item.saved));
const showDrivers = ref(false);
const migratedRows = computed(() => state.value?.migration?.tables.reduce((sum, item) => sum + item.rows, 0) ?? 0);
const migrationPercent = computed(() => {
  const progress = state.value?.migration?.progress;
  return progress?.tables ? Math.floor(progress.done / progress.tables * 100) : 0;
});

function apply(next: DatabaseState) { state.value = next; }
function installed(next: DatabaseState) { apply(next); showDrivers.value = true; }
const installDriver = (source: string, force: boolean) => request<DatabaseState>({ method: "POST", url: "/api/multiTenant/database/drivers/install", data: { source, force } });
const message = (cause: unknown, fallback: string) => cause instanceof Error ? cause.message : translate(fallback);

// 迁移在服务端后台进行：进行中时每秒重新读一次状态，结束后停止。
let pollTimer: ReturnType<typeof setTimeout> | undefined;
watch(() => state.value?.migration, migration => {
  clearTimeout(pollTimer);
  if (migration?.status !== "running") return;
  pollTimer = setTimeout(async () => {
    try { apply(await request<DatabaseState>({ method: "GET", url: "/api/multiTenant/database/get", signal: controller.signal })); }
    catch { if (!controller.signal.aborted && state.value?.migration) state.value = { ...state.value, migration: { ...state.value.migration } }; }
  }, 1000);
});

async function load() {
  loading.value = true;
  loadError.value = "";
  try { apply(await request<DatabaseState>({ method: "GET", url: "/api/multiTenant/database/get", signal: controller.signal })); }
  catch (cause) { if (!controller.signal.aborted) loadError.value = message(cause, "读取失败，请重试"); }
  finally { loading.value = false; }
}

function openConfig(name: string) {
  if (state.value?.locked || busyMigration.value || removing.value) return;
  selectedName.value = name;
  dialogVisible.value = true;
}

async function uninstall(name: string) {
  if (removing.value || state.value?.locked || busyMigration.value) return;
  removing.value = name;
  try {
    apply(await request<DatabaseState>({ method: "DELETE", url: "/api/multiTenant/database/drivers/uninstall", data: { name }, signal: controller.signal }));
    ElMessage.success(translate("驱动已卸载"));
  } catch (cause) {
    if (!controller.signal.aborted) ElMessage.error(message(cause, "操作失败，请重试"));
  } finally { removing.value = ""; }
}

onMounted(load);
onBeforeUnmount(() => { controller.abort(); clearTimeout(pollTimer); });
</script>

<style lang="scss" scoped>
.database {
  .settingHeader { flex-wrap: wrap; .settingInfo { flex: 1 1 260px; } }
  .migrationCard {
    display: grid;
    gap: 8px;

    .migrationTitle { margin: 0; color: var(--el-text-color-primary); font-size: 13px; font-weight: 500; overflow-wrap: anywhere; }
    .migrationNote { margin: 0; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.6; }
  }
}
</style>
