<template>
  <article class="adminPage accountBalancePage">
    <p class="pageDescription">{{ translate("可用余额已扣除预占金额。打开账户可查看账目、增加余额或处理预占。") }}</p>
    <el-alert v-if="balanceError" type="error" :title="balanceError" :closable="false" showIcon>
      <el-button type="primary" link @click="loadBalances">{{ translate("重试") }}</el-button>
    </el-alert>
    <accountList :request="request" :actionsWidth="110" @loaded="accountsLoaded" @sessionExpired="emit('sessionExpired')">
      <template #summary="{ account }">
        <strong>{{ translate("可用余额") }} {{ balances[account.id]?.available ?? fallback }} {{ billingUnit }}</strong>
        <span>{{ translate("余额") }} {{ balances[account.id]?.balance ?? fallback }}</span>
        <span>{{ translate("已预占") }} {{ balances[account.id]?.reserved ?? fallback }}</span>
      </template>
      <template #columns>
        <el-table-column :label="translate('可用余额') + ' · ' + billingUnit" minWidth="150" align="right">
          <template #default="{ row }"><strong class="moneyText">{{ balances[row.id]?.available ?? fallback }}</strong></template>
        </el-table-column>
        <el-table-column :label="`${translate('余额')} · ${billingUnit}`" minWidth="130" align="right">
          <template #default="{ row }"><span class="moneyText">{{ balances[row.id]?.balance ?? fallback }}</span></template>
        </el-table-column>
        <el-table-column :label="translate('已预占')" minWidth="110" align="right">
          <template #default="{ row }"><span class="moneyText">{{ balances[row.id]?.reserved ?? fallback }}</span></template>
        </el-table-column>
      </template>
      <template #actions="{ account, disabled }">
        <el-button link type="primary" :disabled="disabled" @click="openBalance(account)">{{ translate("查看账目") }}</el-button>
      </template>
    </accountList>
    <userBalanceDialog v-model="dialogVisible" :request="request" :user="target" @saved="loadBalances" @sessionExpired="emit('sessionExpired')" />
  </article>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { computed, onBeforeUnmount, ref, shallowRef } from "vue";
import { ElAlert, ElButton, ElTableColumn } from "element-plus";
import accountList from "@toonflow/multi-tenant-scaffold/admin/accountList";
import type { AdminAccount, AdminRequest, AdminUser } from "@toonflow/multi-tenant-scaffold/admin/types";
import type { BillingWallet } from "../config";
import { billingUnit } from "../unit";
import userBalanceDialog from "./userBalanceDialog.vue";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/table-column/style/css";

// 账户余额：每个成员的余额、已预占与可用余额；点“查看账目”看最近账目、增加余额、释放仍在预占的请求。
// 账号的搜索、分页和“账号”一列用基座的账号列表骨架，这里只加账务自己的列和一个操作。
const props = defineProps<{ request: AdminRequest; enabled: boolean; saving: boolean; creationUrl: string }>();
const emit = defineEmits<{ sessionExpired: [] }>();
const balances = ref<Record<string, BillingWallet>>({});
const dialogVisible = ref(false);
const target = shallowRef<AdminUser>();
let userIds: string[] = [];
let balancesRequest: AbortController | undefined;

const balanceError = ref("");
const loadingBalances = ref(false);
const fallback = computed(() => loadingBalances.value ? "…" : "—");

// 账务读取失败时保留账号和单人明细入口，避免将未知余额显示成零。
async function loadBalances() {
  balancesRequest?.abort();
  const request = new AbortController();
  balancesRequest = request;
  balanceError.value = "";
  balances.value = {};
  loadingBalances.value = userIds.length > 0;
  if (!userIds.length) return;
  try {
    const result = await props.request<Record<string, BillingWallet>>({
      method: "POST", url: "/api/multiTenant/billing/balances", data: { userIds }, signal: request.signal,
    });
    if (!request.signal.aborted) balances.value = result;
  } catch (cause) {
    if (request.signal.aborted) return;
    if ((cause as { status?: number } | null)?.status === 401) emit("sessionExpired");
    else balanceError.value = translate("余额读取失败，可以重试或单独查看账目。");
  } finally {
    if (!request.signal.aborted) loadingBalances.value = false;
  }
}

function accountsLoaded(accounts: AdminAccount[]) {
  userIds = accounts.map(account => account.id);
  void loadBalances();
}

function openBalance(account: AdminAccount) {
  target.value = { id: account.id, userName: account.userName };
  dialogVisible.value = true;
}

onBeforeUnmount(() => balancesRequest?.abort());
</script>

<style lang="scss" scoped>
.accountBalancePage {
  .moneyText { font-variant-numeric: tabular-nums; }
}
</style>
