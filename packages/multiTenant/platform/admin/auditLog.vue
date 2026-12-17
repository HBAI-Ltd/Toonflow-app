<template>
  <article class="adminPage auditLogPage">
    <section class="settingCard">
      <el-form class="toolbar" @submit.prevent="submitSearch">
        <el-input id="adminAuditSearch" v-model="search" :placeholder="translate('操作人或接口')" :aria-label="translate('操作人或接口')" :prefixIcon="IconSearch" :maxlength="100" autocomplete="off" clearable @clear="submitSearch" />
        <el-select id="adminAuditResult" v-model="result" :aria-label="translate('结果')" @change="submitSearch">
          <el-option value="all" :label="translate('全部')" />
          <el-option value="success" :label="translate('成功')" />
          <el-option value="failure" :label="translate('失败')" />
        </el-select>
        <el-button nativeType="submit" :disabled="loading">{{ translate("查询") }}</el-button>
        <el-button v-if="filtered || search" text @click="clearFilters">{{ translate("清空筛选") }}</el-button>
        <div class="toolbarEnd">
          <el-button :icon="IconRefresh" :loading="loading" @click="refresh">{{ translate("刷新") }}</el-button>
        </div>
      </el-form>
      <el-alert v-if="listError" :title="listError" type="error" :closable="false" showIcon>
        <el-button link type="primary" @click="loadLogs">{{ translate("重试") }}</el-button>
      </el-alert>
      <div v-else v-loading="loading" class="auditList" :aria-busy="loading">
        <el-table :data="logs" rowKey="id" :emptyText="loading ? translate('正在读取') : filtered ? translate('没有符合筛选条件的操作记录') : translate('暂无操作日志')">
          <el-table-column type="expand" width="40">
            <template #default="{ row }">
              <dl class="logDetail">
                <div><dt>{{ translate("接口") }}</dt><dd><code dir="ltr">{{ `${row.method} ${row.path}` }}</code></dd></div>
                <div><dt>{{ translate("来源地址") }}</dt><dd><code dir="ltr">{{ row.ip || translate("未记录") }}</code></dd></div>
                <div><dt>{{ translate("参数") }}</dt><dd><pre dir="ltr">{{ Object.keys(row.detail).length ? JSON.stringify(row.detail, null, 2) : translate("无") }}</pre></dd></div>
              </dl>
            </template>
          </el-table-column>
          <el-table-column :label="translate('时间')" minWidth="150">
            <template #default="{ row }"><span class="numberText">{{ formatTime(row.createdAt) }}</span></template>
          </el-table-column>
          <el-table-column :label="translate('操作人')" minWidth="120">
            <template #default="{ row }"><strong class="accountName">{{ row.actorName }}</strong></template>
          </el-table-column>
          <el-table-column :label="translate('操作')" minWidth="180">
            <template #default="{ row }">{{ actionLabel(row.path) }}</template>
          </el-table-column>
          <el-table-column :label="translate('结果')" width="100">
            <template #default="{ row }">
              <el-tag v-if="row.status === 499" type="warning" size="small">{{ translate("已断开") }}</el-tag>
              <el-tag v-else :type="row.status < 400 ? 'success' : 'danger'" size="small">{{ row.status < 400 ? translate("成功") : `${translate("失败")} ${row.status}` }}</el-tag>
            </template>
          </el-table-column>
        </el-table>
      </div>
      <el-pagination v-if="!listError && total" class="tableFooter" size="small" :currentPage="page" :pageSize="pageSize" :pageSizes="[10, 20, 50]" :total="total" :disabled="loading" :pagerCount="5" layout="total, sizes, prev, pager, next" @update:currentPage="changePage" @update:pageSize="changePageSize" />
    </section>
  </article>
</template>

<script setup lang="ts">
import { locale, translate } from "@toonflow/i18n/vue";
import { computed, inject, onBeforeUnmount, onMounted, ref } from "vue";
import { IconRefresh, IconSearch } from "@tabler/icons-vue";
import { ElAlert, ElButton, ElForm, ElInput, ElOption, ElPagination, ElSelect, ElTable, ElTableColumn, ElTag, vLoading } from "element-plus";
import { adminShellKey } from "@toonflow/multi-tenant-scaffold/admin/types";
import type { AdminRequest } from "@toonflow/multi-tenant-scaffold/admin/types";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/form/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/loading/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/pagination/style/css";
import "element-plus/es/components/select/style/css";
import "element-plus/es/components/table/style/css";
import "element-plus/es/components/table-column/style/css";
import "element-plus/es/components/tag/style/css";

// 后台操作日志：管理员每次改动的记录，只读，按时间倒序。
type AuditResult = "all" | "success" | "failure";
type AuditLog = { id: number; actorId: string; actorName: string; method: string; path: string; status: number; detail: Record<string, unknown>; ip: string; createdAt: number };
type AuditPage = { items: AuditLog[]; total: number; page: number; pageSize: number };
const props = defineProps<{ request: AdminRequest; enabled: boolean; saving: boolean; creationUrl: string }>();
const emit = defineEmits<{ sessionExpired: [] }>();
const logs = ref<AuditLog[]>([]);
const search = ref("");
const result = ref<AuditResult>("all");
const activeSearch = ref("");
const activeResult = ref<AuditResult>("all");
const filtered = computed(() => !!activeSearch.value || activeResult.value !== "all");
const page = ref(1);
const pageSize = ref(20);
const total = ref(0);
const loading = ref(false);
const listError = ref("");
const timeFormat = computed(() => new Intl.DateTimeFormat(locale.value, {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
}));
// 接口路径（服务端记录时已转小写，这里去掉 /api/ 前缀）对应的操作名称；没有列出的显示原路径。
// 各模块的操作名称由模块自己登记，这里只列不属于任何模块的宿主接口。
const shell = inject(adminShellKey);
const actionLabels = computed<Record<string, string>>(() => ({
  ...shell?.operations(),
  "multitenant/login": translate("登录后台"),
  "multitenant/logout": translate("退出后台"),
  "multitenant/host/enable": translate("继续使用多租户"),
  "multitenant/host/disable": translate("切回单机模式"),
  "storage/save": translate("保存文件存储"),
  "storage/migrate": translate("迁移文件存储"),
  "storage/drivers/install": translate("安装存储驱动"),
  "storage/drivers/uninstall": translate("卸载存储驱动"),
}));
// 插件管理的接口按“插件类型 · 动作”显示。
const pluginKinds = computed<Record<string, string>>(() => ({
  nodes: translate("节点插件"), tools: translate("工具插件"), ext: translate("文件扩展"), skills: translate("技能"), agents: translate("团队"),
}));
const pluginActions = computed<Record<string, string>>(() => ({
  install: translate("安装"), save: translate("保存配置"), setenabled: translate("启用或停用"), uninstall: translate("卸载"),
}));
let listRequest: AbortController | undefined;
let disposed = false;

function formatTime(value: number) {
  const date = new Date(value);
  return value > 0 && Number.isFinite(date.getTime()) ? timeFormat.value.format(date) : translate("未记录");
}

function actionLabel(path: string) {
  const name = path.replace(/^\/api\//, "");
  const [scope = "", action = ""] = name.split("/");
  const label = actionLabels.value[name];
  if (label) return label;
  return pluginKinds.value[scope] && pluginActions.value[action] ? `${pluginKinds.value[scope]} · ${pluginActions.value[action]}` : path;
}

async function loadLogs(): Promise<void> {
  listRequest?.abort();
  const request = new AbortController();
  listRequest = request;
  loading.value = true;
  listError.value = "";
  try {
    const data = await props.request<AuditPage>({
      method: "GET", url: "/api/multiTenant/platform/audit/list", signal: request.signal,
      params: { search: activeSearch.value, result: activeResult.value, page: page.value, pageSize: pageSize.value },
    });
    if (disposed || request.signal.aborted || listRequest !== request) return;
    total.value = data.total;
    const lastPage = Math.max(1, Math.ceil(data.total / data.pageSize));
    if (data.page > lastPage) {
      page.value = lastPage;
      await loadLogs();
      return;
    }
    logs.value = data.items;
  } catch (cause) {
    if (disposed || request.signal.aborted || listRequest !== request) return;
    if ((cause as { status?: number } | null)?.status === 401) emit("sessionExpired");
    logs.value = [];
    listError.value = cause instanceof Error ? cause.message : translate("读取失败，请重试");
  } finally { if (listRequest === request) loading.value = false; }
}

function submitSearch() {
  activeSearch.value = search.value.trim();
  activeResult.value = result.value;
  page.value = 1;
  void loadLogs();
}

function clearFilters() {
  search.value = "";
  result.value = "all";
  submitSearch();
}
function refresh() {
  if (search.value.trim() !== activeSearch.value) submitSearch();
  else void loadLogs();
}

function changePage(value: number) {
  if (value === page.value) return;
  page.value = value;
  void loadLogs();
}

function changePageSize(value: number) {
  if (value === pageSize.value) return;
  pageSize.value = value;
  page.value = 1;
  void loadLogs();
}

onMounted(() => { void loadLogs(); });
onBeforeUnmount(() => {
  disposed = true;
  listRequest?.abort();
});
</script>

<style lang="scss" scoped>
.auditLogPage {
  .auditList {
    min-width: 0;

    .accountName { font-weight: 600; overflow-wrap: anywhere; }
    .numberText { font-variant-numeric: tabular-nums; white-space: nowrap; }
    .logDetail {
      display: grid;
      gap: 8px;
      margin: 0;
      padding: 4px 16px 8px 48px;

      > div { display: grid; grid-template-columns: 80px minmax(0, 1fr); gap: 12px; }
      dt { color: var(--el-text-color-secondary); font-size: 12px; }
      dd { margin: 0; min-width: 0; overflow-wrap: anywhere; font-size: 12px; }
      pre { margin: 0; max-height: 240px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 12px; }
    }
  }
  @media (max-width: 600px) {
    .toolbar { .el-input, .el-select { width: 100%; } }
  }
}
</style>
