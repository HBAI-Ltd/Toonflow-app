<template>
  <div class="multiTenant" :aria-busy="loading">
    <el-alert v-if="loadError" :title="loadError" type="error" :closable="false" showIcon />
    <template v-else>
      <section class="overview" aria-labelledby="multiTenantModeTitle">
        <div class="intro">
          <div class="introCopy">
            <h3 id="multiTenantModeTitle">
              {{ host?.pending ? "多租户设置已保存" : "和小伙伴一起用 Toonflow" }}
              <el-tag v-if="host?.pending" type="warning" size="small" effect="plain">{{ translate("重启后生效") }}</el-tag>
            </h3>
            <p v-if="host?.pending">重启 Toonflow 后，打开登录信息文件里的后台地址。撤销开启会保留管理员账号和存储设置。</p>
            <p v-else>用这台电脑、其他电脑或远程服务器搭建站点。你和小伙伴都通过浏览器登录。</p>
            <div v-if="!host?.locked" class="actions" :inert="!host || loading">
              <template v-if="host?.pending">
                <el-button :loading="saving" :disabled="saving || relaunching" @click="cancel">撤销开启</el-button>
                <el-button v-if="actualPlatform.isDesktop" class="primaryAction" :loading="relaunching" :disabled="saving" @click="relaunch">{{ translate("立即重启") }}</el-button>
              </template>
              <el-button v-else class="primaryAction" @click="dialogVisible = true">开启多租户<icon-arrow-right :size="16" aria-hidden="true" /></el-button>
            </div>
          </div>
          <svg class="connectionMap" viewBox="0 0 316 168" fill="none" stroke-width="1.5" aria-hidden="true">
            <path d="M158 76V131 M68 131V112Q68 98 82 98H234Q248 98 248 112V131" stroke="currentColor" />
            <rect class="frame" x="98" y="6" width="120" height="74" rx="11" />
            <circle v-for="x in [109, 116, 123]" :key="x" :cx="x" cy="14" r="1.8" fill="currentColor" />
            <rect class="screen" x="104" y="22" width="108" height="52" rx="6" />
            <image class="brand" :href="logoUrl" x="138" y="28" width="40" height="40" />
            <g v-for="x in [68, 158, 248]" :key="x" :transform="`translate(${x} 136)`">
              <circle class="frame" r="23" />
              <icon-user-shield v-if="x === 158" x="-12" y="-12" :size="24" stroke="1.6" />
              <icon-user v-else x="-12" y="-12" :size="24" stroke="1.6" />
            </g>
          </svg>
        </div>
        <p v-if="!host?.pending" class="projectNote"><icon-info-circle :size="16" aria-hidden="true" />单机项目和设置会原样保留，不会带到团队站点。</p>
      </section>
      <el-alert v-if="host?.locked" :title="translate('运行模式由启动参数指定，不能在这里修改')" type="info" :closable="false" showIcon />
      <template v-else-if="host?.pending">
        <section v-if="host.adminPath" class="pendingPanel" aria-labelledby="multiTenantAdminTitle">
          <h3 id="multiTenantAdminTitle">本机后台入口</h3>
          <p>仅供管理员使用，请勿分享给小伙伴。</p>
          <el-input class="addressInput" :modelValue="`http://127.0.0.1:${host.port}${host.adminPath}`" dir="ltr" readonly :aria-label="translate('本机后台入口')" />
        </section>
        <section class="pendingPanel" aria-labelledby="multiTenantAddressTitle" aria-live="polite">
          <h3 id="multiTenantAddressTitle">{{ translate("创作入口") }}</h3>
          <p v-if="host.localOnly || !host.addresses.length">重启后请在主机上打开下方地址。</p>
          <p v-else>重启后，请同一网络的小伙伴用浏览器打开下方地址，确认可以访问。</p>
          <el-input v-for="address in addresses" :key="address" class="addressInput" :modelValue="address" dir="ltr" readonly :aria-label="translate('创作入口')" />
        </section>
      </template>
    </template>
    <businessContact class="settingsContact" :support="host?.pending" />
    <setupWizard v-if="host && dialogVisible" v-model="dialogVisible" :host="host" @enabled="load" />
  </div>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { computed, defineAsyncComponent, onActivated, onBeforeUnmount, ref, shallowRef } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconArrowRight, IconInfoCircle, IconUser, IconUserShield } from "@tabler/icons-vue";
import logoUrl from "@toonflow/assets/logo.svg";
import http from "@/lib/http";
import { actualPlatform } from "@/lib/platform";
import businessContact from "./businessContact.vue";
import type { SetupHost } from "./setupWizard.vue";

defineOptions({ name: "multiTenant" });
const setupWizard = defineAsyncComponent(() => import("./setupWizard.vue"));

// 运行模式在启动时确定：这里只写入本机启动配置，重新打开应用后才生效。
type HostState = SetupHost & { locked: boolean; localOnly: boolean; addresses: string[]; adminPath?: string; pending: boolean };
const host = shallowRef<HostState | null>(null);
const loading = ref(false);
const loadError = ref("");
const saving = ref(false);
const relaunching = ref(false);
const dialogVisible = ref(false);
const controller = new AbortController();
const addresses = computed(() => host.value?.addresses.length ? host.value.addresses : host.value ? [`http://127.0.0.1:${host.value.port}`] : []);

async function load() {
  if (loading.value) return;
  loading.value = true;
  try {
    const state = await http<HostState>({ method: "GET", url: "/api/multiTenant/host/get", signal: controller.signal });
    host.value = state;
    loadError.value = "";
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

onActivated(() => {
  if (!saving.value && !relaunching.value) void load();
});
onBeforeUnmount(() => controller.abort());
</script>

<style lang="scss" scoped>
@use "../../connectionPanel";

.multiTenant {
  @include connectionPanel.layout;

  .overview {
    .intro {
      .introCopy {
        min-width: 0;
        p { max-width: 21em; text-wrap: pretty; }

        h3, .actions {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 8px;
        }

        .actions {
          margin-top: 16px;

          svg { margin-inline-start: 8px; }
        }
      }

      .connectionMap {
        filter: drop-shadow(0 4px 5px #00000012);

        .frame { fill: var(--el-bg-color-overlay); stroke: var(--el-border-color-darker); }
        .screen { fill: var(--el-text-color-primary); }
        .brand { filter: invert(1); }
        .dark & .brand { filter: none; }
        g { color: var(--el-text-color-regular); }

        @container (max-width: 320px) { width: min(168px, 100%); }
      }
    }

    .projectNote {
      display: flex;
      gap: 8px;
      padding: 12px 24px;
      border-top: 1px solid var(--el-border-color-lighter);

      svg { flex: none; margin-top: 3px; }
      @container (max-width: 650px) { padding-inline: 18px; }
    }
  }

  .pendingPanel {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }
}
</style>
