<template>
  <div class="adminTabs" role="group" :aria-label="translate('空间管理')">
    <button type="button" :aria-pressed="section === 'accounts'" @click="selectSection('accounts')">{{ translate("账号空间") }}</button>
    <button type="button" :aria-pressed="section === 'default'" @click="selectSection('default')">{{ translate("默认上限") }}</button>
  </div>
  <section v-show="section === 'default'" class="settingSection">
    <el-alert v-if="policyError" :title="policyError" type="error" :closable="false" showIcon />
    <div class="settingCard">
      <defaultStoragePolicy :request="request" @error="policyError = $event" @saved="loadLimits" @sessionExpired="emit('sessionExpired')" />
    </div>
  </section>
  <el-alert v-if="section === 'accounts' && limitsError" :title="limitsError" type="error" :closable="false" showIcon>
    <el-button link type="primary" @click="loadLimits">{{ translate("重新读取上限") }}</el-button>
  </el-alert>
  <accountList v-show="section === 'accounts'" :request="request" :actionsWidth="130" @loaded="accountsLoaded" @sessionExpired="emit('sessionExpired')">
    <template #empty>
      {{ translate("还没有成员账号。可先设置新账号使用的默认上限。") }}
      <el-button type="primary" link @click="selectSection('default')">{{ translate("设置默认上限") }}</el-button>
    </template>
    <template #summary="{ account }">
      <span>{{ translate("空间上限") }} {{ limitText(account.id) }}</span>
      <small v-if="defaultLimit !== undefined">{{ limits[account.id] === undefined ? translate("默认") : translate("单独设置") }}</small>
    </template>
    <template #columns>
      <el-table-column :label="translate('空间上限')" minWidth="120">
        <template #default="{ row }">
          {{ limitText(row.id) }}
          <small v-if="defaultLimit !== undefined" class="limitSource">{{ limits[row.id] === undefined ? translate("默认") : translate("单独设置") }}</small>
        </template>
      </el-table-column>
    </template>
    <template #actions="{ account, disabled }">
      <el-button link type="primary" :disabled="disabled" @click="openStorage(account)">{{ translate("用量与设置") }}</el-button>
    </template>
  </accountList>
  <userStorageDialog v-model="dialogVisible" :request="request" :user="target" @saved="loadLimits" @sessionExpired="emit('sessionExpired')" />
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { onBeforeUnmount, ref, shallowRef } from "vue";
import { ElAlert, ElButton, ElTableColumn } from "element-plus";
import { useAdminSection } from "@toonflow/multi-tenant-scaffold/admin/routes";
import accountList from "@toonflow/multi-tenant-scaffold/admin/accountList";
import type { AdminAccount, AdminRequest, AdminUser } from "@toonflow/multi-tenant-scaffold/admin/types";
import defaultStoragePolicy from "./defaultStoragePolicy.vue";
import userStorageDialog from "./userStorageDialog.vue";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/table-column/style/css";

// 账号列表展示实际生效的上限，单独设置后不再跟随默认上限。
// 账号的搜索、分页和“账号”一列用基座的账号列表骨架，这里只加空间模块自己的一列和一个操作。
const props = defineProps<{ request: AdminRequest }>();
const emit = defineEmits<{ sessionExpired: [] }>();
const { section, selectSection } = useAdminSection(["accounts", "default"]);
const policyError = ref("");
const limitsError = ref("");
const defaultLimit = ref<number>();
// 这一页账号里单独设置过上限的（MB，0 表示不限制）；没有单独设置的账号不在里面，显示“默认”。
const limits = ref<Record<string, number>>({});
const dialogVisible = ref(false);
const target = shallowRef<AdminUser>();
let userIds: string[] = [];
let limitsRequest: AbortController | undefined;

function limitText(id: string) {
  const limit = limits.value[id] ?? defaultLimit.value;
  return limit === undefined ? "—" : limit ? `${limit} MB` : translate("不限制");
}

// 这一列读不到时留空，不影响账号列表。
async function loadLimits() {
  limitsRequest?.abort();
  const request = new AbortController();
  limitsRequest = request;
  limitsError.value = "";
  defaultLimit.value = undefined;
  limits.value = {};
  if (!userIds.length) return;
  try {
    const result = await props.request<{ defaultLimit: number; limits: Record<string, number> }>({
      method: "POST", url: "/api/multiTenant/space/storage/limits", data: { userIds }, signal: request.signal,
    });
    if (request.signal.aborted) return;
    defaultLimit.value = result.defaultLimit;
    limits.value = result.limits;
  } catch (cause) {
    if (request.signal.aborted) return;
    limitsError.value = cause instanceof Error ? cause.message : translate("读取空间上限失败");
    if ((cause as { status?: number } | null)?.status === 401) emit("sessionExpired");
  }
}

function accountsLoaded(accounts: AdminAccount[]) {
  userIds = accounts.map(account => account.id);
  void loadLimits();
}

function openStorage(account: AdminAccount) {
  target.value = { id: account.id, userName: account.userName };
  dialogVisible.value = true;
}

onBeforeUnmount(() => limitsRequest?.abort());
</script>

<style lang="scss" scoped>
.limitSource { margin-inline-start: 6px; color: var(--el-text-color-secondary); }
</style>
