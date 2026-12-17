<template>
  <div class="multiTenant">
    <el-skeleton v-if="loading" :rows="4" animated />
    <el-alert v-else-if="loadError" :title="loadError" type="error" :closable="false" showIcon />
    <template v-else-if="host">
      <section class="settingSection" aria-labelledby="multiTenantModeTitle">
        <div class="settingHeader" :class="{ ready: !host.pending }">
          <span v-if="!host.pending" class="teamIcon"><icon-users-group :size="26" stroke="1.6" aria-hidden="true" /></span>
          <div class="settingInfo">
            <h3 id="multiTenantModeTitle">
              {{ host.pending ? "多租户设置已保存" : "和小伙伴一起用 Toonflow" }}
              <el-tag v-if="host.pending" class="pendingTag" type="warning" size="small" effect="plain">{{ translate("重启后生效") }}</el-tag>
            </h3>
            <p v-if="host.pending" class="description">重启 Toonflow 后，打开登录信息文件里的后台地址。撤销开启会保留管理员账号和存储设置。</p>
            <template v-else>
              <p class="description">用这台电脑、其他电脑或远程服务器搭建站点。你和小伙伴都通过浏览器登录。</p>
              <p class="description">单机项目和设置会原样保留，不会带到团队站点。</p>
            </template>
          </div>
          <template v-if="!host.locked">
            <div v-if="host.pending" class="headerActions">
              <el-button class="cancelButton" size="small" :loading="saving" :disabled="saving || relaunching" @click="cancel">撤销开启</el-button>
              <el-button v-if="actualPlatform.isDesktop" class="relaunchButton" size="small" type="primary" :loading="relaunching" :disabled="saving" @click="relaunch">{{ translate("立即重启") }}</el-button>
            </div>
            <el-button v-else class="enableButton" type="primary" @click="dialogVisible = true">开启多租户<icon-arrow-right :size="16" /></el-button>
          </template>
        </div>
      </section>
      <el-alert v-if="host.locked" :title="translate('运行模式由启动参数指定，不能在这里修改')" type="info" :closable="false" showIcon />
      <template v-else-if="host.pending">
        <section v-if="host.adminPath" class="settingSection pendingPanel" aria-labelledby="multiTenantAdminTitle">
          <h3 id="multiTenantAdminTitle">本机后台入口</h3>
          <p class="description">仅供管理员使用，请勿分享给小伙伴。</p>
          <el-input class="addressInput" :modelValue="`http://127.0.0.1:${host.port}${host.adminPath}`" dir="ltr" readonly :aria-label="translate('本机后台入口')" />
        </section>
        <section class="settingSection pendingPanel" aria-labelledby="multiTenantAddressTitle" aria-live="polite">
          <h3 id="multiTenantAddressTitle">{{ translate("创作入口") }}</h3>
          <p v-if="host.localOnly || !host.addresses.length" class="description">重启后请在主机上打开下方地址。</p>
          <p v-else class="description">重启后，请同一网络的小伙伴用浏览器打开下方地址，确认可以访问。</p>
          <el-input v-for="address in addresses" :key="address" class="addressInput" :modelValue="address" dir="ltr" readonly :aria-label="translate('创作入口')" />
        </section>
      </template>
    </template>
    <businessContact v-if="!dialogVisible" :support="host?.pending" />
    <setupWizard v-if="host && dialogVisible" v-model="dialogVisible" :host="host" @enabled="load" />
  </div>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconArrowRight, IconUsersGroup } from "@tabler/icons-vue";
import http from "@/lib/http";
import { actualPlatform } from "@/lib/platform";
import businessContact from "./businessContact.vue";
import setupWizard, { type SetupHost } from "./setupWizard.vue";

// 运行模式在启动时确定：这里只写入本机启动配置，重新打开应用后才生效。
type HostState = SetupHost & { locked: boolean; localOnly: boolean; addresses: string[]; adminPath?: string; pending: boolean };
const host = shallowRef<HostState | null>(null);
const loading = ref(true);
const loadError = ref("");
const saving = ref(false);
const relaunching = ref(false);
const dialogVisible = ref(false);
const controller = new AbortController();
const addresses = computed(() => host.value?.addresses.length ? host.value.addresses : host.value ? [`http://127.0.0.1:${host.value.port}`] : []);

async function load() {
  loading.value = true;
  loadError.value = "";
  try {
    const state = await http<HostState>({ method: "GET", url: "/api/multiTenant/host/get", signal: controller.signal });
    host.value = state;
  } catch (cause) {
    if (!controller.signal.aborted) loadError.value = cause instanceof Error ? cause.message : translate("读取失败，请重试");
  } finally { loading.value = false; }
}

async function cancel() {
  if (saving.value) return;
  saving.value = true;
  try {
    await http({ method: "POST", url: "/api/multiTenant/host/disable", signal: controller.signal });
    ElMessage.success(translate("已取消"));
    await load();
  } catch (cause) {
    if (!controller.signal.aborted) ElMessage.error(cause instanceof Error ? cause.message : translate("操作失败，请重试"));
  } finally { saving.value = false; }
}

// 桌面应用随后退出并重新打开；成功时按钮保持加载状态直到窗口关闭。
async function relaunch() {
  if (relaunching.value) return;
  try {
    await ElMessageBox.confirm(translate("重启后，正在运行的任务将被中断。确定立即重启？"), translate("立即重启"), {
      type: "warning", confirmButtonText: translate("重启"), cancelButtonText: translate("取消"), closeOnClickModal: false,
    });
  } catch { return; }
  relaunching.value = true;
  try {
    await http({ method: "POST", url: "/api/desktop/relaunch", headers: { "x-toonflow-desktop": "1" }, signal: controller.signal });
  } catch (cause) {
    if (!controller.signal.aborted) ElMessage.error(cause instanceof Error ? cause.message : translate("操作失败，请重试"));
    relaunching.value = false;
  }
}

onMounted(load);
onBeforeUnmount(() => controller.abort());
</script>

<style lang="scss" scoped>
.multiTenant {
  display: flex;
  flex-direction: column;
  gap: 20px;
  padding: 0 4px 8px;

  .settingSection {
    min-width: 0;

    h3 {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      margin: 0;
      color: var(--el-text-color-primary);
      font-size: 14px;
      font-weight: 600;
    }
    .description {
      margin: 6px 0 0;
      color: var(--el-text-color-secondary);
      font-size: 12px;
      line-height: 1.6;
    }
    .settingHeader {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 14px;

      &.ready {
        padding: 22px 20px;
        border-radius: 14px;
        background: linear-gradient(110deg, color-mix(in srgb, var(--el-color-primary) 9%, var(--el-bg-color)), var(--el-fill-color-lighter));
        h3 { font-size: 16px; }
        .description { color: var(--el-text-color-regular); font-size: 13px; margin-top: 4px; }
      }
      .teamIcon {
        display: grid;
        place-items: center;
        color: var(--el-color-primary);
        background: var(--el-color-primary-light-9);
        width: 48px;
        height: 48px;
        border-radius: 16px;
      }
      .enableButton { height: 36px; svg { margin-left: 8px; } }
      @media (max-width: 720px) {
        .teamIcon { display: none; }
      }

      // 窄屏下放不下一行时，按钮换到说明下面，说明不被挤成很窄的一列。
      .settingInfo { flex: 1 1 260px; min-width: 0; }
      > .el-button, > .headerActions { flex-shrink: 0; }
    }
    &.pendingPanel {
      .addressInput { margin-top: 8px; }
    }
  }
}
</style>
