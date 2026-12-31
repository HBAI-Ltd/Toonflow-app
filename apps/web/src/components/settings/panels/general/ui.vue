<template>
  <div class="ui">
    <settingGroup title="基础设置">
      <template v-if="!draft && !memberDefaults" #action>
        <span>{{ isAdmin ? "仅影响后台界面，修改后自动保存" : "修改后自动保存" }}</span>
      </template>
      <settingRow title="语言" titleId="languageTitle" :icon="IconLanguage">
        <el-select v-if="draft" class="siteLanguage" :modelValue="uiSettings.language" aria-label="默认语言"
          @change="language => updateUiSettings({ language })">
          <el-option label="跟随系统" value="system" />
          <el-option v-for="item in supportedLocales" :key="item.code" :label="item.name" :value="item.code" />
        </el-select>
        <languageSelect v-else popover />
      </settingRow>
    </settingGroup>

    <settingGroup title="主题与外观">
      <template #action>
        <el-button class="resetTheme" link :icon="IconRestore" @click="resetAppearance">{{ resetLabel }}</el-button>
      </template>
      <settingRow title="外观模式" titleId="themeTitle" :icon="IconSunMoon" wide>
        <el-segmented
          class="themeOptions"
          :options="themes"
          :modelValue="uiSettings.theme"
          ariaLabel="外观模式"
          @click.capture="captureThemeClickPoint"
          @change="value => changeTheme(String(value))">
          <template #default="{ item }">
            <span class="themeLabel" :title="item.description">
              <component :is="item.icon" :size="16" aria-hidden="true" />
              {{ item.label }}
            </span>
          </template>
        </el-segmented>
      </settingRow>

      <themeFileSettings v-if="!draft" />
      <settingRow title="主题颜色" titleId="colorTitle" :icon="IconPalette" wide>
        <template #description>{{ uiSettings.primaryColor.toUpperCase() }}</template>
        <div class="colorOptions">
          <button
            v-for="color in colors"
            :key="color.value"
            type="button"
            class="colorSwatch"
            :style="{ '--swatchColor': color.value }"
            :aria-label="color.label"
            :aria-pressed="uiSettings.primaryColor.toLowerCase() === color.value"
            :title="color.label"
            @click="updateUiSettings({ primaryColor: color.value })">
            <transition name="selection">
              <icon-check v-if="uiSettings.primaryColor.toLowerCase() === color.value" :size="16" stroke="3" aria-hidden="true" />
            </transition>
          </button>
          <el-color-picker
            :modelValue="uiSettings.primaryColor"
            colorFormat="hex"
            aria-label="自定义主题颜色"
            @change="changeColor" />
        </div>
      </settingRow>

      <details>
        <settingRow tag="summary" title="界面显示" titleId="displayTitle" :icon="IconAdjustmentsHorizontal" description="界面缩放、字体大小和圆角" />
        <settingRow v-for="field in scaleFields" :key="field" class="scaleRow" :title="scaleLabel(field)"
          :titleId="field + 'Title'" :icon="field === 'mobileScale' ? IconDeviceMobile : IconDeviceDesktop"
          description="调整整个界面的大小，字体大小可单独设置。" wide>
          <div ref="scaleControls" class="scaleControl">
            <el-slider v-model="scales[field]" v-bind="interfaceScale" :aria-label="scaleLabel(field)"
              :marks="{ 10: '10%', 100: '100%', 200: '200%', 300: '300%' }" tooltipClass="scaleTooltip"
              :formatTooltip="formatScale" :formatValueText="formatScale"
              @change="value => typeof value === 'number' && changeScale(field, value)" />
            <span>{{ formatScale(scales[field]) }}</span>
          </div>
        </settingRow>
        <settingRow class="scaleRow" title="字体大小" titleId="fontTitle" :icon="IconTextSize"
          :description="isAdmin ? '统一调整界面中的文字大小。' : '统一调整界面、聊天和节点中的文字大小。'" wide>
          <div class="scaleControl">
            <el-slider v-model="fontScale" :min="85" :max="125" :step="5"
              :marks="{ 85: '较小', 100: '默认', 125: '较大' }" aria-label="字体大小"
              @change="value => typeof value === 'number' && updateUiSettings({ fontScale: value })" />
            <span>{{ fontScale }}%</span>
          </div>
        </settingRow>
        <settingRow class="scaleRow" title="界面圆角" titleId="radiusTitle" :icon="IconBorderRadius" wide>
          <div class="scaleControl">
            <el-slider v-model="radius" :min="0" :max="16" :step="2"
              :marks="{ 0: '直角', 8: '默认', 16: '圆润' }" aria-label="界面圆角"
              @change="value => typeof value === 'number' && updateUiSettings({ radius: value })" />
            <span>{{ radius }} px</span>
          </div>
        </settingRow>
      </details>
      <slot />
    </settingGroup>
  </div>
</template>

<script setup lang="ts">
import { ElMessageBox } from "element-plus";
import { supportedLocales } from "@toonflow/i18n";
import { translate } from "@toonflow/i18n/vue";
import type { SiteDefaults } from "@toonflow/multi-tenant-scaffold/admin/types";
import { computed, nextTick, ref, watch, watchEffect } from "vue";
import {
  IconSun, IconMoon, IconDeviceDesktop, IconSunMoon, IconLanguage, IconDeviceMobile,
  IconPalette, IconTextSize, IconBorderRadius, IconCheck, IconRestore, IconAdjustmentsHorizontal,
} from "@tabler/icons-vue";
import { memberDefaults, previewScale } from "@/stores/settings";
import { resetTheme, scaleField, useSettingsEditor } from "./editor";
import { currentUser } from "@/stores/multiTenant";
import { interfaceScale, needsScalePreview } from "@/lib/appearance";
import themeFileSettings from "./themeFileSettings.vue";
import settingGroup from "../../settingGroup.vue";
import settingRow from "../../settingRow.vue";
import languageSelect from "@/components/languageSelect.vue";

const draft = defineModel<SiteDefaults>();
const { uiSettings, updateUiSettings } = useSettingsEditor(draft);
const isAdmin = computed(() => !draft.value && currentUser.value?.role === "admin");
const scaleFields = draft.value ? ["desktopScale", "mobileScale"] as const : [scaleField] as const;
const scales = ref({ desktopScale: uiSettings.value.desktopScale, mobileScale: uiSettings.value.mobileScale });
const scaleControls = ref<HTMLElement[]>([]);
const fontScale = ref(uiSettings.value.fontScale);
const radius = ref(uiSettings.value.radius);

// 个人设置只有当前设备的滑块，放大或恢复默认后让整行留在可视区域。
if (!draft.value) watch(() => uiSettings.value[scaleField], () => {
  scaleControls.value[0]?.closest(".scaleRow")?.scrollIntoView({ block: "nearest" });
}, { flush: "post" });

function formatScale(value: number) {
  return `${value}%`;
}

function changeScale(field: "mobileScale" | "desktopScale", value: number) {
  if (uiSettings.value[field] === value) return;
  if (!draft.value && needsScalePreview(value)) previewScale.value = value;
  else updateUiSettings({ [field]: value });
}

function scaleLabel(field: "mobileScale" | "desktopScale") {
  if (!draft.value) return translate("界面缩放");
  return field === "mobileScale" ? translate("移动端界面缩放") : translate("桌面端与网页缩放");
}

watchEffect(() => {
  for (const field of scaleFields) scales.value[field] = uiSettings.value[field];
  fontScale.value = uiSettings.value.fontScale;
  radius.value = uiSettings.value.radius;
});

const themes = [
  { value: "light", label: "浅色", description: "明亮清晰", icon: IconSun },
  { value: "dark", label: "深色", description: isAdmin.value ? "柔和护眼" : "沉浸创作", icon: IconMoon },
  { value: "system", label: "跟随系统", description: "自动切换", icon: IconDeviceDesktop },
];
const colors = [
  { value: "#409eff", label: "天空蓝" },
  { value: "#6366f1", label: "鸢尾紫" },
  { value: "#a855f7", label: "薰衣紫" },
  { value: "#e34b83", label: "蔷薇粉" },
  { value: "#e89524", label: "琥珀橙" },
  { value: "#18a17c", label: "松石绿" },
];

const resetLabel = computed(() => memberDefaults.value ? translate("主题恢复跟随站点") : translate("恢复默认主题"));

async function resetAppearance() {
  let message = translate("将移除已应用的主题和自定义 CSS，恢复默认界面外观、画布布局与背景、节点聚焦和连线效果。语言和工作区设置会保留。");
  if (draft.value) message = translate("将站点的界面外观、画布布局与背景、节点聚焦和连线效果恢复为产品默认值。保存修改后生效，成员的个人设置会保留。");
  else if (isAdmin.value) message = translate("将恢复后台默认外观，移除个人主题文件和自定义 CSS。当前语言和站点设置会保留。");
  else if (memberDefaults.value) message = translate("将移除已应用的主题和自定义 CSS。界面外观、画布布局与背景、节点聚焦和连线效果将跟随站点，其他偏好会保留。");
  try {
    await ElMessageBox.confirm(message, resetLabel.value, {
      confirmButtonText: translate("确认恢复"), cancelButtonText: translate("取消"), closeOnClickModal: false,
      customClass: "resetThemeDialog",
    });
  } catch { return; }
  resetTheme(draft, !isAdmin.value);
}

function changeColor(value: string | null) {
  if (value) updateUiSettings({ primaryColor: value });
}

// ACT: 圆心固定用视口中心，实际点击坐标由 captureThemeClickPoint 在 change 前写入。
let themeClickPoint = { x: innerWidth / 2, y: innerHeight / 2 };
function captureThemeClickPoint(event: MouseEvent) {
  themeClickPoint = { x: event.clientX, y: event.clientY };
}
function changeTheme(value: string) {
  if (draft.value) {
    updateUiSettings({ theme: value });
    return;
  }
  const { x, y } = themeClickPoint;
  const root = document.documentElement;
  root.style.setProperty("--themeX", `${x}px`);
  root.style.setProperty("--themeY", `${y}px`);
  root.style.setProperty("--themeR", `${Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))}px`);
  if (!document.startViewTransition) {
    updateUiSettings({ theme: value });
    return;
  }
  document.startViewTransition(async () => {
    updateUiSettings({ theme: value });
    await nextTick();
  });
}
</script>

<style lang="scss" scoped>
:global(.el-message-box.resetThemeDialog) {
  zoom: calc(var(--controlZoom) / var(--uiZoom));
  max-width: min(420px, calc(100vw / var(--controlZoom) - 32px));
}

.ui {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 22px;

  .resetTheme {
    color: var(--el-text-color-primary);
    text-decoration: underline;
    text-underline-offset: 3px;
    margin-block: -4px;
    min-height: 28px;
    font-size: 13px;
    @media (any-pointer: coarse) { min-height: 40px; }
  }
  .siteLanguage { width: min(46cqi, 180px); }
  :deep(.languageTrigger) {
    max-width: 55cqi;
    min-height: 32px;
    padding: 4px 0 4px 8px;
    border: 0;
    background: transparent;
    box-shadow: none;
    &:hover { color: var(--el-color-primary); }
  }

  .themeOptions {
    width: min(56cqi, 340px);
    .themeLabel {
      display: flex;
      justify-content: center;
      align-items: center;
      gap: 6px;
      line-height: 1.4;
      white-space: normal;
      overflow-wrap: anywhere;
      svg { flex-shrink: 0; }
    }
  }

  .colorOptions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;

    .colorSwatch {
      display: grid;
      place-items: center;
      position: relative;
      width: 36px;
      height: 36px;
      padding: 0;
      border: 0;
      border-radius: 50%;
      color: white;
      background: transparent;
      cursor: pointer;

      &::before {
        content: "";
        position: absolute;
        inset: 5px;
        border-radius: inherit;
        background: var(--swatchColor);
      }
      &[aria-pressed="true"]::before { outline: 2px solid var(--swatchColor); outline-offset: 2px; }
      &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 1px; }
      svg { position: relative; }
    }
    .el-color-picker { margin-inline-start: 6px; }
  }

  .scaleControl {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 48px;
    align-items: center;
    gap: 20px;
    width: clamp(240px, 42cqi, 360px);
    padding-bottom: 20px;
    padding-inline-start: 20px;
    text-align: end;

    :deep(.el-slider__marks-text) { font-size: 11px; line-height: 1.4; margin-top: 15px; }
    :deep(.el-slider__stop) { background: var(--el-text-color-secondary); }
  }

  @container generalGroup (max-width: 540px) {
    .scaleControl { width: 100%; }
    .themeOptions { width: 100%; }
    .colorOptions {
      width: 100%;
      justify-content: space-between;
      gap: 0;
      .el-color-picker { margin: 0; }
    }
  }

  @container generalGroup (max-width: 320px) {
    :deep(.languageTrigger) { gap: 6px; padding-inline-start: 0; }
    .themeOptions .themeLabel { flex-direction: column; gap: 3px; }
    .colorOptions {
      .colorSwatch { width: clamp(28px, calc((100% - 32px) / 6), 36px); }
      .colorSwatch::before { inset: 7px auto; width: 22px; }
    }
  }

  @container generalGroup (max-width: 224px) {
    .scaleRow {
      position: relative;
      :deep(.rowTitle) { padding-inline-end: 48px; }
      .scaleControl {
        grid-template-columns: minmax(0, 1fr);
        padding-inline: 16px;
        > span { position: absolute; inset-inline-end: 0; top: 14px; }
      }
    }
    :deep(.languageTrigger > svg:first-child) { display: none; }
    .colorOptions {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      justify-items: center;
      .colorSwatch { width: min(100%, 36px); }
    }
  }
}
</style>
