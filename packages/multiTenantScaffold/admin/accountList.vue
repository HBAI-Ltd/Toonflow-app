<template>
  <section ref="panel" class="settingCard accountList">
    <el-form class="toolbar" :disabled="disabled" @submit.prevent="submitSearch">
      <el-input v-model="search" :placeholder="translate('搜索账号')" :aria-label="translate('账号')" :prefixIcon="IconSearch" :maxlength="64" autocomplete="off" clearable @clear="submitSearch" />
      <slot name="filters" />
      <el-button nativeType="submit" :disabled="loading">{{ translate("查询") }}</el-button>
      <el-button v-if="filtered || search" :disabled="loading" @click="clearFilters">{{ translate("重置") }}</el-button>
      <el-button class="toolbarEnd" :icon="IconRefresh" :aria-label="translate('刷新列表')" :title="translate('刷新列表')" :loading="loading" :disabled="disabled" @click="reload" />
    </el-form>
    <el-alert v-if="error" :title="error" type="error" :closable="false" showIcon>
      <el-button link type="primary" :disabled="disabled" @click="reload">{{ translate("重试") }}</el-button>
    </el-alert>
    <div v-else v-loading="loading" class="listBody" :aria-busy="loading">
      <ul v-if="$slots.summary && compact && accounts.length" class="compactAccounts">
        <li v-for="account in accounts" :key="account.id">
          <strong class="accountName">{{ account.userName }}</strong>
          <div class="summary"><slot name="summary" :account="account" /></div>
          <div v-if="$slots.actions" class="rowActions">
            <slot name="actions" :account="account" :disabled="disabled || loading" />
          </div>
        </li>
      </ul>
      <el-table v-else :data="accounts" rowKey="id">
        <template #empty>
          <template v-if="!loading">
            <template v-if="filtered">
              {{ translate("没有符合条件的账号") }}
              <el-button link type="primary" :disabled="disabled || loading" @click="clearFilters">{{ translate("清空筛选") }}</el-button>
            </template>
            <slot v-else name="empty">{{ translate("暂无成员账号") }}</slot>
          </template>
        </template>
        <el-table-column :label="translate('账号')" minWidth="170">
          <template #default="{ row }"><strong class="accountName">{{ row.userName }}</strong></template>
        </el-table-column>
        <slot name="columns" />
        <el-table-column v-if="$slots.actions" :label="translate('操作')" :width="actionsWidth" align="right">
          <template #default="{ row }">
            <div class="rowActions"><slot name="actions" :account="row as AdminAccount" :disabled="disabled || loading" /></div>
          </template>
        </el-table-column>
      </el-table>
    </div>
    <el-pagination v-if="!error && total" class="tableFooter" size="small" :currentPage="page" :pageSize="pageSize" :pageSizes="[10, 20, 50]" :total="total" :disabled="loading || disabled" :pagerCount="5" layout="total, sizes, prev, pager, next" @update:currentPage="changePage" @update:pageSize="changePageSize" />
  </section>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { IconRefresh, IconSearch } from "@tabler/icons-vue";
import { ElAlert, ElButton, ElForm, ElInput, ElPagination, ElTable, ElTableColumn, vLoading } from "element-plus";
import type { AdminAccount, AdminRequest } from "./types";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/form/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/loading/style/css";
import "element-plus/es/components/pagination/style/css";
import "element-plus/es/components/table/style/css";
import "element-plus/es/components/table-column/style/css";

// 账号列表骨架：成员账号的搜索、分页和“账号”一列由基座提供，要按账号做事的模块各自在自己的页面里用它，
// 再经插槽加自己的列和行上的操作（filters：工具栏里多出的筛选；columns：el-table-column；actions：行上的按钮，拿到 account 与 disabled）。
// 每读到一页发 loaded，模块据此按这一页的账号编号读自己要显示的内容。
const props = withDefaults(defineProps<{
  request: AdminRequest;
  /** 页面正在保存改动时为真：工具栏、翻页和行上的操作先停用。 */
  disabled?: boolean;
  /** 按账号状态筛选；变化后回到第一页重新读取。 */
  status?: "all" | "enabled" | "disabled";
  /** 固定的账号范围不参与筛选提示和重置。 */
  fixedStatus?: boolean;
  /** 操作列的宽度。 */
  actionsWidth?: number;
}>(), { status: "all", actionsWidth: 120 });
const emit = defineEmits<{ loaded: [accounts: AdminAccount[]]; sessionExpired: []; resetFilters: [] }>();
type AccountsPage = { items: AdminAccount[]; total: number; page: number; pageSize: number };
// 窄列由模块给出摘要，沿用表格行的操作。未提供摘要的模块保留完整表格。
const panel = ref<HTMLElement>();
const compact = ref(false);
const observer = new ResizeObserver(([entry]) => {
  if (entry?.contentRect.width) compact.value = entry.contentRect.width < 650;
});
const accounts = ref<AdminAccount[]>([]);
const search = ref("");
const activeSearch = ref("");
const statusFiltered = computed(() => !props.fixedStatus && props.status !== "all");
const filtered = computed(() => !!activeSearch.value || statusFiltered.value);
const page = ref(1);
const pageSize = ref(10);
const total = ref(0);
const loading = ref(false);
const error = ref("");
let listRequest: AbortController | undefined;
let disposed = false;

async function load(): Promise<void> {
  listRequest?.abort();
  const request = new AbortController();
  listRequest = request;
  loading.value = true;
  error.value = "";
  accounts.value = [];
  try {
    const result = await props.request<AccountsPage>({
      method: "GET", url: "/api/multiTenant/accounts/list", signal: request.signal,
      params: { search: activeSearch.value, status: props.status, page: page.value, pageSize: pageSize.value },
    });
    if (disposed || request.signal.aborted || listRequest !== request) return;
    total.value = result.total;
    const lastPage = Math.max(1, Math.ceil(result.total / result.pageSize));
    if (result.page > lastPage) {
      page.value = lastPage;
      await load();
      return;
    }
    accounts.value = result.items;
    page.value = result.page;
    pageSize.value = result.pageSize;
    emit("loaded", result.items);
  } catch (cause) {
    if (disposed || request.signal.aborted || listRequest !== request) return;
    if ((cause as { status?: number } | null)?.status === 401) emit("sessionExpired");
    error.value = cause instanceof Error ? cause.message : translate("读取用户列表失败");
  } finally { if (listRequest === request) loading.value = false; }
}

function clearFilters() {
  search.value = "";
  if (statusFiltered.value) emit("resetFilters");
  else void reset();
}

function submitSearch() {
  if (props.disabled) return;
  activeSearch.value = search.value.trim();
  page.value = 1;
  void load();
}

/** 重新读取当前这一页（模块保存改动后调用）。 */
function reload() {
  if (!props.disabled) void load();
}

/** 清掉搜索、回到第一页重新读取（新增账号后调用）。 */
function reset() {
  search.value = "";
  activeSearch.value = "";
  page.value = 1;
  return load();
}

function changePage(value: number) {
  if (props.disabled || value === page.value) return;
  page.value = value;
  void load();
}

function changePageSize(value: number) {
  if (props.disabled || value === pageSize.value) return;
  pageSize.value = value;
  page.value = 1;
  void load();
}

watch(() => props.status, () => { activeSearch.value = search.value.trim(); page.value = 1; void load(); });
onMounted(() => {
  if (panel.value) observer.observe(panel.value);
  void load();
});
onBeforeUnmount(() => {
  observer.disconnect();
  disposed = true;
  listRequest?.abort();
});
defineExpose({ reload: load, reset, clearFilters });
</script>

<style lang="scss" scoped>
.accountList {
  .listBody {
    min-width: 0;

    .compactAccounts {
      margin: 0;
      padding: 0;
      list-style: none;
      li { padding: 12px 16px 8px; }
      li + li { border-block-start: 1px solid var(--el-border-color-lighter); }
      .summary {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 4px 14px;
        margin: 6px 0;
        overflow-wrap: anywhere;
        color: var(--el-text-color-regular);
        font-size: 13px;
      }
      .rowActions {
        flex-wrap: wrap;
        justify-content: flex-start;
        :deep(.el-button) { min-height: 34px; }
      }
    }
    .accountName { font-weight: 600; overflow-wrap: anywhere; }
    .rowActions { display: flex; align-items: center; justify-content: flex-end; gap: 12px; :deep(.el-button) { margin: 0; } }
  }
}
</style>
