<template>
  <article class="adminPage redeemPage">
    <div class="pageActions inlineActions">
      <el-button size="small" type="primary" :icon="IconPlus" :disabled="busy" @click="openCreate">{{ translate("生成兑换码") }}</el-button>
    </div>
    <p class="pageDescription">{{ translate("生成兑换码发给成员，成员在账号页兑换后增加余额。") }}</p>
    <section class="settingCard">
    <form class="toolbar" @submit.prevent="search">
      <el-input v-model="keyword" :prefixIcon="IconSearch" :placeholder="translate('备注或兑换码')" :aria-label="translate('备注或兑换码')" :maxlength="64" clearable :disabled="busy" @clear="search" />
      <el-select v-model="status" :aria-label="translate('状态')" :disabled="busy" @change="search">
        <el-option value="all" :label="translate('全部状态')" />
        <el-option value="unused" :label="translate('未使用')" />
        <el-option value="used" :label="translate('已使用')" />
        <el-option value="disabled" :label="translate('已作废')" />
        <el-option value="expired" :label="translate('已过期')" />
      </el-select>
      <el-button type="primary" nativeType="submit" :disabled="busy">{{ translate("查询") }}</el-button>
      <el-button v-if="keyword || appliedKeyword || status !== 'all'" :disabled="busy" @click="resetSearch">{{ translate("重置") }}</el-button>
      <el-button :icon="IconRefresh" :loading="loading" :disabled="busy" @click="load">{{ translate("刷新") }}</el-button>
      <div v-if="selectedIds.length" class="toolbarEnd">
        <el-button type="danger" plain :disabled="busy" @click="disable(selectedIds)">{{ translate("作废所选") }} ({{ selectedIds.length }})</el-button>
      </div>
    </form>
    <el-alert v-if="listError" :title="listError" type="error" :closable="false" showIcon />
    <div v-loading="loading" class="codeList" :aria-busy="loading">
      <el-table :data="codes" rowKey="id" :emptyText="appliedKeyword || status !== 'all' ? translate('没有符合筛选条件的兑换码') : translate('暂无兑换码')" @selectionChange="changeSelection">
        <el-table-column type="selection" width="48" :selectable="(row: RedeemCode) => row.status === 'unused'" />
        <el-table-column :label="translate('兑换码')" minWidth="120">
          <template #default="{ row }"><code class="codeText" dir="ltr">{{ `${row.hint}-…` }}</code></template>
        </el-table-column>
        <el-table-column :label="translate('备注')" minWidth="120">
          <template #default="{ row }"><span class="nameText">{{ row.name }}</span></template>
        </el-table-column>
        <el-table-column :label="translate('面额')" minWidth="100">
          <template #default="{ row }"><span class="numberText">{{ `${row.amount} ${billingUnit}` }}</span></template>
        </el-table-column>
        <el-table-column :label="translate('状态')" width="90">
          <template #default="{ row }"><el-tag :type="row.status === 'unused' ? 'success' : row.status === 'used' ? 'primary' : 'info'" size="small">{{ statusLabel(row.status) }}</el-tag></template>
        </el-table-column>
        <el-table-column :label="translate('有效期')" minWidth="140">
          <template #default="{ row }"><span class="numberText">{{ row.expiresAt ? formatTime(row.expiresAt) : translate("长期有效") }}</span></template>
        </el-table-column>
        <el-table-column :label="translate('使用账号')" minWidth="110">
          <template #default="{ row }"><span class="nameText">{{ row.usedByName || "—" }}</span></template>
        </el-table-column>
        <el-table-column :label="translate('使用时间')" minWidth="140">
          <template #default="{ row }"><span class="numberText">{{ row.usedAt ? formatTime(row.usedAt) : "—" }}</span></template>
        </el-table-column>
        <el-table-column :label="translate('创建时间')" minWidth="140">
          <template #default="{ row }"><span class="numberText">{{ formatTime(row.createdAt) }}</span></template>
        </el-table-column>
        <el-table-column :label="translate('操作')" width="80" align="right" fixed="right">
          <template #default="{ row }">
            <el-button v-if="row.status === 'unused'" class="rowAction" link type="danger" :disabled="busy" @click="disable([row.id])">{{ translate("作废") }}</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>
    <el-pagination v-if="total" class="tableFooter" size="small" :currentPage="page" :pageSize="pageSize" :pageSizes="[20, 50, 100]" :total="total" :disabled="busy" :pagerCount="5" layout="total, sizes, prev, pager, next" @update:currentPage="changePage" @update:pageSize="changePageSize" />
    </section>

    <el-dialog v-model="dialogVisible" :title="generated.length ? translate('兑换码已生成') : translate('生成兑换码')" width="min(520px, calc(100vw - 32px))" alignCenter appendToBody :closeOnClickModal="false" :closeOnPressEscape="!creating" :showClose="!creating" :beforeClose="closeDialog">
      <div class="dialogContent">
      <div v-if="generated.length" class="resultPanel">
        <el-alert :title="translate('兑换码只显示这一次，请立即复制保存。')" type="warning" :closable="false" showIcon />
        <el-input class="resultText" :modelValue="generated.join('\n')" type="textarea" :rows="Math.min(10, Math.max(3, generated.length))" readonly :aria-label="translate('兑换码')" dir="ltr" />
      </div>
      <el-form v-else id="redeemCreateForm" class="createForm" labelPosition="top" :disabled="creating" @submit.prevent="create">
        <el-form-item :label="translate('备注')" for="redeemName" required>
          <el-input id="redeemName" v-model="form.name" :maxlength="64" autocomplete="off" />
        </el-form-item>
        <div class="fieldRow">
          <el-form-item :label="`${translate('面额')} · ${billingUnit}`" for="redeemAmount" required>
            <el-input id="redeemAmount" v-model="form.amount" inputmode="decimal" autocomplete="off" :maxlength="20" />
          </el-form-item>
        </div>
        <div class="fieldRow">
          <el-form-item :label="translate('数量')" for="redeemCount" required>
            <el-input id="redeemCount" v-model="form.count" inputmode="numeric" autocomplete="off" :maxlength="3" />
          </el-form-item>
          <el-form-item :label="translate('有效天数')" for="redeemDays">
            <el-input id="redeemDays" v-model="form.days" inputmode="numeric" autocomplete="off" :maxlength="4" aria-describedby="redeemDaysHint" />
          </el-form-item>
        </div>
        <p id="redeemDaysHint" class="fieldHint">{{ translate("每次可生成 1 至 100 个兑换码。有效天数填 0 表示长期有效。") }}</p>
        <el-alert v-if="formError" :title="formError" type="error" :closable="false" showIcon />
      </el-form>
      </div>
      <template #footer>
        <template v-if="generated.length">
          <el-button @click="closeDialog(() => { dialogVisible = false; })">{{ translate("关闭") }}</el-button>
          <el-button type="primary" :icon="IconCopy" @click="copyCodes">{{ copied ? translate("已复制") : translate("复制全部") }}</el-button>
        </template>
        <template v-else>
          <el-button :disabled="creating" @click="dialogVisible = false">{{ translate("取消") }}</el-button>
          <el-button type="primary" nativeType="submit" form="redeemCreateForm" :loading="creating" :disabled="creating">{{ translate("生成兑换码") }}</el-button>
        </template>
      </template>
    </el-dialog>
  </article>
</template>

<script setup lang="ts">
import { locale, t, translate } from "@toonflow/i18n/vue";
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { IconCopy, IconPlus, IconRefresh, IconSearch } from "@tabler/icons-vue";
import { ElAlert, ElButton, ElDialog, ElForm, ElFormItem, ElInput, ElMessage, ElMessageBox, ElOption, ElPagination, ElSelect, ElTable, ElTableColumn, ElTag, vLoading } from "element-plus";
import type { AdminRequest } from "@toonflow/multi-tenant-scaffold/admin/types";
import { billingUnit, redeemCodeCreateSchema, type BillingPage, type RedeemCode, type RedeemCodeBatch, type RedeemCodeList } from "../config";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/dialog/style/css";
import "element-plus/es/components/form/style/css";
import "element-plus/es/components/form-item/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/loading/style/css";
import "element-plus/es/components/message/style/css";
import "element-plus/es/components/message-box/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/pagination/style/css";
import "element-plus/es/components/select/style/css";
import "element-plus/es/components/table/style/css";
import "element-plus/es/components/table-column/style/css";
import "element-plus/es/components/tag/style/css";

const props = defineProps<{ request: AdminRequest; enabled: boolean; saving: boolean; creationUrl: string }>();
const emit = defineEmits<{ sessionExpired: [] }>();
const codes = ref<RedeemCode[]>([]);
const keyword = ref("");
const appliedKeyword = ref("");
const route = useRoute();
const router = useRouter();
const status = ref<RedeemCodeList["status"]>("all");
const page = ref(1);
const pageSize = ref(20);
const total = ref(0);
const loading = ref(false);
const listError = ref("");
const selectedIds = ref<string[]>([]);
const disabling = ref(false);
const dialogVisible = ref(false);
const creating = ref(false);
const formError = ref("");
const generated = ref<string[]>([]);
const copied = ref(false);
const form = reactive({ name: "", amount: "", count: "10", days: "0" });
const busy = computed(() => loading.value || disabling.value);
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

function statusLabel(value: RedeemCode["status"]) {
  if (value === "unused") return translate("未使用");
  if (value === "used") return translate("已使用");
  return value === "disabled" ? translate("已作废") : translate("已过期");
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
  listError.value = "";
  try {
    const result = await props.request<BillingPage<RedeemCode>>({
      method: "GET", url: "/api/multiTenant/billing/redeem/list", signal: request.signal,
      params: { search: appliedKeyword.value, status: status.value, page: page.value, pageSize: pageSize.value },
    });
    if (request.signal.aborted || listRequest !== request) return;
    total.value = result.total;
    const lastPage = Math.max(1, Math.ceil(result.total / result.pageSize));
    if (result.page > lastPage) {
      page.value = lastPage;
      await load();
      return;
    }
    codes.value = result.items;
  } catch (cause) {
    if (request.signal.aborted || listRequest !== request) return;
    codes.value = [];
    total.value = 0;
    selectedIds.value = [];
    listError.value = errorMessage(cause, translate("读取失败，请重试"));
  } finally { if (listRequest === request) loading.value = false; }
}

function resetSearch() {
  keyword.value = "";
  status.value = "all";
  search();
}

function search() {
  const filter = status.value === "all" ? undefined : status.value;
  if (filter !== route.query.status) void router.replace({ query: { ...route.query, status: filter } });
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

function changeSelection(rows: RedeemCode[]) {
  selectedIds.value = rows.filter(row => row.status === "unused").map(row => row.id);
}

async function disable(ids: string[]) {
  if (busy.value || !ids.length) return;
  disabling.value = true;
  listError.value = "";
  confirming = true;
  try {
    await ElMessageBox.confirm(t`确定作废 ${ids.length} 个兑换码？作废后不能恢复。`, translate("作废"), {
      type: "warning", confirmButtonText: translate("确认作废"), cancelButtonText: translate("取消"), closeOnClickModal: false,
    });
    confirming = false;
    if (controller.signal.aborted) return;
    const result = await props.request<{ disabled: number }>({ method: "POST", url: "/api/multiTenant/billing/redeem/disable", data: { ids }, signal: controller.signal });
    if (controller.signal.aborted) return;
    ElMessage.success(t`已作废 ${result.disabled} 个兑换码`);
  } catch (cause) {
    if (controller.signal.aborted || cause === "cancel" || cause === "close") return;
    listError.value = errorMessage(cause, translate("操作失败，请重试"));
  } finally {
    confirming = false;
    disabling.value = false;
  }
  // 成功或失败都重新读取：兑换码可能刚被成员使用或被其他管理员作废。
  if (!controller.signal.aborted) {
    const failure = listError.value;
    await load();
    if (failure && !listError.value) listError.value = failure;
  }
}

function openCreate() {
  generated.value = [];
  copied.value = false;
  formError.value = "";
  dialogVisible.value = true;
}

async function create() {
  if (creating.value) return;
  const count = Number(form.count);
  const days = Number(form.days || "0");
  if (!/^\d+$/.test(form.count.trim()) || count < 1 || count > 100) { formError.value = translate("数量须为 1 到 100 的整数"); return; }
  if (!/^\d*$/.test(form.days.trim()) || days > 3650) { formError.value = translate("有效天数须为 0 到 3650 的整数"); return; }
  const parsed = redeemCodeCreateSchema.safeParse({
    name: form.name, amount: form.amount.trim(), count, expiresAt: days ? Date.now() + days * 86400000 : 0,
  });
  if (!parsed.success) {
    formError.value = parsed.error.issues.some(issue => issue.path[0] === "name")
      ? translate("请填写备注，方便以后查找这批兑换码") : translate("金额须大于 0，最多 6 位小数且不超过 1000000000");
    return;
  }
  creating.value = true;
  formError.value = "";
  try {
    const result = await props.request<RedeemCodeBatch>({ method: "POST", url: "/api/multiTenant/billing/redeem/create", data: parsed.data, signal: controller.signal });
    if (controller.signal.aborted) return;
    generated.value = result.codes;
    resetSearch();
  } catch (cause) {
    if (!controller.signal.aborted) formError.value = errorMessage(cause, translate("操作失败，请重试"));
  } finally { creating.value = false; }
}

async function copyCodes() {
  try {
    await navigator.clipboard.writeText(generated.value.join("\n"));
    copied.value = true;
    ElMessage.success(translate("已复制"));
  } catch { ElMessage.error(translate("复制失败，请手动选择并复制")); }
}

// 完整兑换码之后无法再查看：没有复制就关闭时先确认一次。
async function closeDialog(done: () => void) {
  if (creating.value) return;
  if (generated.value.length && !copied.value) {
    confirming = true;
    try {
      await ElMessageBox.confirm(translate("兑换码只显示这一次，确定已经保存？"), translate("关闭"), {
        type: "warning", confirmButtonText: translate("确认"), cancelButtonText: translate("取消"), closeOnClickModal: false,
      });
    } catch { return; }
    finally { confirming = false; }
  }
  generated.value = [];
  done();
}

watch(() => route.query.status, value => {
  const next = value === "unused" || value === "used" || value === "disabled" || value === "expired" ? value : "all";
  if (listRequest && next === status.value) return;
  status.value = next;
  page.value = 1;
  void load();
}, { immediate: true });
onBeforeUnmount(() => {
  controller.abort();
  listRequest?.abort();
  generated.value = [];
  if (confirming) ElMessageBox.close();
});
</script>

<style lang="scss" scoped>
.redeemPage {
  .toolbar .el-input { width: 220px; }
  .codeList {
    min-width: 0;

    .codeText { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px; white-space: nowrap; }
    .nameText { overflow-wrap: anywhere; }
    .numberText { font-variant-numeric: tabular-nums; white-space: nowrap; }
    .rowAction { margin: 0; }
  }
  @media (max-width: 600px) {
    .toolbar { .el-input, .el-select { width: 100%; } .toolbarEnd { margin-inline-start: 0; } }
  }
}
// 弹窗挂在 body 下，不在页面根元素内。
.dialogContent {
  max-height: calc(100dvh - 220px);
  overflow-y: auto;

  .resultPanel {
    display: grid;
    gap: 12px;

    .resultText :deep(textarea) { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 13px; line-height: 1.8; }
  }
  .createForm {
    .fieldRow { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    .fieldHint { margin: -8px 0 16px; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.6; }

    @media (max-width: 600px) { .fieldRow { grid-template-columns: minmax(0, 1fr); } }
  }
}
</style>
