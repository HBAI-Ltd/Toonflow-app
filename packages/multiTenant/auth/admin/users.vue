<template>
  <article class="adminPage usersPage">
    <div v-if="!setupStep && section === 'list'" class="pageActions inlineActions">
      <el-button size="small" type="primary" :icon="IconPlus" :disabled="mutationBusy" @click="openCreate">{{ translate("新增账号") }}</el-button>
    </div>
    <div v-if="!setupStep" class="adminTabs" role="group" :aria-label="translate('用户管理')">
      <button type="button" :aria-pressed="section === 'list'" @click="selectSection('list')">{{ translate("账号列表") }}</button>
      <button id="adminRegistrationTab" type="button" :aria-pressed="section === 'registration'" @click="selectSection('registration')">{{ translate("注册设置") }}</button>
    </div>
    <section v-show="setupStep || section === 'registration'" class="settingSection" :aria-labelledby="setupStep ? undefined : 'adminRegistrationTab'">
      <el-alert v-if="!setupStep && policyError" :title="policyError" type="error" :closable="false" showIcon />
      <div :class="{ settingCard: !inSetupFlow }">
        <registrationPolicy ref="policy" :request="request" :inSetupFlow="inSetupFlow" :disabled="!!setupStep && (mutationBusy || checkingMembers)" @error="policyError = $event" @sessionExpired="emit('sessionExpired')" />
        <div v-if="closedForSetup" class="settingRow" :aria-busy="checkingMembers">
          <div class="settingInfo">
            <span class="rowTitle">{{ translate("成员账号") }}</span>
            <p v-if="hasMember" class="description">{{ translate("已有可登录的成员账号。") }}</p>
          </div>
          <el-button v-if="memberError" :disabled="mutationBusy || policy?.busy" @click="loadMembers">{{ translate("重新读取") }}</el-button>
          <el-button v-else :icon="IconPlus" :loading="checkingMembers" :disabled="mutationBusy || policy?.busy" @click="openCreate">{{ translate("新增账号") }}</el-button>
        </div>
      </div>
    </section>
    <el-alert v-if="section === 'list' && listError" :title="listError" type="error" :closable="false" showIcon />
    <accountList v-if="!setupStep" v-show="section === 'list'" ref="list" @resetFilters="status = 'all'" :request="request" :disabled="mutationBusy" :status="status" :actionsWidth="170" @sessionExpired="emit('sessionExpired')">
      <template #empty>
        {{ translate("还没有成员。可直接新增账号，或允许成员自行注册。") }}
        <el-button type="primary" link @click="selectSection('registration')">{{ translate("查看注册设置") }}</el-button>
      </template>
      <template #summary="{ account }">
        <el-tag :type="account.disabled ? 'info' : 'success'" size="small">{{ account.disabled ? translate("已禁用") : translate("已启用") }}</el-tag>
        <span>{{ translate("创建时间") }} {{ formatTime(account.createdAt) }}</span>
        <span>{{ translate("最近登录") }} {{ formatTime(account.lastLoginAt) }}</span>
      </template>
      <template #filters>
        <el-select id="adminUsersStatus" v-model="status" :aria-label="translate('状态')">
          <el-option value="all" :label="translate('全部状态')" />
          <el-option value="enabled" :label="translate('已启用')" />
          <el-option value="disabled" :label="translate('已禁用')" />
        </el-select>
      </template>
      <template #columns>
        <el-table-column :label="translate('状态')" width="100">
          <template #default="{ row }"><el-tag :type="row.disabled ? 'info' : 'success'" size="small">{{ row.disabled ? translate("已禁用") : translate("已启用") }}</el-tag></template>
        </el-table-column>
        <el-table-column :label="translate('创建时间')" minWidth="150">
          <template #default="{ row }"><span class="timeText">{{ formatTime(row.createdAt) }}</span></template>
        </el-table-column>
        <el-table-column :label="translate('最近登录')" minWidth="150">
          <template #default="{ row }"><span class="timeText">{{ formatTime(row.lastLoginAt) }}</span></template>
        </el-table-column>
      </template>
      <template #actions="{ account, disabled }">
        <el-button link type="primary" :disabled="disabled" @click="openPassword(account)">{{ translate("重置密码") }}</el-button>
        <el-button link :type="account.disabled ? 'primary' : 'danger'" :loading="stateTargetId === account.id" :disabled="disabled" @click="changeState(account)">{{ account.disabled ? translate("启用") : translate("禁用") }}</el-button>
      </template>
    </accountList>

    <el-dialog v-model="formVisible" :title="formTarget ? translate('重置密码') : translate('新增账号')" width="min(480px, calc(100vw - 32px))" alignCenter appendToBody destroyOnClose :closeOnClickModal="!formSaving" :closeOnPressEscape="!formSaving" :showClose="!formSaving" @opened="(formTarget ? passwordInput : userNameInput)?.focus()" @closed="!formVisible && clearForm()">
      <div class="formContent">
        <div v-if="formTarget" class="targetIdentity">
          <span>{{ translate("账号") }}</span>
          <strong>{{ formTarget.userName }}</strong>
          <p class="resetDescription">{{ translate("重置密码后，该账号需要重新登录。") }}</p>
        </div>
        <el-form id="adminUserForm" class="userForm" labelPosition="top" :disabled="formSaving" @submit.prevent="saveForm">
          <el-form-item v-if="!formTarget" :label="translate('账号')" for="adminNewUserName" :error="userNameError" required>
            <el-input id="adminNewUserName" ref="userNameInput" v-model="formUserName" :placeholder="translate('1 到 64 个字符，不能包含空格')" autocomplete="off" :maxlength="64" />
          </el-form-item>
          <el-form-item :label="translate('密码')" for="adminNewUserPassword" :error="passwordError" required>
            <el-input id="adminNewUserPassword" ref="passwordInput" v-model="formPassword" :placeholder="translate('8 到 128 个字符')" type="password" showPassword autocomplete="new-password" :minlength="8" :maxlength="128" />
          </el-form-item>
          <el-form-item :label="translate('确认密码')" for="adminNewUserPasswordConfirm" :error="confirmationError" required>
            <el-input id="adminNewUserPasswordConfirm" ref="confirmationInput" v-model="passwordConfirm" type="password" showPassword autocomplete="new-password" :minlength="8" :maxlength="128" />
          </el-form-item>
        </el-form>
        <el-alert v-if="formError" :title="formError" type="error" :closable="false" showIcon />
      </div>
      <template #footer>
        <el-button :disabled="formSaving" @click="formVisible = false">{{ translate("取消") }}</el-button>
        <el-button type="primary" nativeType="submit" form="adminUserForm" :loading="formSaving" :disabled="formSaving">{{ formTarget ? translate("重置密码") : translate("创建账号") }}</el-button>
      </template>
    </el-dialog>

  </article>
</template>

<script setup lang="ts">
import { locale, t, translate } from "@toonflow/i18n/vue";
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { IconPlus } from "@tabler/icons-vue";
import { ElAlert, ElButton, ElDialog, ElForm, ElFormItem, ElInput, ElMessage, ElMessageBox, ElOption, ElSelect, ElTableColumn, ElTag, type InputInstance } from "element-plus";
import { useAdminSection } from "@toonflow/multi-tenant-scaffold/admin/routes";
import accountList from "@toonflow/multi-tenant-scaffold/admin/accountList";
import type { AdminAccount, AdminRequest, AdminSetupStatus, AdminUser } from "@toonflow/multi-tenant-scaffold/admin/types";
import registrationPolicy from "./registrationPolicy.vue";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/dialog/style/css";
import "element-plus/es/components/form/style/css";
import "element-plus/es/components/form-item/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/message/style/css";
import "element-plus/es/components/message-box/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/select/style/css";
import "element-plus/es/components/table-column/style/css";
import "element-plus/es/components/tag/style/css";

// 用户管理：是否允许注册、新增账号、重置密码、启用或禁用。账号的搜索、分页和“账号”一列用基座的账号列表骨架。
// 空间上限、余额等按账号做的事不在这一页，在各自模块的页面里。
type UserStatus = "all" | "enabled" | "disabled";
const props = defineProps<{ enabled: boolean; saving: boolean; creationUrl: string; request: AdminRequest; setupStep?: string; inSetupFlow?: boolean }>();
const emit = defineEmits<{ openCreation: []; sessionExpired: [] }>();
const list = ref<InstanceType<typeof accountList>>();
const { section, selectSection } = useAdminSection(["list", "registration"] as const);
const policy = ref<InstanceType<typeof registrationPolicy>>();
const policyError = ref("");
const status = ref<UserStatus>("all");
const listError = ref("");
const formVisible = ref(false);
const formTarget = shallowRef<AdminUser | null>(null);
const formUserName = ref("");
const formPassword = ref("");
const passwordConfirm = ref("");
const formSaving = ref(false);
const userNameError = ref("");
const passwordError = ref("");
const confirmationError = ref("");
const formError = ref("");
const stateTargetId = ref<string | null>(null);
const mutationBusy = computed(() => props.saving || formSaving.value || stateTargetId.value !== null);
const userNameInput = ref<InputInstance>();
const passwordInput = ref<InputInstance>();
const confirmationInput = ref<InputInstance>();
const timeFormat = computed(() => new Intl.DateTimeFormat(locale.value, {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
}));
let mutationRequest: AbortController | undefined;
let confirmingState = false;
let disposed = false;

const closedForSetup = computed(() => !!props.setupStep && policy.value?.registrationEnabled === false);
const hasMember = ref(false);
const checkingMembers = ref(false);
const memberError = ref("");
const setupStatus = computed<AdminSetupStatus>(() => {
  const busy = !policy.value || policy.value.busy || checkingMembers.value || formSaving.value;
  const missingMember = !busy && closedForSetup.value && !hasMember.value;
  const message = policyError.value || (missingMember ? memberError.value || translate("请新增一个成员账号，或允许成员自行注册。") : "");
  return { busy, dirty: formVisible.value, message };
});
defineExpose({ setupStatus });

// 关闭注册时只需确认是否有可登录的成员，不加载整张账号表。
async function loadMembers() {
  if (checkingMembers.value || disposed) return;
  const request = new AbortController();
  mutationRequest = request;
  checkingMembers.value = true;
  memberError.value = "";
  hasMember.value = false;
  try {
    const result = await props.request<{ total: number }>({
      method: "GET", url: "/api/multiTenant/accounts/list", params: { status: "enabled", pageSize: 1 }, signal: request.signal,
    });
    if (!disposed) hasMember.value = result.total > 0;
  } catch (cause) {
    if (!disposed) memberError.value = errorMessage(cause, translate("读取用户列表失败"));
  } finally {
    if (mutationRequest === request) mutationRequest = undefined;
    checkingMembers.value = false;
  }
}
watch(closedForSetup, closed => { if (closed) void loadMembers(); });

watch([formUserName, formPassword, passwordConfirm], () => {
  userNameError.value = "";
  passwordError.value = "";
  confirmationError.value = "";
  formError.value = "";
});

function formatTime(value: number) {
  const date = new Date(value);
  return value > 0 && Number.isFinite(date.getTime()) ? timeFormat.value.format(date) : translate("未记录");
}

function errorMessage(cause: unknown, fallback: string) {
  if ((cause as { status?: number } | null)?.status === 401) emit("sessionExpired");
  return cause instanceof Error ? cause.message : fallback;
}

function clearForm() {
  formTarget.value = null;
  formUserName.value = "";
  formPassword.value = "";
  passwordConfirm.value = "";
  userNameError.value = "";
  passwordError.value = "";
  confirmationError.value = "";
  formError.value = "";
}

function openCreate() {
  if (mutationBusy.value) return;
  clearForm();
  formVisible.value = true;
}

function openPassword(user: AdminAccount) {
  if (mutationBusy.value) return;
  clearForm();
  formTarget.value = { id: user.id, userName: user.userName };
  formVisible.value = true;
}

async function saveForm() {
  if (!formVisible.value || mutationBusy.value) return;
  const target = formTarget.value ? { ...formTarget.value } : null;
  const name = formUserName.value.trim().normalize("NFKC");
  if (!target && (!name || name.length > 64 || name.toLowerCase().length > 64)) {
    userNameError.value = translate("账号长度应为 1 到 64 个字符");
    userNameInput.value?.focus();
    return;
  }
  if (!target && /[\s\u0000-\u001f\u007f]/.test(name)) {
    userNameError.value = translate("账号不能包含空白或控制字符");
    userNameInput.value?.focus();
    return;
  }
  if (formPassword.value.length < 8 || formPassword.value.length > 128) {
    passwordError.value = translate("密码长度应为 8 到 128 个字符");
    passwordInput.value?.focus();
    return;
  }
  if (formPassword.value !== passwordConfirm.value) {
    confirmationError.value = translate("两次输入的密码不一致");
    confirmationInput.value?.focus();
    return;
  }
  const request = new AbortController();
  mutationRequest = request;
  formSaving.value = true;
  formError.value = "";
  try {
    await props.request({
      method: target ? "PUT" : "POST", url: target ? "/api/multiTenant/auth/users/password" : "/api/multiTenant/auth/users/create",
      data: target ? { id: target.id, password: formPassword.value } : { userName: name, password: formPassword.value }, signal: request.signal,
    });
    if (disposed || request.signal.aborted) return;
    ElMessage.success(target ? translate("密码已重置") : translate("账号已创建"));
    formVisible.value = false;
    formPassword.value = "";
    passwordConfirm.value = "";
    if (props.setupStep) {
      hasMember.value = true;
      return;
    }
    // 新增后回到第一页、清掉筛选，让新账号出现在列表里；状态筛选变了的话骨架会自己重新读取。
    if (target) await list.value?.reload();
    else if (status.value === "all") await list.value?.reset();
    else list.value?.clearFilters();
  } catch (cause) {
    if (!disposed && !request.signal.aborted) formError.value = errorMessage(cause, translate("账号操作失败，请重试"));
  } finally {
    if (mutationRequest === request) { mutationRequest = undefined; formSaving.value = false; }
  }
}

async function changeState(user: AdminAccount) {
  if (mutationBusy.value) return;
  const target = { id: user.id, userName: user.userName, disabled: !user.disabled };
  const request = new AbortController();
  mutationRequest = request;
  stateTargetId.value = target.id;
  confirmingState = true;
  listError.value = "";
  try {
    await ElMessageBox.confirm(target.disabled ? t`禁用账号“${target.userName}”后，该用户将无法登录。确定禁用？` : t`确定启用账号“${target.userName}”？`, target.disabled ? translate("禁用") : translate("启用"), {
      type: "warning", confirmButtonText: target.disabled ? translate("禁用账号") : translate("启用账号"), cancelButtonText: translate("取消"), closeOnClickModal: false,
    });
    confirmingState = false;
    if (disposed || request.signal.aborted) return;
    await props.request({ method: "PUT", url: "/api/multiTenant/auth/users/state", data: { id: target.id, disabled: target.disabled }, signal: request.signal });
    if (disposed || request.signal.aborted) return;
    ElMessage.success(target.disabled ? translate("账号已禁用") : translate("账号已启用"));
    await list.value?.reload();
  } catch (cause) {
    if (!disposed && !request.signal.aborted && cause !== "cancel" && cause !== "close") listError.value = errorMessage(cause, translate("账号操作失败，请重试"));
  } finally {
    confirmingState = false;
    if (mutationRequest === request) { mutationRequest = undefined; stateTargetId.value = null; }
  }
}

onBeforeUnmount(() => {
  disposed = true;
  mutationRequest?.abort();
  if (confirmingState) ElMessageBox.close();
  formPassword.value = "";
  passwordConfirm.value = "";
});
</script>

<style lang="scss" scoped>
.usersPage {
  .timeText { font-variant-numeric: tabular-nums; }
}
.formContent {
  display: grid;
  gap: 16px;
  max-height: calc(100dvh - 220px);
  overflow-y: auto;

  .targetIdentity {
    display: grid;
    gap: 4px;

    span { color: var(--el-text-color-secondary); font-size: 12px; }
    strong { font-size: 14px; overflow-wrap: anywhere; }
    .resetDescription { margin: 2px 0 0; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
  }
  .userForm :deep(.el-form-item__error) { position: static; padding-top: 4px; line-height: 1.5; overflow-wrap: anywhere; }
}
</style>
