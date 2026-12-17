<template>
  <section v-if="role === 'user' && (loadError || page && (page.enabled || page.total))" id="mySubmissions" class="mySubmissions" :aria-label="translate('我的投稿')" :aria-busy="loading">
    <div class="sectionHeader">
      <h3>{{ translate("我的投稿") }}</h3>
      <el-button size="small" :icon="IconRefresh" :loading="loading" :disabled="busy || loading" @click="load">{{ translate("刷新") }}</el-button>
    </div>
    <el-alert v-if="loadError" :title="loadError" type="error" :closable="false" showIcon />
    <el-table :data="page?.items ?? []" rowKey="id" :emptyText="loading ? translate('加载中…') : translate('暂无投稿')">
      <el-table-column :label="translate('作品')" minWidth="200">
        <template #default="{ row }">
          <div class="workCell">
            <img class="workCover" :src="row.coverUrl" alt="" loading="lazy" />
            <span class="workTitle" :title="row.title">{{ row.title }}</span>
          </div>
        </template>
      </el-table-column>
      <el-table-column :label="translate('状态')" minWidth="160">
        <template #default="{ row }">
          <el-tag :type="stateTag(row.state)" size="small">{{ stateLabel(row.state) }}</el-tag>
          <p v-if="row.rejectReason" class="rejectReason">{{ row.rejectReason }}</p>
        </template>
      </el-table-column>
      <el-table-column :label="translate('更新时间')" minWidth="140">
        <template #default="{ row }"><time class="numberText">{{ formatTime(row.updatedAt) }}</time></template>
      </el-table-column>
      <el-table-column :label="translate('操作')" minWidth="110" labelClassName="actionHeader">
        <template #default="{ row }">
          <el-button v-if="row.state === 'pending'" link type="danger" :loading="withdrawingId === row.id" :disabled="busy || withdrawingId !== null" @click="withdraw(row as OwnWork)">{{ translate("撤回") }}</el-button>
        </template>
      </el-table-column>
    </el-table>
    <el-pagination v-if="page && page.total > pageSize" class="tableFooter" size="small" layout="prev, pager, next" :currentPage="currentPage" :pageSize="pageSize" :total="page.total" :disabled="loading" @update:currentPage="changePage" />
  </section>
</template>

<script setup lang="ts">
import { locale, translate } from "@toonflow/i18n/vue";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { IconRefresh } from "@tabler/icons-vue";
import { ElAlert, ElButton, ElMessage, ElMessageBox, ElPagination, ElTable, ElTableColumn, ElTag } from "element-plus";
import type { AccountSectionProps } from "@toonflow/multi-tenant-scaffold/member/types";
import type { MarketItemState, OwnWork, OwnWorkPage } from "../config";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/message/style/css";
import "element-plus/es/components/message-box/style/css";
import "element-plus/es/components/pagination/style/css";
import "element-plus/es/components/table/style/css";
import "element-plus/es/components/table-column/style/css";
import "element-plus/es/components/tag/style/css";

// 成员账号页上社区模块的区块：我的投稿（状态、驳回或下架的原因），待审核的可以撤回。管理员发布的直接上架，不显示。
// 社区不由本站处理、本人也没有本站投稿时整块不显示。
const props = defineProps<AccountSectionProps>();
const pageSize = 10;
const page = ref<OwnWorkPage | null>(null);
const currentPage = ref(1);
const loading = ref(false);
const loadError = ref("");
const withdrawingId = ref<number | null>(null);
const timeFormat = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: "short", timeStyle: "short" }));
const controller = new AbortController();
let listRequest: AbortController | undefined;

function stateLabel(value: MarketItemState) { return translate({ pending: "待审核", approved: "已上架", rejected: "已驳回或下架", withdrawn: "已撤回" }[value]); }
function stateTag(value: MarketItemState) { return ({ pending: "warning", approved: "success", rejected: "danger", withdrawn: "info" } as const)[value]; }
function formatTime(value: number) { return timeFormat.value.format(value); }

async function load() {
  if (props.role !== "user" || props.busy || controller.signal.aborted) return;
  listRequest?.abort();
  const request = new AbortController();
  listRequest = request;
  loading.value = true;
  loadError.value = "";
  try {
    const result = await props.request<OwnWorkPage>({ method: "GET", url: "/api/multiTenant/market/own/list", params: { page: currentPage.value, pageSize }, signal: request.signal });
    if (!request.signal.aborted) page.value = result;
  } catch (cause) {
    if (!request.signal.aborted) loadError.value = cause instanceof Error ? cause.message : translate("读取投稿失败，请重试");
  } finally {
    if (listRequest === request) { listRequest = undefined; loading.value = false; }
  }
}

function changePage(value: number) { currentPage.value = value; void load(); }

// 撤回只改状态，记录和文件都留着，管理员在“已撤回”里还能看到。
async function withdraw(work: OwnWork) {
  if (props.busy || withdrawingId.value !== null) return;
  try {
    await ElMessageBox.confirm(translate("撤回后这份投稿不再审核，记录和文件会保留。"), translate("撤回投稿"), {
      confirmButtonText: translate("撤回"), cancelButtonText: translate("取消"), type: "warning",
    });
  } catch { return; }
  withdrawingId.value = work.id;
  try {
    await props.request({ method: "POST", url: "/api/multiTenant/market/own/withdraw", data: { id: work.id }, signal: controller.signal });
    if (controller.signal.aborted) return;
    ElMessage.success(translate("已撤回"));
  } catch (cause) {
    if (!controller.signal.aborted) ElMessage.error(cause instanceof Error ? cause.message : translate("操作失败，请重试"));
  } finally { withdrawingId.value = null; }
  await load();
}

watch(() => [props.userName, props.role], () => {
  page.value = null;
  currentPage.value = 1;
  void load();
}, { immediate: true });
// 设置弹窗关掉时账号页不卸载，再打开时重新读取，关着期间审核过的投稿才会显示新状态。
watch(() => props.visible, visible => { if (visible) void load(); });
onBeforeUnmount(() => {
  controller.abort();
  listRequest?.abort();
});
</script>

<style lang="scss" scoped>
// 版式与钱包区块一致：标题行加小号按钮，下面是表格。
.mySubmissions {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  min-width: 0;

  .sectionHeader {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;

    h3 { margin: 0; color: var(--el-text-color-primary); font-size: 14px; }
  }
  .numberText { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .workCell {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;

    .workCover { flex-shrink: 0; width: 64px; height: 40px; border-radius: 6px; object-fit: cover; background: var(--el-fill-color-light); }
    .workTitle { overflow: hidden; color: var(--el-text-color-primary); text-overflow: ellipsis; white-space: nowrap; }
  }
  .rejectReason { margin: 4px 0 0; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
  // 表格的单元格默认允许在单词中间折行，“Operation”这类译文会被拆成两行；操作列的列头不折行，列宽随表格放宽。
  :deep(.actionHeader .cell) { white-space: nowrap; }
  .tableFooter { justify-content: flex-end; flex-wrap: wrap; }
}
</style>
