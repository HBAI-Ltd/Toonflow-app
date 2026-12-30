<template>
  <article class="adminPage teamsPage">
    <p class="pageDescription">{{ translate("模型费用从队长余额扣除。点击成员人数，查看每位成员的累计消费和限额。") }}</p>
    <section class="settingCard">
      <form class="toolbar" @submit.prevent="search">
        <el-input v-model="keyword" :prefixIcon="IconSearch" :placeholder="translate('搜索团队名称或队长')"
          :aria-label="translate('搜索团队')" :maxlength="80" :disabled="loading" clearable @clear="search" />
        <el-button nativeType="submit" :disabled="loading">{{ translate("查询") }}</el-button>
        <el-button v-if="keyword || filtered" :disabled="loading" @click="reset">{{ translate("重置") }}</el-button>
        <el-button class="toolbarEnd" :icon="IconRefresh" :aria-label="translate('刷新列表')" :title="translate('刷新列表')" :loading="loading" @click="load(page)" />
      </form>
      <el-alert v-if="error" :title="error" type="error" :closable="false" showIcon>
        <el-button link type="primary" @click="load(page)">{{ translate("重试") }}</el-button>
      </el-alert>
      <el-table v-else v-loading="loading" :data="teams" rowKey="id">
        <template #empty>
          <template v-if="!loading">
            <template v-if="filtered">
              {{ translate("没有符合条件的团队") }}
              <el-button link type="primary" @click="reset">{{ translate("清空筛选") }}</el-button>
            </template>
            <span v-else>{{ translate("暂无团队。成员可从首页侧栏进入“团队”创建。") }}</span>
          </template>
        </template>
        <el-table-column :label="translate('团队')" minWidth="156">
          <template #default="{ row }">
            <strong class="teamName">{{ row.name }}</strong>
          </template>
        </el-table-column>
        <el-table-column :label="translate('队长')" prop="ownerName" minWidth="124" />
        <el-table-column :label="translate('团队成员')" minWidth="110">
          <template #default="{ row }">
            <span v-if="row.disbanded">{{ translate("已解散") }}</span>
            <el-button v-else-if="row.memberCount" link type="primary" @click="showMembers(row as TeamItem)">
              {{ t`${row.memberCount} 人` }}<icon-chevron-right :size="14" aria-hidden="true" />
            </el-button>
            <span v-else>{{ translate("暂无成员") }}</span>
          </template>
        </el-table-column>
        <el-table-column :label="translate('创建时间')" minWidth="160">
          <template #default="{ row }">{{ time(row.createdAt) }}</template>
        </el-table-column>
      </el-table>
      <el-pagination v-if="total" class="tableFooter" size="small" :currentPage="page" :pageSize="pageSize" :total="total"
        :disabled="loading" :pagerCount="5" layout="total, prev, pager, next" @currentChange="load" />
    </section>
    <el-dialog v-model="visible" :title="t`${selected?.name ?? ''} · 成员用量`" width="min(620px, 92vw)" destroyOnClose @close="close">
      <p v-if="unit" class="memberNote">{{ t`单位为 ${unit}。进行中任务的预占也计入限额。` }}</p>
      <el-alert v-if="memberError" :title="memberError" type="error" :closable="false" showIcon>
        <el-button link type="primary" @click="visible = false; load(page)">{{ translate("返回并刷新团队列表") }}</el-button>
      </el-alert>
      <el-table v-else v-loading="loadingMembers" :data="members" rowKey="userId" :emptyText="translate('暂无成员')"
        maxHeight="45vh">
        <el-table-column :label="translate('成员账号')" prop="userName" minWidth="124" />
        <el-table-column :label="translate('累计消费')" align="right" minWidth="110">
          <template #default="{ row }">{{ formatCredits(row.spentMicros) }}</template>
        </el-table-column>
        <el-table-column :label="translate('预占')" align="right" minWidth="96">
          <template #default="{ row }">{{ formatCredits(row.reservedMicros) }}</template>
        </el-table-column>
        <el-table-column :label="translate('累计限额')" align="right" minWidth="110">
          <template #default="{ row }">{{ row.limitMicros === null ? translate("不限额") : formatCredits(row.limitMicros) }}</template>
        </el-table-column>
      </el-table>
      <el-pagination v-if="!memberError && memberTotal > pageSize" class="tableFooter" size="small" :currentPage="memberPage" :pageSize="pageSize"
        :total="memberTotal" :disabled="loadingMembers" :pagerCount="5" layout="total, prev, pager, next" @currentChange="loadMembers" />
    </el-dialog>
  </article>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { IconChevronRight, IconRefresh, IconSearch } from "@tabler/icons-vue";
import { locale, t, translate } from "@toonflow/i18n/vue";
import { ElAlert, ElButton, ElDialog, ElInput, ElPagination, ElTable, ElTableColumn, vLoading } from "element-plus";
import type { AdminRequest } from "@toonflow/multi-tenant-scaffold/admin/types";
import { formatCredits, type TeamItem, type TeamMember, type TeamPage } from "./contract";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/dialog/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/loading/style/css";
import "element-plus/es/components/pagination/style/css";
import "element-plus/es/components/table/style/css";
import "element-plus/es/components/table-column/style/css";

const props = defineProps<{ request: AdminRequest }>();
const emit = defineEmits<{ sessionExpired: [] }>();
const pageSize = 20;
const keyword = ref("");
const applied = ref("");
const filtered = computed(() => !!applied.value);
const page = ref(1);
const total = ref(0);
const teams = ref<TeamItem[]>([]);
const loading = ref(false);
const error = ref("");
const selected = ref<TeamItem>();
const visible = ref(false);
const memberPage = ref(1);
const memberTotal = ref(0);
const members = ref<TeamMember[]>([]);
const unit = ref("");
const loadingMembers = ref(false);
const memberError = ref("");
const controller = new AbortController();
let detail: AbortController | undefined;

function time(value: number) {
  return new Date(value).toLocaleString(locale.value, { dateStyle: "short", timeStyle: "short" });
}
function message(cause: unknown) {
  if ((cause as { status?: number })?.status === 401) emit("sessionExpired");
  return cause instanceof Error ? cause.message : translate("读取失败，请刷新重试");
}
function search() {
  applied.value = keyword.value.trim();
  void load(1);
}
function reset() {
  keyword.value = "";
  search();
}
async function load(target: number) {
  if (loading.value) return;
  loading.value = true;
  page.value = target;
  error.value = "";
  try {
    const result = await props.request<TeamPage<TeamItem>>({
      method: "GET", url: "/api/multiTenant/team/admin", signal: controller.signal,
      params: { page: target, pageSize, search: applied.value },
    });
    if (controller.signal.aborted) return;
    const lastPage = Math.max(1, Math.ceil(result.total / pageSize));
    if (result.page > lastPage) {
      loading.value = false;
      await load(lastPage);
      return;
    }
    page.value = result.page;
    total.value = result.total;
    teams.value = result.items;
  } catch (cause) {
    if (controller.signal.aborted) return;
    teams.value = [];
    total.value = 0;
    error.value = message(cause);
  } finally { loading.value = false; }
}
function showMembers(team: TeamItem) {
  selected.value = team;
  visible.value = true;
  memberPage.value = 1;
  memberTotal.value = team.memberCount;
  void loadMembers(1);
}
async function loadMembers(target: number) {
  const team = selected.value;
  if (!team || loadingMembers.value) return;
  const { signal } = detail = new AbortController();
  loadingMembers.value = true;
  memberError.value = "";
  try {
    const result = await props.request<TeamPage<TeamMember> & { unit: string }>({
      method: "GET", url: "/api/multiTenant/team/adminMembers", signal,
      params: { teamId: team.id, revision: team.revision, page: target, pageSize },
    });
    if (signal.aborted) return;
    members.value = result.items;
    unit.value = result.unit;
    memberPage.value = result.page;
    memberTotal.value = result.total;
  } catch (cause) {
    if (!signal.aborted) memberError.value = message(cause);
  } finally { if (!signal.aborted) loadingMembers.value = false; }
}
function close() {
  detail?.abort();
  selected.value = undefined;
  members.value = [];
  unit.value = "";
  loadingMembers.value = false;
}
onMounted(() => void load(1));
onBeforeUnmount(() => {
  controller.abort();
  close();
});
</script>

<style lang="scss" scoped>
.teamsPage {
  .settingCard {
    .toolbar :deep(.el-input) { width: min(252px, 100%); }
    .teamName { overflow-wrap: anywhere; font-weight: 600; color: var(--el-text-color-primary); }
  }
}
.memberNote { margin: 0 0 12px; color: var(--el-text-color-secondary); font-size: 13px; }
</style>
