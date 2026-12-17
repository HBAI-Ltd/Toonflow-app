<template>
  <div class="account">
    <section class="profileCard" :aria-label="translate('当前账号')">
      <span class="profileIcon" aria-hidden="true">{{ Array.from(userName.trim())[0]?.toUpperCase() }}</span>
      <div class="profileInfo">
        <h3>{{ userName }}</h3>
        <p>{{ role === "admin" ? translate("管理员") : translate("成员") }}</p>
      </div>
      <div class="profileActions">
        <slot name="actions" />
        <el-button text :icon="IconLock" :disabled="busy" @click="passwordVisible = true">{{ translate("修改密码") }}</el-button>
        <el-button class="logoutButton" text type="danger" :icon="IconLogout" :loading="busy" :disabled="busy" @click="logout">{{ translate("退出登录") }}</el-button>
      </div>
    </section>
    <el-alert v-if="requestError" class="requestError" :title="requestError" type="error" :closable="false" showIcon />

    <component :is="section.component" v-for="section in sections" :key="section.key" :request="request" :userName="userName" :role="role" :busy="busy" :visible="visible" />

    <passwordDialog v-model="passwordVisible" :request="request" />
  </div>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { computed, onBeforeUnmount, ref } from "vue";
import { IconLock, IconLogout } from "@tabler/icons-vue";
import { ElAlert, ElButton } from "element-plus";
import type { UserModule, UserRequest } from "./types";
import passwordDialog from "./passwordDialog.vue";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";

// 成员的账号页外壳：账号卡片（修改密码、退出登录）是基座的，下面的区块由宿主交来的模块清单里各模块登记，这一页不认识它们各是什么。
const props = defineProps<{ request: UserRequest; userName: string; role?: "admin" | "user"; visible: boolean; modules: UserModule[] }>();
const emit = defineEmits<{ loggedOut: [] }>();
// 一个模块退出时保留其他区块的组件实例和表单状态。
const sections = computed(() => props.modules.flatMap(module =>
  (module.accountSections ?? []).map((component, index) => ({ key: module.name + ":" + index, component }))));
const busy = ref(false);
const requestError = ref("");
const passwordVisible = ref(false);
const controller = new AbortController();

async function logout() {
  if (busy.value) return;
  busy.value = true;
  requestError.value = "";
  try {
    await props.request({ method: "POST", url: "/api/multiTenant/logout", signal: controller.signal });
    emit("loggedOut");
  } catch (cause) {
    if (!controller.signal.aborted) requestError.value = cause instanceof Error ? cause.message : translate("退出登录失败，请重试");
  } finally { busy.value = false; }
}

onBeforeUnmount(() => controller.abort());
</script>

<style lang="scss" scoped>
// 版式与单机版“账号与余额”一致：账号卡片在上，各模块的区块在下。
.account {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  container-type: inline-size;
  gap: 16px;
  min-width: 0;
  padding: 0 4px 24px;

  .profileCard {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 14px;
    padding: 18px;
    border: 1px solid var(--el-border-color-light);
    border-radius: var(--ui-radius-large, 12px);
    background: var(--el-fill-color-extra-light);

    .profileIcon {
      display: grid;
      place-items: center;
      flex-shrink: 0;
      width: 48px;
      height: 48px;
      border-radius: var(--ui-radius, 8px);
      background: var(--el-color-primary-light-9);
      color: var(--el-color-primary);
      font-size: 20px;
      font-weight: 600;
    }
    .profileInfo {
      flex: 1 1 100px;
      min-width: 0;

      h3 { margin: 0; color: var(--el-text-color-primary); font-size: 14px; font-weight: 600; overflow-wrap: anywhere; }
      p { margin: 6px 0 0; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.5; }
    }
    .profileActions {
      display: flex;
      max-width: 100%;
      flex-wrap: wrap;
      justify-content: flex-end;
      margin-inline-start: auto;

      :deep(.el-button) { margin-left: 0; }
    }
  }
  .requestError :deep(.el-alert__title) { line-height: 1.5; overflow-wrap: anywhere; }

  @container (max-width: 520px) {
    .profileCard {
      padding: 12px;
      gap: 10px;

      .profileActions {
        flex-basis: 100%;
        gap: 4px;

        :deep(.el-button) {
          flex: 1 1 auto;
          padding-inline: 5px;
          min-height: 36px;
          height: auto;
          white-space: normal;
          line-height: 1.4;
          overflow-wrap: anywhere;
        }
      }
    }
  }
}
</style>
