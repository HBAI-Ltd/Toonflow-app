<template>
  <section class="settingCard marketReview">
    <el-form class="toolbar" @submit.prevent="submitSearch">
      <el-select v-model="state" :aria-label="translate('作品状态')" :disabled="busy" @change="submitSearch">
        <el-option v-for="option in stateOptions" :key="option.value" :value="option.value" :label="option.label" />
      </el-select>
      <el-input v-model="search" :disabled="busy" :placeholder="translate('搜索作品标题')" :aria-label="translate('搜索')" :prefixIcon="IconSearch" :maxlength="200" clearable @clear="submitSearch" />
      <el-button nativeType="submit" :disabled="loading">{{ translate("查询") }}</el-button>
      <el-button v-if="appliedSearch || search || state !== 'all'" text :disabled="busy" @click="reset">{{ translate("查看全部") }}</el-button>
      <div class="toolbarEnd">
        <el-button :icon="IconRefresh" :disabled="busy" :loading="loading" @click="refresh">{{ translate("刷新") }}</el-button>
      </div>
    </el-form>
    <el-alert v-if="listError" :title="listError" type="error" :closable="false" showIcon>
      <el-button link type="primary" @click="load">{{ translate("重试") }}</el-button>
    </el-alert>
    <div v-else v-loading="loading" :aria-busy="loading">
      <el-table :data="items" rowKey="id" :emptyText="emptyText">
        <el-table-column :label="translate('作品')" minWidth="260">
          <template #default="{ row }">
            <div class="itemCell">
              <img v-if="row.coverUrl" class="itemCover" :src="adminPath + row.coverUrl" alt="" loading="lazy" />
              <div v-else class="itemCover emptyCover" aria-hidden="true"><icon-movie :size="20" /></div>
              <div class="itemText">
                <strong>{{ row.title }}</strong>

                <span class="itemDescription" :title="row.description">{{ row.description || translate("没有说明") }}</span>
              </div>
            </div>
          </template>
        </el-table-column>
        <el-table-column :label="translate('投稿人')" minWidth="110">
          <template #default="{ row }">{{ row.ownerName }}</template>
        </el-table-column>
        <el-table-column :label="translate('状态')" minWidth="130">
          <template #default="{ row }">
            <el-tag :type="stateTag(row.state)" size="small">{{ stateLabel(row.state) }}</el-tag>
            <p v-if="row.rejectReason" class="rejectReason" :title="row.rejectReason">{{ row.rejectReason }}</p>
          </template>
        </el-table-column>
        <el-table-column :label="translate('更新时间')" minWidth="150">
          <template #default="{ row }"><span class="numberText">{{ formatTime(row.updatedAt) }}</span></template>
        </el-table-column>
        <el-table-column :label="translate('操作')" width="100" fixed="right">
          <template #default="{ row }">
            <el-button type="primary" link :disabled="busy" @click="openWork(row as MarketRow)">{{ row.state === "pending" ? translate("审核作品") : translate("查看详情") }}</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>
    <el-pagination v-if="!listError && total" class="tableFooter" size="small" :currentPage="page" :pageSize="pageSize" :pageSizes="[10, 20, 50]" :total="total" :disabled="loading" :pagerCount="5" layout="total, sizes, prev, pager, next" @update:currentPage="changePage" @update:pageSize="changePageSize" />

    <el-dialog v-model="workVisible" :title="work?.state === 'pending' ? translate('审核作品') : translate('作品详情')" width="min(520px, calc(100vw - 32px))" alignCenter appendToBody :closeOnClickModal="false" :showClose="!reviewing" :closeOnPressEscape="!reviewing">
      <div v-if="work" class="workDetail">
        <strong>{{ work.title }}</strong>
        <span>{{ work.ownerName }} · {{ formatTime(work.updatedAt) }} · {{ stateLabel(work.state) }}</span>
        <img v-if="work.coverUrl" :src="adminPath + work.coverUrl" :alt="work.title" />
        <p v-if="work.description">{{ work.description }}</p>
        <p v-if="work.rejectReason">{{ translate("原因") }} · {{ work.rejectReason }}</p>
        <div class="workActions">
          <el-link v-if="work.videoUrl" :href="adminPath + work.videoUrl" target="_blank" rel="noopener" type="primary">{{ translate("查看视频") }}</el-link>
          <el-link v-if="work.downloadUrl" :href="adminPath + work.downloadUrl" target="_blank" rel="noopener" type="primary">{{ translate("查看文件") }}</el-link>
          <el-button link :disabled="busy" @click="openEdit(work)">{{ translate("编辑作品") }}</el-button>
        </div>
      </div>
      <template #footer>
        <div v-if="work" class="workActions">
          <el-button :disabled="busy" @click="workVisible = false">{{ translate("关闭") }}</el-button>
          <el-button v-if="work.state === 'pending' || work.state === 'approved'" plain type="danger" :disabled="busy" @click="review(work, 'reject')">{{ work.state === "pending" ? translate("驳回") : translate("下架") }}</el-button>
          <el-button v-if="work.state === 'pending' || work.state === 'rejected'" type="primary" :disabled="busy" @click="review(work, 'approve')">{{ work.state === "pending" ? translate("通过并上架") : translate("重新上架") }}</el-button>
        </div>
      </template>
    </el-dialog>

    <el-dialog v-model="editVisible" :title="translate('编辑作品')" width="min(520px, calc(100vw - 32px))" alignCenter appendToBody :closeOnClickModal="false" :showClose="!saving" :closeOnPressEscape="!saving">
      <el-alert v-if="editError" class="editError" :title="editError" type="error" :closable="false" showIcon />
      <el-form id="marketEditForm" labelPosition="top" :disabled="saving" @submit.prevent="saveEdit">
        <el-form-item :label="translate('作品标题')" for="marketEditTitle" required>
          <el-input id="marketEditTitle" v-model="editForm.title" :maxlength="80" />
        </el-form-item>

        <el-form-item :label="translate('作品描述')" for="marketEditDescription">
          <el-input id="marketEditDescription" v-model="editForm.description" type="textarea" :rows="4" resize="none" :maxlength="500" showWordLimit />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button :disabled="saving" @click="editVisible = false">{{ translate("取消") }}</el-button>
        <el-button type="primary" nativeType="submit" form="marketEditForm" :loading="saving">{{ translate("保存") }}</el-button>
      </template>
    </el-dialog>
  </section>
</template>

<script setup lang="ts">
import { locale, translate } from "@toonflow/i18n/vue";
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { IconMovie, IconRefresh, IconSearch } from "@tabler/icons-vue";
import { ElAlert, ElButton, ElDialog, ElForm, ElFormItem, ElInput, ElLink, ElMessage, ElMessageBox, ElPagination, ElOption, ElSelect, ElTable, ElTableColumn, ElTag, vLoading } from "element-plus";
import type { AdminRequest } from "@toonflow/multi-tenant-scaffold/admin/types";
import { adminEntryPath } from "@toonflow/multi-tenant-scaffold/admin/routes";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/dialog/style/css";
import "element-plus/es/components/form/style/css";
import "element-plus/es/components/form-item/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/link/style/css";
import "element-plus/es/components/loading/style/css";
import "element-plus/es/components/message/style/css";
import "element-plus/es/components/message-box/style/css";
import "element-plus/es/components/pagination/style/css";
import "element-plus/es/components/select/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/table/style/css";
import "element-plus/es/components/table-column/style/css";
import "element-plus/es/components/tag/style/css";

type ItemState = "pending" | "approved" | "rejected" | "withdrawn";
// 服务端 /api/multiTenant/market/review/list 的一项：成员投稿的作品。
type MarketRow = {
  id: number; state: ItemState; rejectReason: string; ownerName: string; createdAt: number; updatedAt: number;
  title: string; description: string; coverUrl: string; videoUrl: string; downloadUrl: string;
};
const props = defineProps<{ request: AdminRequest }>();
const adminPath = adminEntryPath();
const emit = defineEmits<{ sessionExpired: [] }>();
const state = ref<ItemState | "all">("pending");
const search = ref("");
const appliedSearch = ref("");
const items = ref<MarketRow[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(20);
const loading = ref(false);
const saving = ref(false);
const reviewing = ref(false);
const listError = ref("");
const work = ref<MarketRow>();
const workVisible = ref(false);
const emptyText = computed(() => loading.value ? translate("正在读取")
  : appliedSearch.value ? translate("没有匹配的作品")
  : state.value === "pending" ? translate("暂无待审核作品")
  : state.value === "all" ? translate("暂无作品") : translate("该状态下暂无作品"));
const editVisible = ref(false);
const editError = ref("");
const editing = ref<MarketRow>();
const editForm = reactive({ title: "", description: "" });
const controller = new AbortController();
const busy = computed(() => loading.value || saving.value || reviewing.value);
const stateOptions = computed(() => [
  { label: translate("待审核"), value: "pending" }, { label: translate("已上架"), value: "approved" },
  { label: translate("已驳回或下架"), value: "rejected" }, { label: translate("已撤回"), value: "withdrawn" }, { label: translate("全部"), value: "all" },
]);

function stateLabel(value: ItemState) { return translate({ pending: "待审核", approved: "已上架", rejected: "已驳回或下架", withdrawn: "已撤回" }[value]); }
function stateTag(value: ItemState) { return ({ pending: "warning", approved: "success", rejected: "danger", withdrawn: "info" } as const)[value]; }

function formatTime(value: number) { return new Intl.DateTimeFormat(locale.value, { dateStyle: "short", timeStyle: "short" }).format(value); }
function errorMessage(cause: unknown, fallback: string) {
  if ((cause as { status?: number } | null)?.status === 401) emit("sessionExpired");
  return cause instanceof Error ? cause.message : fallback;
}

async function load(): Promise<void> {
  loading.value = true;
  listError.value = "";
  try {
    const result = await props.request<{ items: MarketRow[]; total: number }>({
      method: "GET", url: "/api/multiTenant/market/review/list",
      params: { state: state.value, search: appliedSearch.value, page: page.value, pageSize: pageSize.value }, signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    total.value = result.total;
    const last = Math.max(1, Math.ceil(result.total / pageSize.value));
    if (page.value > last) {
      page.value = last;
      await load();
      return;
    }
    items.value = result.items;
  } catch (cause) { if (!controller.signal.aborted) listError.value = errorMessage(cause, translate("读取列表失败")); }
  finally { loading.value = false; }
}
function reset() { search.value = ""; state.value = "all"; submitSearch(); }
function refresh() { if (search.value.trim() !== appliedSearch.value) submitSearch(); else void load(); }
function openWork(row: MarketRow) { work.value = row; workVisible.value = true; }
function submitSearch() { if (busy.value) return; appliedSearch.value = search.value.trim(); page.value = 1; void load(); }
function changePage(value: number) { page.value = value; void load(); }
function changePageSize(value: number) { pageSize.value = value; page.value = 1; void load(); }

// 驳回待审核的投稿、下架已上架的内容都要写原因，投稿人能看到。
async function review(row: MarketRow, action: "approve" | "reject") {
  if (busy.value) return;
  let reason = "";
  if (action === "reject") {
    try {
      const result = await ElMessageBox.prompt(translate("投稿人会看到这个原因"), row.state === "approved" ? translate("下架") : translate("驳回"), {
        confirmButtonText: row.state === "approved" ? translate("确认下架") : translate("确认驳回"), cancelButtonText: translate("取消"), inputType: "textarea", closeOnClickModal: false,
        inputValidator: value => !!value.trim() && value.trim().length <= 500 || translate("请填写不超过 500 字的原因"),
      });
      reason = result.value.trim();
    } catch { return; }
  }
  reviewing.value = true;
  try {
    await props.request({ method: "POST", url: "/api/multiTenant/market/review/decide", data: { id: row.id, expectedUpdatedAt: row.updatedAt, action, reason }, signal: controller.signal });
    if (controller.signal.aborted) return;
    workVisible.value = false;
    ElMessage.success(action === "approve" ? translate("已上架") : row.state === "approved" ? translate("已下架") : translate("已驳回"));
    await load();
  } catch (cause) { if (!controller.signal.aborted) ElMessage.error(errorMessage(cause, translate("操作失败，请重试"))); }
  finally { reviewing.value = false; }
}

function openEdit(row: MarketRow) {
  if (busy.value) return;
  editing.value = row;
  Object.assign(editForm, { title: row.title, description: row.description });
  editError.value = "";
  editVisible.value = true;
}
async function saveEdit() {
  const row = editing.value;
  if (!row || saving.value) return;
  if (!editForm.title.trim()) { editError.value = translate("请填写作品标题"); return; }
  saving.value = true;
  editError.value = "";
  try {
    await props.request({ method: "POST", url: "/api/multiTenant/market/review/edit", signal: controller.signal, data: {
      id: row.id, expectedUpdatedAt: row.updatedAt, title: editForm.title.trim(), description: editForm.description.trim(),
    } });
    if (controller.signal.aborted) return;
    editVisible.value = false;
    workVisible.value = false;
    ElMessage.success(translate("已保存"));
    await load();
  } catch (cause) { if (!controller.signal.aborted) editError.value = errorMessage(cause, translate("保存失败，请重试")); }
  finally { saving.value = false; }
}

onMounted(load);
onBeforeUnmount(() => controller.abort());
</script>

<style lang="scss" scoped>
.marketReview {
  .itemCell {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;

    .itemCover { flex-shrink: 0; width: 64px; height: 40px; border-radius: 6px; object-fit: cover; background: var(--el-fill-color-light); }
    .emptyCover { display: grid; place-items: center; color: var(--el-text-color-placeholder); }
    .itemText {
      display: grid;
      gap: 2px;
      min-width: 0;
      line-height: 1.5;

      strong { overflow: hidden; color: var(--el-text-color-primary); font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
      .itemDescription { overflow: hidden; color: var(--el-text-color-secondary); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
    }
  }
  .rejectReason { margin: 4px 0 0; overflow: hidden; color: var(--el-text-color-secondary); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
}
.workDetail {
  display: grid;
  gap: 12px;
  overflow-wrap: anywhere;
  strong { font-size: 16px; color: var(--el-text-color-primary); }
  span { color: var(--el-text-color-secondary); font-size: 12px; }
  p { margin: 0; white-space: pre-wrap; }
  img { width: 100%; max-height: 28vh; object-fit: contain; border-radius: 6px; }
  .workActions { justify-content: flex-start; }
}
.workActions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  .el-button { margin: 0; }
}
.editError { margin-bottom: 12px; }
</style>
