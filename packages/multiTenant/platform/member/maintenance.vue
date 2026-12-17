<template>
  <main class="maintenancePage">
    <section class="maintenanceCard" aria-labelledby="maintenanceTitle">
      <div class="brand">
        <img v-if="logoUrl" class="brandLogo" :class="{ customLogo }" :src="logoUrl" alt="" />
        <span>{{ siteName || "Toonflow" }}</span>
      </div>
      <icon-tool class="maintenanceIcon" :size="44" stroke="1.5" aria-hidden="true" />
      <h1 id="maintenanceTitle">{{ translate("站点维护中") }}</h1>
      <p class="message">{{ message || translate("站点维护中，请稍后再来") }}</p>
      <p v-if="endsAt" class="endsAt">{{ `${translate("预计结束时间")} ${new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(endsAt)}` }}</p>
      <p class="hint">{{ translate("已经开始的生成任务会继续进行，维护结束后可以查看结果。") }}</p>
      <div class="actions">
        <el-button type="primary" @click="reload">{{ translate("刷新") }}</el-button>
        <el-button :loading="loggingOut" @click="logout">{{ translate("退出登录") }}</el-button>
      </div>
    </section>
  </main>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { locale, translate } from "@toonflow/i18n/vue";
import { IconTool } from "@tabler/icons-vue";
import { ElButton } from "element-plus";
import type { UserRequest } from "@toonflow/multi-tenant-scaffold/member/types";
import "element-plus/es/components/button/style/css";

// 创作端维护时成员看到的页面：只有说明、刷新和退出登录，不加载创作应用。
const props = defineProps<{ request: UserRequest; message: string; endsAt?: number; logoUrl?: string; siteName?: string; customLogo?: boolean }>();
const loggingOut = ref(false);

function reload() { window.location.reload(); }
async function logout() {
  if (loggingOut.value) return;
  loggingOut.value = true;
  try { await props.request({ method: "POST", url: "/api/multiTenant/logout" }); }
  finally { window.location.reload(); }
}
</script>

<style lang="scss" scoped>
.maintenancePage {
  display: grid;
  place-items: center;
  min-height: 100vh;
  padding: 24px;
  box-sizing: border-box;
  background: var(--el-bg-color-page);
  color: var(--el-text-color-primary);

  .maintenanceCard {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    width: min(440px, 100%);
    padding: 40px 32px;
    box-sizing: border-box;
    border: 1px solid var(--el-border-color-light);
    border-radius: 16px;
    background: var(--el-bg-color-overlay);
    text-align: center;

    .brand {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 12px;
      color: var(--el-text-color-secondary);
      font-size: 14px;
      font-weight: 600;

      .brandLogo { width: 24px; height: 24px; object-fit: contain; .dark &:not(.customLogo) { filter: invert(1); } }
    }
    .maintenanceIcon { color: var(--el-color-warning); }
    h1 { margin: 0; font-size: 22px; font-weight: 650; }
    .message { margin: 0; color: var(--el-text-color-regular); font-size: 14px; line-height: 1.7; white-space: pre-line; overflow-wrap: anywhere; }
    .endsAt { margin: 0; color: var(--el-color-warning); font-size: 13px; font-weight: 500; }
    .hint { margin: 0; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.6; }
    .actions { display: flex; gap: 12px; margin-top: 12px; .el-button { margin: 0; } }
  }
}
</style>
