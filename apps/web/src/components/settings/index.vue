<template>
  <el-dialog v-model="visible" class="settingsDialog" data-theme-part="settings" title="设置" width="min(1080px, calc(100vw / var(--controlZoom) - 32px))" alignCenter appendToBody @open="dialogOpen">
    <div class="settings" :class="{ memberSettings: publicWeb }">
      <aside class="sidebar" aria-label="设置分类">
        <template v-for="item in settingsPanels" :key="item.id">
          <h3 v-if="item.groupLabel" class="settingsGroupLabel">{{ item.groupLabel }}</h3>
          <button
            class="settingsItem"
            type="button"
            :disabled="item.disabled"
            :title="disabledReason(item.id) ?? item.label"
            :aria-label="item.id === 'about' && hasDesktopUpdate ? `${item.label}，有新版本可用` : item.label"
            :aria-pressed="activePanel.id === item.id"
            @click="openPanel(item.id)">
            <el-badge class="panelIcon" isDot :hidden="item.id !== 'about' || !hasDesktopUpdate">
              <component :is="item.icon" :size="18" aria-hidden="true" />
            </el-badge>
            <span class="itemLabel">{{ item.label }}</span>
          </button>
        </template>
      </aside>
      <section class="content" :aria-label="activePanel.label" tabindex="0">
        <header class="panelHeading" :class="{ compact: !publicWeb && activePanel.id === 'account' }">
          <h2 class="panelTitle">{{ activePanel.label }}</h2>
        </header>
        <div ref="panelContent" class="panelContent">
          <keep-alive :include="publicWeb ? [] : 'personalization,multiTenant'">
            <component :is="userAccount" v-if="publicWeb && activePanel.id === 'account'" :request="http" :modules="memberModules" :userName="currentUser?.userName ?? ''" :role="currentUser?.role" :visible="visible" @loggedOut="loggedOut">
              <template #actions>
                <providerCostSettings v-if="balanceFeature && catalogFeature" providerId="multiTenant" :providerLabel="brandName" />
              </template>
            </component>
            <component
              v-else
              :is="activePanel.component"
              :key="activePanel.id"
              v-bind="
                ['account', 'pluginMarket', 'languageModel', 'mediaModel', 'personalization', 'deviceLink'].includes(activePanel.id) ? { visible } : {}
              " />
          </keep-alive>
        </div>
      </section>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { computed, defineAsyncComponent, nextTick, ref, shallowRef, watch, type Component } from "vue";
import { memberModules, tenantWeb } from "@/pages/multiTenant/modules";
import { useTenantFeature, useTenantItems } from "@/pages/multiTenant/tenantUi";
import moduleUnavailable from "@/pages/multiTenant/moduleUnavailable.vue";
import providerCostSettings from "./panels/mediaModel/providerCostSettings.vue";
import multiTenant from "./panels/multiTenant/index.vue";
import { hasDesktopUpdate } from "@/stores/desktopUpdate";
import { brandName, currentUser, publicWeb } from "@/stores/multiTenant";
import http from "@/lib/http";
import { browserOnly, disabledReason } from "@toonflow2/webHook/features";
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
  IconUserCircle,
  IconUsersGroup,
  IconDatabase,
  IconPuzzle,
} from "@tabler/icons-vue";

const userAccount = computed(() => tenantWeb("memberShell")?.account ?? moduleUnavailable);
const balanceFeature = useTenantFeature("home.balance");
const catalogFeature = useTenantFeature("models.catalog");
const tenantPanels = useTenantItems("settings.panel");
type SettingsPanel = { id: string; label: string; groupLabel?: string; icon: Component; component: Component; disabled?: boolean };
const allSettingsPanels: SettingsPanel[] = [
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
  { id: "deviceLink", label: "设备互联", icon: IconDevices, component: defineAsyncComponent(() => import("./panels/deviceLink/index.vue")) },
  {
    id: "personalization",
    label: "个性化",
    icon: IconUserCog,
    groupLabel: "其他",
    component: defineAsyncComponent(() => import("./panels/personalization/index.vue")),
  },
  { id: "developer", label: "开发者选项", icon: IconCode, component: defineAsyncComponent(() => import("./panels/developer/index.vue")) },
  { id: "storage", get label() { return translate("文件存储"); }, icon: IconDatabase, component: defineAsyncComponent(() => import("./panels/storage/index.vue")) },
  { id: "multiTenant", label: "多租户能力", icon: IconUsersGroup, component: multiTenant },
  { id: "about", label: "关于", icon: IconInfoCircle, component: defineAsyncComponent(() => import("./panels/about/index.vue")) },
];
// 设置分类用独立的文案，不和登录框、表格里表示用户名的“账号”共用词条。
const publicAccountPanel = { ...allSettingsPanels[0]!, get label() { return translate("我的账号"); } };
const settingsPanels = computed(() => {
  if (browserOnly) return allSettingsPanels.map(item => ({ ...item, disabled: !!disabledReason(item.id) }));
  if (!publicWeb.value) return allSettingsPanels;
  const panels = allSettingsPanels.filter(item => ["account", "general", "about"].includes(item.id))
    .map(item => item.id === "account" ? publicAccountPanel : item);
  for (const item of tenantPanels.value) {
    if (!item.component || panels.some(panel => panel.id === item.key)) continue;
    panels.push({ id: item.key, label: item.label, icon: IconPuzzle, component: item.component, disabled: item.disabled });
  }
  return panels;
});
const activePanel = shallowRef(settingsPanels.value[0]!);
const visible = defineModel<boolean>({ default: false });
const panelContent = ref<HTMLElement>();
let revealing: AbortController | undefined;
let openSection: string | undefined;

watch(settingsPanels, panels => {
  const panel = panels.find(item => item.id === activePanel.value.id && !item.disabled);
  activePanel.value = panel ?? panels[0]!;
  if (!panel) {
    openSection = "";
    void nextTick(() => placeContent(""));
  }
});
watch([visible, activePanel], () => revealing?.abort());

function loggedOut() { window.location.reload(); }

// section 是面板里某个区块的元素 id（例如账号页的 mySubmissions），打开后把它滚到顶部。
function openPanel(id: string, section = "") {
  const panel = settingsPanels.value.find(item => item.id === id && !item.disabled);
  if (!panel) return false;
  activePanel.value = panel;
  if (visible.value) void nextTick(() => placeContent(section));
  else {
    openSection = section;
    visible.value = true;
  }
  return true;
}

// 普通重开沿用常驻面板的滚动和展开位置。只有明确跳转分类或区块时才重新定位。
function dialogOpen() {
  if (openSection === undefined) return;
  placeContent(openSection);
  openSection = undefined;
}

function placeContent(section: string) {
  revealing?.abort();
  if (section) revealSection(section);
  else if (panelContent.value) panelContent.value.scrollTop = 0;
}

// 区块和它上面的内容要等各自的数据读完才出现或变高，所以在用户自己滚动、点按或按键之前，面板内容每次变化都重新对齐一次。
function revealSection(section: string) {
  const container = panelContent.value;
  if (!container) return;
  const controller = new AbortController();
  revealing = controller;
  const reveal = () => {
    const target = container.querySelector(`#${CSS.escape(section)}`);
    if (target) {
      const bounds = container.getBoundingClientRect();
      if (bounds.height) container.scrollTop += (target.getBoundingClientRect().top - bounds.top) * container.offsetHeight / bounds.height;
    }
  };
  const observer = new MutationObserver(reveal);
  observer.observe(container, { childList: true, subtree: true });
  controller.signal.addEventListener("abort", () => observer.disconnect());
  for (const name of ["wheel", "touchstart", "pointerdown", "keydown"]) container.addEventListener(name, () => controller.abort(), { passive: true, signal: controller.signal });
  reveal();
}

defineExpose({ openPanel });
</script>

<style lang="scss" scoped>
:global(.settingsDialog.el-dialog) {
  zoom: calc(var(--controlZoom) / var(--uiZoom));
  container: settingsDialog / inline-size;
  background: var(--themeSettingsBackground, var(--el-dialog-bg-color));
  border-radius: var(--themeSettingsRadius, var(--el-dialog-border-radius));
  box-shadow: var(--themeSettingsShadow, var(--el-dialog-box-shadow));
  -webkit-backdrop-filter: blur(var(--themeSettingsBlur));
  backdrop-filter: blur(var(--themeSettingsBlur));
  --settingsPrimaryText: var(--themeSettingsText, var(--el-text-color-primary));
  --settingsRegularText: var(--themeSettingsText, var(--el-text-color-regular));
  --settingsSecondaryText: var(--themeSettingsText, var(--el-text-color-secondary));
}

:global(.settingsDialog .el-dialog__title) {
  color: var(--settingsPrimaryText);
}

.settings {
  --el-text-color-primary: var(--settingsPrimaryText);
  --el-text-color-regular: var(--settingsRegularText);
  --el-text-color-secondary: var(--settingsSecondaryText);
  color: var(--el-text-color-regular);
  display: grid;
  grid-template-columns: fit-content(32%) minmax(0, 1fr);
  height: min(calc(72vh / var(--controlZoom)), calc(var(--appContentHeight) * var(--uiZoom) / var(--controlZoom) - 100px));
  overflow: hidden;

  .sidebar {
    min-width: 160px;
    min-height: 0;
    overflow-y: auto;
    scrollbar-gutter: stable;
    padding: 2px;

    .settingsGroupLabel {
      margin: 14px 12px 6px;
      color: var(--el-text-color-secondary);
      font-size: 12px;
      font-weight: 400;
      line-height: 1.5;
    }

    .settingsItem {
      display: flex;
      align-items: center;
      gap: 10px;
      width: 100%;
      padding: 10px 12px;
      margin-bottom: 4px;
      border: 0;
      border-radius: var(--el-border-radius-base);
      background: transparent;
      color: var(--el-text-color-regular);
      font: inherit;
      text-align: start;
      cursor: pointer;

      .panelIcon {
        display: inline-flex;
        flex-shrink: 0;
      }

      .itemLabel {
        min-width: 0;
        overflow-wrap: break-word;
      }

      &:disabled {
        cursor: not-allowed;
        opacity: 0.55;
      }

      &:hover:not(:disabled) {
        background: var(--themeSidebarHover, var(--el-fill-color-light));
      }

      &[aria-pressed="true"] {
        background: var(--themeSidebarActive, var(--el-color-primary-light-9));
        color: var(--themeSidebarActiveText, var(--el-color-primary));
      }

      &:focus-visible {
        outline: 2px solid var(--el-color-primary);
      }
    }
  }

  .content {
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: 0 20px;
    overflow: hidden;

    .panelHeading {
      flex-shrink: 0;
      margin-bottom: 20px;

      &.compact { margin-bottom: 12px; }
      .panelTitle { margin: 0; font-size: 18px; }
    }

    .panelContent {
      flex: 1;
      min-height: 0;
      overflow-x: hidden;
      overflow-y: auto;
      overscroll-behavior: contain;
      padding-left: 5px;
      padding-right: 5px;
      padding-bottom: 50px;
    }
  }

  @container settingsDialog (max-width: 636px) {
    grid-template-columns: 44px minmax(0, 1fr);

    .sidebar {
      min-width: 0;
      scrollbar-gutter: auto;

      .settingsGroupLabel, .settingsItem .itemLabel {
        display: none;
      }

      .settingsGroupLabel + .settingsItem {
        margin-top: 12px;
      }

      .settingsItem {
        justify-content: center;
        padding: 12px 0;
      }
    }

    .content {
      padding-inline: 16px 8px;
    }

    &.memberSettings {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr);
      gap: 12px;

      .sidebar {
        display: flex;
        overflow-x: auto;

        .settingsItem {
          flex: 1 0 auto;
          width: auto;
          margin: 0;
          gap: 6px;
          padding: 9px 6px;

          .itemLabel { display: inline; white-space: nowrap; }
        }
      }

      .content {
        padding: 0;

        .panelHeading { display: none; }
      }
    }
  }
}
</style>
