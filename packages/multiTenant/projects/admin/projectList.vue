<template>
  <div class="pageActions">
    <el-button type="primary" size="small" :icon="IconUpload" :disabled="busy" @click="importVisible = true">{{ translate("导入项目") }}</el-button>
  </div>
  <importDialog v-model="importVisible" :request="request" @imported="imported" @sessionExpired="emit('sessionExpired')" />
  <div class="adminTabs" role="group" :aria-label="translate('项目状态')">
    <button type="button" :disabled="changing" :aria-pressed="status === 'active'" @click="selectSection('active')">{{ translate("使用中") }}</button>
    <button type="button" :disabled="changing" :aria-pressed="status === 'deleted'" @click="selectSection('deleted')">{{ translate("回收站") }}</button>
    <button type="button" :disabled="changing" :aria-pressed="status === 'all'" @click="selectSection('all')">{{ translate("全部项目") }}</button>
  </div>
  <p v-if="status === 'deleted'" class="pageDescription">{{ translate("恢复后原账号可继续使用项目。彻底删除会同时删除项目文件，无法撤销。") }}</p>
  <section class="settingCard projectCard">
    <form class="toolbar" @submit.prevent="search">
      <el-input v-model="keyword" :prefixIcon="IconSearch" :placeholder="translate('账号或项目名称')" :aria-label="translate('账号或项目名称')" :maxlength="80" clearable :disabled="busy" @clear="search" />
      <el-button nativeType="submit" :disabled="busy">{{ translate("查询") }}</el-button>
      <el-button v-if="keyword || appliedKeyword" :disabled="busy" @click="clearSearch">{{ translate("重置") }}</el-button>
      <el-button class="toolbarEnd" :icon="IconRefresh" :aria-label="translate('刷新列表')" :title="translate('刷新列表')" :loading="loading" :disabled="busy" @click="load" />
    </form>
    <el-alert v-if="listError" :title="listError" type="error" :closable="false" showIcon>
      <el-button link type="primary" :disabled="busy" @click="load">{{ translate("重新读取") }}</el-button>
    </el-alert>
    <div v-loading="loading" class="projectList" :aria-busy="loading">
      <el-table :data="projects" rowKey="id">
        <template #empty>
          <template v-if="!loading && !listError">
            <template v-if="appliedKeyword">
              {{ translate("当前分类没有匹配的项目") }}
              <el-button link type="primary" :disabled="busy" @click="clearSearch">{{ translate("清空筛选") }}</el-button>
            </template>
            <span v-else>{{ status === "deleted" ? translate("回收站为空") : status === "active" ? translate("暂无使用中的项目") : translate("暂无项目") }}</span>
          </template>
        </template>
        <el-table-column :label="translate('项目名称')" minWidth="180">
          <template #default="{ row }"><span class="nameText">{{ row.name }}</span></template>
        </el-table-column>
        <el-table-column :label="translate('账号')" minWidth="130">
          <template #default="{ row }"><strong class="accountName">{{ row.ownerName || "—" }}</strong></template>
        </el-table-column>
        <el-table-column v-if="showSize" :label="translate('占用空间')" minWidth="110" align="right">
          <template #default="{ row }"><span class="numberText">{{ formatSize(row.size) }}</span></template>
        </el-table-column>
        <el-table-column v-if="status !== 'deleted'" :label="translate('更新时间')" minWidth="150">
          <template #default="{ row }"><span class="numberText">{{ formatTime(row.updatedAt) }}</span></template>
        </el-table-column>
        <el-table-column v-if="status !== 'active'" :label="translate('删除时间')" minWidth="150">
          <template #default="{ row }"><span class="numberText">{{ row.deletedAt ? formatTime(row.deletedAt) : "—" }}</span></template>
        </el-table-column>
        <el-table-column v-if="status === 'all'" :label="translate('状态')" width="100">
          <template #default="{ row }"><el-tag :type="row.deletedAt ? 'info' : 'success'" size="small">{{ row.deletedAt ? translate("回收站") : translate("正常") }}</el-tag></template>
        </el-table-column>
        <el-table-column v-if="status !== 'active'" :label="translate('操作')" width="154" align="right" fixed="right">
          <template #default="{ row }">
            <div v-if="row.deletedAt" class="rowActions">
              <el-button link type="primary" :disabled="busy" @click="change(row as ProjectItem, 'restore')">{{ translate("恢复") }}</el-button>
              <el-button link type="danger" :disabled="busy" @click="change(row as ProjectItem, 'purge')">{{ translate("彻底删除") }}</el-button>
            </div>
          </template>
        </el-table-column>
      </el-table>
    </div>
    <el-pagination v-if="total" class="tableFooter" size="small" :currentPage="page" :pageSize="pageSize" :pageSizes="[10, 20, 50]" :total="total" :disabled="busy" :pagerCount="5" layout="total, sizes, prev, pager, next" @update:currentPage="changePage" @update:pageSize="changePageSize" />
  </section>
</template>

<script setup lang="ts">
import { locale, t, translate } from "@toonflow/i18n/vue";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useAdminSection } from "@toonflow/multi-tenant-scaffold/admin/routes";
import { IconRefresh, IconSearch, IconUpload } from "@tabler/icons-vue";
import importDialog from "./importDialog.vue";
import { ElAlert, ElButton, ElInput, ElMessage, ElMessageBox, ElPagination, ElTable, ElTableColumn, ElTag, vLoading } from "element-plus";
import type { AdminRequest } from "@toonflow/multi-tenant-scaffold/admin/types";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/loading/style/css";
import "element-plus/es/components/message/style/css";
import "element-plus/es/components/message-box/style/css";
import "element-plus/es/components/pagination/style/css";
import "element-plus/es/components/table/style/css";
import "element-plus/es/components/table-column/style/css";
import "element-plus/es/components/tag/style/css";

type ProjectItem = { id: string; name: string; ownerName: string; size?: number; updatedAt: number; deletedAt: number };
type ProjectPage = { items: ProjectItem[]; total: number; page: number; pageSize: number; sizeAvailable: boolean };
// 只有服务端提供用量时才显示占用空间。
const props = defineProps<{ request: AdminRequest }>();
const emit = defineEmits<{ sessionExpired: [] }>();
const projects = ref<ProjectItem[]>([]);
const showSize = ref(false);
const measuring = ref(false);
const keyword = ref("");
const appliedKeyword = ref("");
const { section: status, selectSection } = useAdminSection(["active", "deleted", "all"]);
const page = ref(1);
const pageSize = ref(20);
const total = ref(0);
const loading = ref(false);
const changing = ref(false);
const importVisible = ref(false);
const listError = ref("");
const busy = computed(() => loading.value || changing.value);
const timeFormat = computed(() => new Intl.DateTimeFormat(locale.value, {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
}));
const controller = new AbortController();
let listRequest: AbortController | undefined;
let confirming = false;

function formatTime(value: number) {
  const date = new Date(value);
  return value > 0 && Number.isFinite(date.getTime()) ? timeFormat.value.format(date) : translate("未记录");
}

function formatSize(bytes?: number) {
  if (bytes === undefined) return measuring.value ? translate("统计中") : "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

function errorMessage(cause: unknown, fallback: string) {
  if ((cause as { status?: number } | null)?.status === 401) emit("sessionExpired");
  return cause instanceof Error ? cause.message : fallback;
}

async function load(): Promise<void> {
  listRequest?.abort();
  const request = new AbortController();
  listRequest = request;
  loading.value = true;
  measuring.value = false;
  listError.value = "";
  const params = { search: appliedKeyword.value, status: status.value, page: page.value, pageSize: pageSize.value };
  const fetchPage = (includeSize: boolean) => props.request<ProjectPage>({
    method: "GET", url: "/api/multiTenant/projects/list", signal: request.signal, params: { ...params, includeSize },
  });
  try {
    const result = await fetchPage(false);
    if (request.signal.aborted || listRequest !== request) return;
    total.value = result.total;
    const lastPage = Math.max(1, Math.ceil(result.total / result.pageSize));
    if (result.page > lastPage) {
      page.value = lastPage;
      await load();
      return;
    }
    projects.value = result.items;
    showSize.value = result.sizeAvailable;
  } catch (cause) {
    if (request.signal.aborted || listRequest !== request) return;
    projects.value = [];
    total.value = 0;
    listError.value = errorMessage(cause, translate("读取失败，请重试"));
    return;
  } finally { if (listRequest === request) loading.value = false; }
  if (!showSize.value || !projects.value.length) return;
  // 统计不阻塞搜索和翻页，切页后不把上一页的结果写进新列表。
  measuring.value = true;
  try {
    const result = await fetchPage(true);
    if (request.signal.aborted || listRequest !== request) return;
    showSize.value = result.sizeAvailable;
    const sizes = new Map(result.items.map(project => [project.id, project.size]));
    for (const project of projects.value) project.size = sizes.get(project.id);
  } catch (cause) {
    if (request.signal.aborted || listRequest !== request) return;
    listError.value = errorMessage(cause, translate("占用空间统计失败，请重试"));
  } finally { if (listRequest === request) measuring.value = false; }
}

function imported() {
  keyword.value = "";
  if (status.value === "active") search();
  else void selectSection("active");
}

function clearSearch() {
  keyword.value = "";
  search();
}

function search() {
  appliedKeyword.value = keyword.value.trim();
  page.value = 1;
  void load();
}

function changePage(value: number) {
  if (busy.value || value === page.value) return;
  page.value = value;
  void load();
}

function changePageSize(value: number) {
  if (busy.value || value === pageSize.value) return;
  pageSize.value = value;
  page.value = 1;
  void load();
}

async function change(project: ProjectItem, kind: "restore" | "purge") {
  if (busy.value || !project.deletedAt) return;
  const target = { id: project.id, name: project.name };
  changing.value = true;
  listError.value = "";
  confirming = true;
  try {
    await ElMessageBox.confirm(kind === "restore" ? t`恢复项目“${target.name}”？恢复后原账号可以继续使用。` : t`彻底删除项目“${target.name}”？项目文件会被删除，不能恢复。`,
      kind === "restore" ? translate("恢复") : translate("彻底删除"), {
        type: "warning", confirmButtonText: kind === "restore" ? translate("恢复项目") : translate("彻底删除"), confirmButtonClass: kind === "purge" ? "el-button--danger" : "", cancelButtonText: translate("取消"), closeOnClickModal: false,
      });
    confirming = false;
    if (controller.signal.aborted) return;
    await props.request({ method: "POST", url: `/api/multiTenant/projects/${kind}`, data: { id: target.id }, signal: controller.signal });
    if (controller.signal.aborted) return;
    ElMessage.success(kind === "restore" ? translate("已恢复") : translate("已彻底删除"));
  } catch (cause) {
    if (controller.signal.aborted || cause === "cancel" || cause === "close") return;
    listError.value = errorMessage(cause, translate("操作失败，请重试"));
  } finally {
    confirming = false;
    changing.value = false;
  }
  if (!controller.signal.aborted) {
    const failure = listError.value;
    await load();
    if (failure && !listError.value) listError.value = failure;
  }
}

watch(status, () => {
  projects.value = [];
  total.value = 0;
  search();
});
onMounted(load);
onBeforeUnmount(() => {
  controller.abort();
  listRequest?.abort();
  if (confirming) ElMessageBox.close();
});
</script>

<style lang="scss" scoped>
.projectCard {
  .toolbar .el-input { width: 240px; }
  .projectList {
    min-width: 0;

    .nameText { overflow-wrap: anywhere; }
    .accountName { font-weight: 600; overflow-wrap: anywhere; }
    .numberText { font-variant-numeric: tabular-nums; white-space: nowrap; }
    .rowActions { display: flex; align-items: center; justify-content: flex-end; gap: 12px; .el-button { margin: 0; } }
  }
  @media (max-width: 600px) {
    .toolbar .el-input { width: 100%; }
  }
}
</style>
