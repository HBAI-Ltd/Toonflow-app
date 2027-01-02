<template>
  <el-dialog v-model="visible" class="settingsDialog" title="设置中心" width="min(1180px, calc(100vw - 32px))" alignCenter appendToBody>
    <div class="settings">
      <aside class="sidebar" aria-label="设置分类">
        <div class="consoleBrand">
          <span class="brandSymbol" aria-hidden="true"><icon-settings :size="22" /></span>
          <span class="brandCopy"><strong>TOONFLOW</strong><small>DIRECTOR CONSOLE</small></span>
        </div>
        <div class="consoleStatus"><span class="statusLight" aria-hidden="true"></span><span>创作控制台</span><small>ACTIVE</small></div>
        <div class="settingsNavigation">
          <template v-for="item in settingsPanels" :key="item.id">
            <h3 v-if="item.groupLabel" class="settingsGroupLabel">{{ item.groupLabel }}</h3>
            <button
              class="settingsItem"
              type="button"
              :aria-label="item.id === 'about' && hasDesktopUpdate ? `${item.label}，有新版本可用` : item.label"
              :aria-pressed="activePanel.id === item.id"
              @click="activePanel = item">
              <el-badge class="panelIcon" isDot :hidden="item.id !== 'about' || !hasDesktopUpdate">
                <component :is="item.icon" :size="18" aria-hidden="true" />
              </el-badge>
              <span>{{ item.label }}</span>
            </button>
          </template>
        </div>
        <div class="sidebarFooter"><span>CONTROL DECK</span><i aria-hidden="true"></i><small>控制中心</small></div>
      </aside>
      <section class="content" :aria-label="activePanel.label" tabindex="0">
        <header class="panelHeader">
          <div class="panelHeading">
            <div class="panelEyebrow"><span aria-hidden="true"></span>CONTROL / {{ activePanel.id.toUpperCase() }}</div>
            <h2 class="panelTitle">{{ activePanel.label }}</h2>
          </div>
          <div class="panelState"><span aria-hidden="true"></span>模块已就绪</div>
        </header>
        <div class="panelContent">
          <transition name="el-fade-in" mode="out-in">
            <keep-alive include="personalization">
              <userAccount v-if="publicWeb && activePanel.id === 'account'" :request="http" :userName="currentUser?.userName ?? ''" :role="currentUser?.role" @loggedOut="loggedOut" />
              <component
                v-else
                :is="activePanel.component"
                v-bind="
                  ['account', 'pluginMarket', 'languageModel', 'mediaModel', 'personalization', 'deviceLink'].includes(activePanel.id) ? { visible } : {}
                " />
            </keep-alive>
          </transition>
        </div>
      </section>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { computed, defineAsyncComponent, shallowRef, watch } from "vue";
import userAccount from "@toonflow/multi-tenant-user-web/account";
import { hasDesktopUpdate } from "@/stores/desktopUpdate";
import { multiTenantEnabled } from "@/stores/settings";
import { currentUser, publicWeb } from "@/stores/multiTenant";
import http from "@/lib/http";
import { isMobile } from "@/lib/platform";
import {
  IconSettings,
  IconPhotoVideo,
  IconBuildingStore,
  IconInfoCircle,
  IconCode,
  IconPlugConnected,
  IconUserCog,
  IconSubtitlesAi,
  IconDevices,
  IconNetwork,
  IconUserCircle,
  IconUsersGroup,
  IconActivity,
} from "@tabler/icons-vue";

const allSettingsPanels = [
  { id: "account", label: "账号与余额", icon: IconUserCircle, component: defineAsyncComponent(() => import("./panels/account/index.vue")) },
  { id: "general", label: "通用设置", icon: IconSettings, component: defineAsyncComponent(() => import("./panels/general/index.vue")) },
  {
    id: "languageModel",
    label: "文本模型",
    icon: IconSubtitlesAi,
    groupLabel: "模型",
    component: defineAsyncComponent(() => import("./panels/languageModel/index.vue")),
  },
  { id: "mediaModel", label: "媒体模型", icon: IconPhotoVideo, component: defineAsyncComponent(() => import("./panels/mediaModel/index.vue")) },
  {
    id: "pluginMarket",
    label: "插件市场",
    icon: IconBuildingStore,
    groupLabel: "市场",
    component: defineAsyncComponent(() => import("./panels/pluginMarket/index.vue")),
  },
  { id: "mcp", label: "MCP", icon: IconPlugConnected, groupLabel: "通讯", component: defineAsyncComponent(() => import("./panels/mcp/index.vue")) },
  { id: "network", label: "网络设置", icon: IconNetwork, component: defineAsyncComponent(() => import("./panels/network/index.vue")) },
  ...(!isMobile
    ? [{ id: "deviceLink", label: "设备互联", icon: IconDevices, component: defineAsyncComponent(() => import("./panels/deviceLink/index.vue")) }]
    : []),
  {
    id: "personalization",
    label: "个性化",
    icon: IconUserCog,
    groupLabel: "其他",
    component: defineAsyncComponent(() => import("./panels/personalization/index.vue")),
  },
  {
    id: "runtimeDiagnostics",
    label: "运行诊断",
    icon: IconActivity,
    groupLabel: "其他",
    component: defineAsyncComponent(() => import("./panels/runtimeDiagnostics/index.vue")),
  },
  { id: "developer", label: "开发者选项", icon: IconCode, component: defineAsyncComponent(() => import("./panels/developer/index.vue")) },
  { id: "multiTenant", label: "多租户能力", icon: IconUsersGroup, component: defineAsyncComponent(() => import("./panels/multiTenant/developmentNotice.vue")) },
  { id: "about", label: "关于", icon: IconInfoCircle, component: defineAsyncComponent(() => import("./panels/about/index.vue")) },
];
const publicAccountPanel = { ...allSettingsPanels[0]!, get label() { return translate("账号"); } };
const settingsPanels = computed(() => allSettingsPanels.filter(item => {
  if (publicWeb.value && currentUser.value?.role === "user") return ["account", "general", "about"].includes(item.id);
  if (publicWeb.value && ["multiTenant", "deviceLink", "network", "mcp", "developer", "pluginMarket"].includes(item.id)) return false;
  return !multiTenantEnabled.value || !["languageModel", "mediaModel", "developer"].includes(item.id);
}).map(item => publicWeb.value && item.id === "account" ? publicAccountPanel : item));
const activePanel = shallowRef(settingsPanels.value[0]!);
const visible = defineModel<boolean>({ default: false });

watch(settingsPanels, panels => {
  activePanel.value = panels.find(item => item.id === activePanel.value.id) ?? panels[0]!;
});

function loggedOut() { window.location.reload(); }

function openPanel(id: string) {
  const panel = settingsPanels.value.find(item => item.id === id);
  if (!panel) return false;
  activePanel.value = panel;
  visible.value = true;
  return true;
}

defineExpose({ openPanel });
</script>

<style lang="scss">
.settingsDialog {
  --consoleLine: color-mix(in srgb, var(--el-color-primary) 18%, var(--el-border-color-lighter));
  --consolePanel: color-mix(in srgb, var(--el-bg-color-overlay) 95%, var(--el-color-primary) 5%);
  --consoleGlow: color-mix(in srgb, var(--el-color-primary) 16%, transparent);
  --consoleSpectrum: #64f4d2;
  overflow: hidden;
  border: 1px solid var(--consoleLine);
  border-radius: 18px;
  background: var(--el-bg-color-overlay);
  box-shadow: 0 32px 100px rgb(0 0 0 / 24%), 0 0 48px var(--consoleGlow);
}

.settingsDialog .el-dialog__header {
  position: relative;
  margin: 0;
  padding: 17px 24px;
  border-bottom: 1px solid var(--consoleLine);
  background: linear-gradient(90deg, var(--consoleGlow), transparent 45%);
}

.settingsDialog .el-dialog__header::after {
  position: absolute;
  bottom: -1px;
  left: 24px;
  width: 112px;
  height: 1px;
  background: linear-gradient(90deg, var(--el-color-primary), transparent);
  content: "";
}

.settingsDialog .el-dialog__title {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  color: var(--el-text-color-primary);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.16em;
}

.settingsDialog .el-dialog__title::before {
  width: 7px;
  height: 7px;
  border: 1px solid var(--el-color-primary);
  background: var(--consoleGlow);
  box-shadow: 0 0 10px var(--el-color-primary);
  content: "";
  transform: rotate(45deg);
}

.settingsDialog .el-dialog__headerbtn {
  top: 12px;
  right: 14px;
  width: 34px;
  height: 34px;
  border: 1px solid transparent;
  border-radius: 8px;
}

.settingsDialog .el-dialog__headerbtn:hover {
  border-color: var(--consoleLine);
  background: var(--consoleGlow);
}

.settingsDialog .el-dialog__body { padding: 0; }

html.dark .settingsDialog {
  --consolePanel: #0d151c;
  background: #090f14;
  box-shadow: 0 32px 100px rgb(0 0 0 / 52%), 0 0 54px var(--consoleGlow);
}
</style>

<style lang="scss" scoped>
.settings {
  display: grid;
  grid-template-columns: 212px minmax(0, 1fr);
  height: min(760px, calc(100dvh - 136px));
  min-height: 0;
  overflow: hidden;

  .sidebar {
    position: relative;
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: 22px 14px 14px;
    overflow: hidden;
    border-right: 1px solid var(--consoleLine);
    background:
      radial-gradient(circle at 0 0, var(--consoleGlow), transparent 42%),
      linear-gradient(180deg, var(--consolePanel), transparent);

    &::before {
      position: absolute;
      inset: 0;
      background-image:
        linear-gradient(var(--consoleGlow) 1px, transparent 1px),
        linear-gradient(90deg, var(--consoleGlow) 1px, transparent 1px);
      background-size: 28px 28px;
      opacity: 0.16;
      pointer-events: none;
      content: "";
      mask-image: linear-gradient(to bottom, #000, transparent 65%);
    }

    > * { position: relative; z-index: 1; }

    .consoleBrand {
      display: flex;
      align-items: center;
      gap: 11px;
      flex-shrink: 0;
      padding: 0 6px 20px;

      .brandSymbol {
        position: relative;
        display: grid;
        place-items: center;
        flex-shrink: 0;
        width: 40px;
        height: 40px;
        border: 1px solid var(--el-color-primary);
        border-radius: 10px;
        background: var(--consoleGlow);
        color: var(--el-color-primary);
        box-shadow: inset 0 0 16px var(--consoleGlow), 0 0 18px var(--consoleGlow);

        &::after {
          position: absolute;
          right: -4px;
          bottom: -4px;
          width: 10px;
          height: 10px;
          border-right: 2px solid var(--consoleSpectrum);
          border-bottom: 2px solid var(--consoleSpectrum);
          content: "";
        }
      }

      .brandCopy {
        display: flex;
        flex-direction: column;
        gap: 3px;
        min-width: 0;

        strong {
          color: var(--el-text-color-primary);
          font-family: "Cascadia Code", "SFMono-Regular", Consolas, monospace;
          font-size: 14px;
          letter-spacing: 0.12em;
        }

        small {
          color: var(--el-text-color-secondary);
          font-family: "Cascadia Code", "SFMono-Regular", Consolas, monospace;
          font-size: 8px;
          letter-spacing: 0.13em;
          white-space: nowrap;
        }
      }
    }

    .consoleStatus {
      display: flex;
      align-items: center;
      gap: 7px;
      flex-shrink: 0;
      margin: 0 4px 16px;
      padding: 8px 10px;
      border: 1px solid var(--consoleLine);
      border-radius: 7px;
      background: color-mix(in srgb, var(--consoleGlow) 45%, transparent);
      color: var(--el-text-color-secondary);
      font-size: 10px;

      .statusLight {
        width: 5px;
        height: 5px;
        border-radius: 50%;
        background: var(--consoleSpectrum);
        box-shadow: 0 0 8px var(--consoleSpectrum);
        animation: statusPulse 2.8s ease-in-out infinite;
      }

      small {
        margin-left: auto;
        color: var(--el-color-primary);
        font-family: "Cascadia Code", "SFMono-Regular", Consolas, monospace;
        font-size: 8px;
        letter-spacing: 0.12em;
      }
    }

    .settingsNavigation {
      flex: 1;
      min-height: 0;
      overflow-x: hidden;
      overflow-y: auto;
      overscroll-behavior: contain;
      padding: 2px 0 12px;
      scrollbar-color: var(--consoleLine) transparent;
      scrollbar-width: thin;
    }

    .settingsGroupLabel {
      margin: 18px 10px 7px;
      color: var(--el-text-color-placeholder);
      font-family: "Cascadia Code", "SFMono-Regular", Consolas, monospace;
      font-size: 9px;
      font-weight: 500;
      letter-spacing: 0.18em;
      line-height: 1.5;
    }

    .settingsItem {
      position: relative;
      display: flex;
      align-items: center;
      gap: 10px;
      width: 100%;
      min-height: 44px;
      padding: 6px 9px;
      margin-bottom: 5px;
      overflow: hidden;
      border: 1px solid transparent;
      border-radius: 9px;
      background: transparent;
      color: var(--el-text-color-secondary);
      font: inherit;
      font-size: 13px;
      text-align: start;
      cursor: pointer;
      transition: color 160ms ease, border-color 160ms ease, background-color 160ms ease, transform 160ms ease;

      &::before {
        position: absolute;
        top: 50%;
        left: 0;
        width: 2px;
        height: 18px;
        border-radius: 2px;
        background: var(--el-color-primary);
        box-shadow: 0 0 10px var(--el-color-primary);
        content: "";
        opacity: 0;
        transform: translateY(-50%) scaleY(0.4);
        transition: opacity 160ms ease, transform 160ms ease;
      }

      .panelIcon {
        display: grid;
        place-items: center;
        flex-shrink: 0;
        width: 30px;
        height: 30px;
        border: 1px solid var(--consoleLine);
        border-radius: 7px;
        background: color-mix(in srgb, var(--el-bg-color-overlay) 80%, transparent);
        transition: border-color 160ms ease, background-color 160ms ease, box-shadow 160ms ease;
      }

      > span {
        min-width: 0;
        overflow-wrap: anywhere;
      }

      &:hover {
        border-color: var(--consoleLine);
        background: var(--consoleGlow);
        color: var(--el-text-color-primary);
        transform: translateX(2px);
      }

      &[aria-pressed="true"] {
        border-color: color-mix(in srgb, var(--el-color-primary) 45%, transparent);
        background: linear-gradient(90deg, var(--consoleGlow), transparent);
        color: var(--el-color-primary);

        &::before { opacity: 1; transform: translateY(-50%) scaleY(1); }
        .panelIcon {
          border-color: var(--el-color-primary);
          background: var(--consoleGlow);
          box-shadow: 0 0 14px var(--consoleGlow);
        }
      }

      &:focus-visible {
        outline: 2px solid var(--el-color-primary);
        outline-offset: 2px;
      }
    }

    .sidebarFooter {
      display: flex;
      align-items: center;
      gap: 7px;
      flex-shrink: 0;
      padding: 14px 7px 0;
      border-top: 1px solid var(--consoleLine);
      color: var(--el-text-color-placeholder);
      font-family: "Cascadia Code", "SFMono-Regular", Consolas, monospace;
      font-size: 8px;
      letter-spacing: 0.1em;

      i { flex: 1; height: 1px; background: var(--consoleLine); }
      small { font-family: inherit; font-size: 8px; letter-spacing: 0; }
    }
  }

  .content {
    position: relative;
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
    background:
      radial-gradient(circle at 100% 0, var(--consoleGlow), transparent 32%),
      linear-gradient(var(--consoleGlow) 1px, transparent 1px),
      linear-gradient(90deg, var(--consoleGlow) 1px, transparent 1px);
    background-size: auto, 36px 36px, 36px 36px;

    &::before {
      position: absolute;
      inset: 0;
      z-index: 0;
      background: linear-gradient(180deg, transparent, var(--el-bg-color-overlay) 38%);
      opacity: 0.72;
      pointer-events: none;
      content: "";
    }

    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }

    .panelHeader {
      position: relative;
      z-index: 1;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 20px;
      flex-shrink: 0;
      padding: 25px 28px 20px;
      border-bottom: 1px solid var(--consoleLine);

      .panelEyebrow {
        display: flex;
        align-items: center;
        gap: 7px;
        color: var(--el-text-color-placeholder);
        font-family: "Cascadia Code", "SFMono-Regular", Consolas, monospace;
        font-size: 9px;
        letter-spacing: 0.12em;

        > span {
          width: 16px;
          height: 1px;
          background: var(--el-color-primary);
          box-shadow: 0 0 6px var(--el-color-primary);
        }
      }

      .panelTitle {
        margin: 7px 0 0;
        color: var(--el-text-color-primary);
        font-size: 24px;
        font-weight: 600;
        letter-spacing: 0.02em;
        line-height: 1.25;
      }

      .panelState {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        flex-shrink: 0;
        padding: 7px 10px;
        border: 1px solid var(--consoleLine);
        border-radius: 6px;
        background: var(--consoleGlow);
        color: var(--el-text-color-secondary);
        font-size: 10px;

        > span {
          width: 5px;
          height: 5px;
          border-radius: 50%;
          background: var(--consoleSpectrum);
          box-shadow: 0 0 7px var(--consoleSpectrum);
        }
      }
    }

    .panelContent {
      position: relative;
      z-index: 1;
      flex: 1;
      min-height: 0;
      overflow-x: hidden;
      overflow-y: auto;
      overscroll-behavior: contain;
      padding: 24px 28px 64px;
      scrollbar-color: var(--consoleLine) transparent;
      scrollbar-width: thin;

      > :deep(.el-fade-in-enter-active),
      > :deep(.el-fade-in-leave-active) {
        transition-duration: 140ms;
      }
    }
  }

  @media (max-width: 700px) {
    grid-template-columns: 64px minmax(0, 1fr);
    min-height: 0;

    .sidebar {
      padding: 16px 9px 10px;

      .consoleBrand { justify-content: center; padding: 0 0 16px; }
      .brandCopy,
      .consoleStatus,
      .sidebarFooter { display: none; }
      .settingsGroupLabel {
        margin: 14px 0 6px;
        font-size: 8px;
        letter-spacing: 0;
        text-align: center;
      }
      .settingsItem {
        justify-content: center;
        min-height: 44px;
        padding: 6px;

        > span { display: none; }
        .panelIcon { width: 34px; height: 34px; }
      }
    }

    .content {
      .panelHeader { padding: 20px 16px 16px; }
      .panelTitle { font-size: 21px; }
      .panelState { display: none; }
      .panelContent { padding: 18px 14px 52px; }
    }
  }
}

@keyframes statusPulse {
  0%, 100% { opacity: 0.55; }
  50% { opacity: 1; }
}

@media (prefers-reduced-motion: reduce) {
  .settings .settingsItem,
  .settings .settingsItem::before,
  .settings .panelIcon { transition: none; }
  .settings .statusLight { animation: none; }
}
</style>
