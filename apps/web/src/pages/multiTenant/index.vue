<template>
  <div class="multiTenantPage">
    <component :is="adminShell" v-if="adminShell" :modules="installedAdminModules" :request="http" :setupLayout="helloLayout"
      :logoUrl="brandLogo" :siteName="site.name" :customLogo="customLogo" :creationUrl="creationUrl" :accountName="currentUser?.userName"
      :loggedOutSinceLoad="loggedOutSinceLoad" @authenticated="reload" @loggedOut="reload" @changePassword="passwordVisible = true" @siteChanged="applySite">
      <template #sidebarSupport="{ compact }">
        <businessContact sidebar :compact="compact" />
      </template>
      <template #setupSupport>
        <businessContact class="settingsContact" support />
      </template>
    </component>
    <moduleUnavailable v-else />
    <component :is="passwordDialog" v-if="passwordDialog" v-model="passwordVisible" :request="http" />
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, provide, ref } from "vue";
import { driverUiKey, providerAssistantKey, providerTestPanelKey, providerUpgradeKey, readmeRendererKey } from "@toonflow/multi-tenant-scaffold/admin/types";
import { providerUpgradeVersion } from "@/lib/builtinProviders";
import messageMarkdown from "@/components/messageMarkdown.vue";
import driverCards from "@/components/drivers/driverCards.vue";
import installDriverDialog from "@/components/drivers/installDriverDialog.vue";
import businessContact from "@/components/settings/panels/multiTenant/businessContact.vue";
import helloLayout from "@/pages/hello/helloLayout.vue";
import http, { loggedOutSinceLoad } from "@/lib/http";
import saveFile from "@/lib/saveFile";
import { applySite, brandLogo, currentUser, customLogo, site } from "@/stores/multiTenant";
import { tenantWeb } from "./modules";
import { installedAdminModules } from "./router";
import { panelKey } from "@toonflow/multi-tenant-scaffold/admin/sharedPanel";
import { adminPanels } from "./adminPanels";
import moduleUnavailable from "./moduleUnavailable.vue";

const adminShell = computed(() => tenantWeb("adminShell")?.shell);
const passwordDialog = computed(() => tenantWeb("adminShell")?.password);

// 成员使用站点根地址，分享创作入口时不带后台的随机路径。
const creationUrl = window.location.origin;
const passwordVisible = ref(false);
// 页面包需要显示说明文字时，复用宿主渲染器。
provide(readmeRendererKey, messageMarkdown);
provide(providerAssistantKey, defineAsyncComponent(() => import("@/components/settings/panels/mediaModel/providerAssistant.vue")));
provide(providerTestPanelKey, defineAsyncComponent(() => import("@/components/settings/panels/mediaModel/providerTestPanel.vue")));
provide(providerUpgradeKey, providerUpgradeVersion);
// 模块页面里的可插拔驱动（例如账务模块的支付驱动）用和文件存储、数据库相同的驱动卡片与安装窗口。
provide(panelKey, adminPanels);
provide(driverUiKey, {
  cards: driverCards, install: installDriverDialog, saveFile,
  agentDialog: defineAsyncComponent(() => import("@/components/drivers/driverAgentDialog.vue")),
});

// 后台内重新登录后整页重载，让账号身份与个人偏好重新读取。
function reload() { window.location.reload(); }
</script>

<style lang="scss" scoped>
.multiTenantPage {
  // 标题栏在文档流里占位，这里同样扣掉它，不然整页多出标题栏那么高的滚动。
  min-height: calc(100svh / var(--uiZoom, 1) - var(--titleBarHeight, 0px));
  background: var(--el-bg-color);
  color: var(--el-text-color-primary);
}
</style>
