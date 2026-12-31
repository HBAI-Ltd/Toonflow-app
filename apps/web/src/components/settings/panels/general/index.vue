<template>
  <div class="general">
    <siteOverrides v-if="!draft && memberDefaults" />
    <ui v-model="draft">
      <details>
        <settingRow tag="summary" title="画布布局模式" titleId="canvasLayoutTitle" :icon="IconLayoutGrid">
          {{ layout.shortName ? t`类 ${layout.shortName} 布局` : translate(layout.label) }}
        </settingRow>
        <canvasLayoutOptions compact class="layoutChoices" :modelValue="generalSettings.canvasLayoutMode" aria-labelledby="canvasLayoutTitle"
          :style="previewStyle(resolveTheme(uiSettings.theme))"
          @update:modelValue="mode => updateGeneralSettings({ canvasLayoutMode: mode })" />
      </details>

      <details>
        <settingRow tag="summary" title="画布背景" titleId="canvasBackgroundTitle" :icon="IconPhoto">
          <span class="backgroundChips" aria-hidden="true">
            <span class="backgroundSample" :style="previewStyle('light')" />
            <span class="backgroundSample" :style="previewStyle('dark')" />
          </span>
        </settingRow>
        <settingRow v-for="(fields, theme) in canvasBackgroundFields" :key="theme" :title="theme === 'light' ? '浅色模式' : '深色模式'"
          :titleId="fields.background + 'Title'" :icon="theme === 'light' ? IconSun : IconMoon" wide>
          <template #description>
            <span class="backgroundSample" :style="previewStyle(theme)" aria-hidden="true" />
          </template>
          <div class="backgroundControls">
            <el-segmented :options="patterns" :modelValue="generalSettings[fields.pattern]"
              :ariaLabel="theme === 'light' ? '浅色画布图案' : '深色画布图案'"
              @change="value => updateGeneralSettings({ [fields.pattern]: resolveCanvasPattern(value) })">
              <template #default="{ item }">
                <span class="patternLabel"><component :is="item.icon" :size="16" aria-hidden="true" />{{ item.label }}</span>
              </template>
            </el-segmented>
            <span class="colorControl">
              背景色
              <el-color-picker :modelValue="generalSettings[fields.background]" colorFormat="hex"
                :aria-label="theme === 'light' ? '浅色画布背景色' : '深色画布背景色'"
                @change="value => updateGeneralSettings({ [fields.background]: value || defaultCanvasColors[fields.background] })" />
            </span>
            <span class="colorControl" :class="{ hidden: generalSettings[fields.pattern] === 'none' }">
              图案颜色
              <el-color-picker :modelValue="generalSettings[fields.color]" colorFormat="hex"
                :aria-label="theme === 'light' ? '浅色画布图案颜色' : '深色画布图案颜色'"
                @change="value => updateGeneralSettings({ [fields.color]: value || defaultCanvasColors[fields.color] })" />
            </span>
          </div>
        </settingRow>
      </details>

      <details>
        <settingRow tag="summary" title="节点聚焦" titleId="canvasFocusTitle" :icon="IconFocus2" description="高亮关联节点，淡化无关节点和连线" />
        <settingRow title="同步高亮上下游节点" titleId="canvasConnectedNodeHighlightTitle" :icon="IconShare"
          description="选中或拖动节点时，只高亮与它直接相连的上游和下游节点。">
          <el-switch :modelValue="generalSettings.canvasConnectedNodeHighlightEnabled" aria-label="同步高亮上下游节点"
            @change="value => updateGeneralSettings({ canvasConnectedNodeHighlightEnabled: value === true })" />
        </settingRow>
        <settingRow title="淡化无关节点和连线" titleId="canvasDimUnrelatedTitle" :icon="IconContrast2"
          description="选中或拖动节点时，保留当前节点和直接相连的节点与连线，淡化视口内的其余内容。">
          <el-switch :modelValue="generalSettings.canvasDimUnrelatedEnabled" aria-label="淡化无关节点和连线"
            @change="value => updateGeneralSettings({ canvasDimUnrelatedEnabled: value === true })" />
          <template v-if="generalSettings.canvasDimUnrelatedEnabled" #extra>
            <div class="dimOpacity">
              <span>不透明度</span>
              <el-slider
                v-model="dimOpacity"
                :min="0"
                :max="100"
                :step="1"
                :formatTooltip="formatPercentage"
                :formatValueText="formatPercentage"
                aria-label="无关节点和连线的不透明度"
                @change="value => typeof value === 'number' && updateGeneralSettings({ canvasDimUnrelatedOpacity: value })" />
              <span class="opacityValue">{{ dimOpacity }}%</span>
            </div>
          </template>
        </settingRow>
      </details>

      <details>
        <settingRow tag="summary" title="连线与辉光" titleId="canvasEdgeTitle" :icon="IconVectorBezier2">
          {{ glowEnabled ? "实线＋辉光" : "虚线" }}
        </settingRow>
        <settingRow title="连线样式" titleId="canvasEdgeStyleTitle" :icon="IconVectorBezier2" wide>
          <template #description>
            <span :id="edgeStyleHintId">
              选中或拖动节点时，高亮与它直接相连的线条。<br />
              虚线更省资源，实线＋辉光对设备性能要求更高。
            </span>
          </template>
          <el-segmented class="edgeStyles" :options="edgeStyles" :modelValue="generalSettings.canvasEdgeStyle" ariaLabel="连线样式"
            :aria-describedby="edgeStyleHintId"
            @change="value => updateGeneralSettings({ canvasEdgeStyle: value === 'glow' ? 'glow' : 'dashed' })">
            <template #default="{ item }">
              <span class="styleLabel">
                <span class="lineSample" :class="{ glow: item.value === 'glow' }" aria-hidden="true"
                  :style="{ color: lineColor, '--glowColor': generalSettings.canvasEdgeGlowColor }" />
                {{ item.label }}
              </span>
            </template>
          </el-segmented>
        </settingRow>
        <settingRow title="线条颜色" titleId="canvasEdgeColorTitle" :icon="IconColorSwatch" :description="lineColor?.toUpperCase()" wide>
          <el-select class="edgeColorMode" :modelValue="generalSettings.canvasEdgeColorMode" aria-label="线条颜色模式"
            @change="value => updateGeneralSettings({ canvasEdgeColorMode: value })">
            <el-option label="跟随主题色" value="theme" />
            <el-option label="自选颜色" value="custom" />
            <el-option label="不使用高亮颜色" value="none" />
          </el-select>
          <el-color-picker v-if="lineColor" :modelValue="lineColor" colorFormat="hex" aria-label="线条颜色"
            @change="value => updateGeneralSettings(value ? { canvasEdgeColorMode: 'custom', canvasEdgeColor: value } : { canvasEdgeColorMode: 'theme' })" />
        </settingRow>
        <settingRow title="流动动画" titleId="canvasEdgeAnimationTitle" :icon="IconPlayerPlay"
          :description="glowEnabled ? '关闭后，整条连线保留静态辉光。' : '关闭后，虚线保持静止。'">
          <el-switch :modelValue="generalSettings.canvasEdgeAnimationEnabled" aria-label="流动动画"
            @change="value => updateGeneralSettings({ canvasEdgeAnimationEnabled: value === true })" />
        </settingRow>
        <template v-if="glowEnabled">
          <settingRow title="辉光颜色" titleId="canvasEdgeGlowColorTitle" :icon="IconSparkles" :description="generalSettings.canvasEdgeGlowColor.toUpperCase()">
            <el-color-picker :modelValue="generalSettings.canvasEdgeGlowColor" colorFormat="hex" aria-label="辉光颜色"
              @change="value => updateGeneralSettings({ canvasEdgeGlowColor: value || defaultEdgeGlowColor })" />
          </settingRow>
          <settingRow v-if="generalSettings.canvasEdgeAnimationEnabled" title="流光样式" titleId="canvasEdgeGlowStyleTitle" :icon="IconWaveSine" wide>
            <el-segmented class="edgeStyles" :options="glowStyles" :modelValue="generalSettings.canvasEdgeGlowStyle" ariaLabel="流光样式"
              @change="value => updateGeneralSettings({ canvasEdgeGlowStyle: value === 'meteor' ? 'meteor' : 'smooth' })">
              <template #default="{ item }">
                <span class="styleLabel">
                  <span class="glowSample" :class="{ meteor: item.value === 'meteor' }" aria-hidden="true" :style="{ color: generalSettings.canvasEdgeGlowColor }" />
                  {{ item.label }}
                </span>
              </template>
            </el-segmented>
          </settingRow>
          <settingRow v-for="control in visibleGlowControls" :key="control.field" :title="control.title" :titleId="control.field + 'Title'"
            :icon="control.icon" :description="control.description" wide>
            <div class="glowControl">
              <el-slider v-model="glowValues[control.field]" :min="control.min" :max="control.max" :step="control.step"
                :formatTooltip="control.format" :formatValueText="control.format" :aria-label="control.title"
                @change="value => typeof value === 'number' && updateGeneralSettings({ [control.field]: value })" />
              <span>{{ control.format(glowValues[control.field]) }}</span>
            </div>
          </settingRow>
        </template>
      </details>
    </ui>

    <settingGroup title="工作区">
      <!-- 多租户下启动动画不读取账号偏好。 -->
      <settingRow v-if="!publicWeb" title="启动动画" titleId="startupTitle" :icon="IconRocket"
        description="关闭可加快启动速度，可能出现闪屏。下次启动生效。">
        <el-switch :modelValue="uiSettings.startupAnimation" aria-label="启动动画"
          @change="value => updateUiSettings({ startupAnimation: value === true })" />
      </settingRow>
      <settingRow v-if="canSetCloseBehavior" title="关闭主窗口时" titleId="closeBehaviorTitle" :icon="IconWindowMinimize" wide>
        <el-select class="closeBehavior" :modelValue="closeBehavior" :disabled="savingCloseBehavior" aria-label="关闭主窗口时"
          @change="saveCloseBehavior">
          <el-option label="最小化到托盘" value="tray" />
          <el-option label="退出程序" value="quit" />
          <el-option label="每次询问" value="ask" />
        </el-select>
      </settingRow>
      <settingRow title="Agent 通知" titleId="agentNotificationsTitle" :icon="IconBell">
        <template #description>
          窗口未激活时，Agent 完成回答或等待确认会发送通知。
          <template v-if="!draft && !actualPlatform.isDesktop && generalSettings.agentNotificationsEnabled">
            <template v-if="notificationPermission === 'default'">
              浏览器需授权，<el-button class="permissionAction" link type="primary" :loading="requestingPermission" @click="authorizeNotifications">点击授权</el-button>。
            </template>
            <template v-else-if="notificationPermission === 'granted'">浏览器已授权。</template>
            <template v-else-if="notificationPermission === 'denied'">请在浏览器的网站设置中允许通知。</template>
            <template v-else-if="notificationPermission === 'insecure'">浏览器通知需要 HTTPS 或 localhost。</template>
            <template v-else>当前浏览器不支持系统通知。</template>
          </template>
        </template>
        <el-switch :modelValue="generalSettings.agentNotificationsEnabled" aria-label="Agent 通知"
          @change="value => updateGeneralSettings({ agentNotificationsEnabled: value === true })" />
      </settingRow>
      <settingRow v-if="!publicWeb" title="协作显示名称" titleId="collabNameTitle" :icon="IconUserCircle" wide
        description="显示在协作光标旁。留空时使用账号名称，未登录时使用电脑名称。">
        <el-input
          :modelValue="collabNameDraft ?? generalSettings.collabName"
          class="collabNameInput"
          :maxlength="32"
          clearable
          aria-label="协作显示名称"
          @update:modelValue="collabNameDraft = $event"
          @change="saveCollabName"
          @blur="collabNameDraft = undefined" />
      </settingRow>
      <settingRow v-if="!draft" title="素材库文件夹默认展开" titleId="assetFoldersExpandedTitle" :icon="IconFolderOpen"
        description="下次打开素材库时，自动展开所有文件夹。">
        <el-switch :modelValue="generalSettings.assetFoldersExpanded" aria-label="素材库文件夹默认展开"
          @change="value => updateGeneralSettings({ assetFoldersExpanded: value === true })" />
      </settingRow>
      <settingRow v-if="!publicWeb" tag="button" title="默认打开方式" titleId="extensionAssociationsTitle" :icon="IconFileSettings"
        description="按文件类型选择默认扩展。" aria-label="设置默认打开方式" @click="associationsVisible = true" />
    </settingGroup>

    <settingGroup title="画布操作">
      <details v-if="!draft">
        <settingRow tag="summary" title="节点菜单管理" titleId="nodeMenuTitle" :icon="IconMenu2" />
        <nodeMenuSettings />
      </details>
      <details v-if="!draft">
        <settingRow tag="summary" title="画布快捷键" titleId="canvasShortcutsTitle" :icon="IconKeyboard" />
        <canvasShortcuts />
      </details>
      <settingRow title="画布合成优化" titleId="canvasCompositingTitle" :icon="IconBolt"
        description="优化大量节点时的平移和缩放，可能增加显存占用并导致模糊。">
        <el-switch :modelValue="generalSettings.canvasCompositingEnabled" aria-label="画布合成优化"
          @change="value => changeCanvasCompositing(value === true)" />
      </settingRow>
      <settingRow v-if="!draft" title="WebGL 连线渲染" titleId="canvasWebglEdgesTitle" :icon="IconVectorBezier2"
        description="使用 WebGL2 绘制普通连线，减少大量连线时的页面元素。设备不支持或渲染失败时自动切回 SVG。">
        <el-switch :modelValue="generalSettings.canvasWebglEdgesEnabled" aria-label="WebGL 连线渲染"
          @change="value => updateGeneralSettings({ canvasWebglEdgesEnabled: value === true })" />
      </settingRow>
    </settingGroup>

    <extensionAssociationsDialog v-if="!publicWeb" v-model="associationsVisible" />
    <el-dialog v-model="compositingWarningVisible" class="canvasCompositingDialog" width="min(448px, calc(100vw / var(--controlZoom) - 32px))"
      alignCenter appendToBody destroyOnClose @opened="keepOffButton?.ref?.focus()">
      <template #header="{ titleId }">
        <h3 :id="titleId" class="compositingTitle">
          <icon-alert-triangle-filled :size="23" aria-hidden="true" />
          开启画布合成优化？
        </h3>
      </template>
      <div class="compositingWarning">
        <p>开启后，部分设备可能出现严重的显示异常。</p>
        <ul>
          <li><icon-squares :size="18" aria-hidden="true" />节点频繁闪烁、错位或突然消失</li>
          <li><icon-vector-bezier2 :size="18" aria-hidden="true" />节点之间的连线断裂或完全不显示</li>
          <li><icon-layout-off :size="18" aria-hidden="true" />页面错乱，画布一片空白，无法编辑</li>
        </ul>
        <p>如遇异常，请在“通用设置”中立即关闭“画布合成优化”。</p>
      </div>
      <template #footer>
        <div class="compositingActions">
          <el-button ref="keepOffButton" @click="compositingWarningVisible = false">保持关闭</el-button>
          <el-button type="primary" @click="enableCanvasCompositing">继续开启</el-button>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, useId, watchEffect } from "vue";
import { ElMessage, type ButtonInstance } from "element-plus";
import {
  IconRocket, IconWindowMinimize, IconBell, IconFolderOpen, IconUserCircle, IconFileSettings, IconLayoutGrid, IconBolt,
  IconAlertTriangleFilled, IconSquares, IconLayoutOff, IconPhoto, IconFocus2,
  IconVectorBezier2, IconColorSwatch, IconSparkles, IconBlur, IconWaveSine, IconShare, IconContrast2, IconMenu2, IconKeyboard,
  IconArrowsHorizontal, IconGauge, IconSpacingHorizontal, IconPlayerPlay, IconSun, IconMoon, IconSquare, IconGridDots, IconGrid4x4,
} from "@tabler/icons-vue";
import { t, translate } from "@toonflow/i18n/vue";
import { browserOnly } from "@toonflow2/webHook/features";
import { canvasLayouts } from "@/lib/canvasLayouts";
import { resolveTheme } from "@/lib/appearance";
import canvasLayoutOptions from "@/components/canvasLayoutOptions.vue";
import type { SiteDefaults } from "@toonflow/multi-tenant-scaffold/admin/types";
import { canvasBackgroundFields, defaultCanvasColors, defaultEdgeGlowColor, memberDefaults, resolveCanvasPattern, saveSettings, settings } from "@/stores/settings";
import { publicWeb } from "@/stores/multiTenant";
import { getNotificationPermission, requestNotificationPermission } from "@/lib/notification";
import { actualPlatform } from "@/lib/platform";
import ui from "./ui.vue";
import settingGroup from "../../settingGroup.vue";
import settingRow from "../../settingRow.vue";
import { useSettingsEditor } from "./editor";
import siteOverrides from "./siteOverrides.vue";
import canvasShortcuts from "./canvasShortcuts.vue";
import nodeMenuSettings from "./nodeMenuSettings.vue";
import extensionAssociationsDialog from "./extensionAssociationsDialog.vue";

const draft = defineModel<SiteDefaults>();
const { uiSettings, generalSettings, updateGeneralSettings, updateUiSettings } = useSettingsEditor(draft);
const canSetCloseBehavior = computed(() => actualPlatform.isLocalDesktop && !browserOnly && !publicWeb.value && !draft.value);
const closeBehavior = computed(() => {
  const value = settings.value.desktopCloseBehavior;
  return value === "quit" || value === "tray" ? value : "ask";
});
const savingCloseBehavior = ref(false);

async function saveCloseBehavior(value: unknown) {
  if (!canSetCloseBehavior.value || savingCloseBehavior.value || value === closeBehavior.value) return;
  if (value !== "tray" && value !== "quit" && value !== "ask") return;
  savingCloseBehavior.value = true;
  try { await saveSettings(() => ({ desktopCloseBehavior: value })); }
  catch { ElMessage.error("关闭行为保存失败，请稍后重试"); }
  finally { savingCloseBehavior.value = false; }
}

const layout = computed(() => canvasLayouts[generalSettings.value.canvasLayoutMode]);
const patterns = [
  { value: "none", label: "纯色", icon: IconSquare },
  { value: "dots", label: "点阵", icon: IconGridDots },
  { value: "lines", label: "网格", icon: IconGrid4x4 },
];

function previewStyle(theme: keyof typeof canvasBackgroundFields) {
  const { background, pattern, color } = canvasBackgroundFields[theme];
  const settings = generalSettings.value;
  const ink = settings[color];
  const { gap = 12, size = 1 } = uiSettings.value.themeFile?.[theme].canvas ?? {};
  const line = `${ink} ${size}px, transparent ${size}px`;
  const images = {
    none: "none",
    lines: `linear-gradient(${line}), linear-gradient(90deg, ${line})`,
    dots: `radial-gradient(circle, ${line})`,
  };
  return {
    "--canvasPreviewBackground": settings[background],
    "--canvasPreviewPattern": images[settings[pattern]],
    "--canvasPreviewSize": `${gap}px ${gap}px`,
  };
}

const edgeStyleHintId = useId();
const edgeStyles = [{ value: "dashed", label: "虚线" }, { value: "glow", label: "实线＋辉光" }];
const glowStyles = [{ value: "smooth", label: "平滑" }, { value: "meteor", label: "流星" }];
const glowEnabled = computed(() => generalSettings.value.canvasEdgeStyle === "glow");
const lineColor = computed(() => {
  const { canvasEdgeColorMode, canvasEdgeColor } = generalSettings.value;
  if (canvasEdgeColorMode === "none") return undefined;
  return canvasEdgeColorMode === "custom" ? canvasEdgeColor : uiSettings.value.primaryColor;
});
const glowControls = [
  { field: "canvasEdgeGlowSize", title: "光晕大小", icon: IconBlur, min: 1, max: 16, step: 1, format: (value: number) => `${value} px`, description: "" },
  { field: "canvasEdgeTrailLength", title: "拖尾长度", icon: IconArrowsHorizontal, min: 5, max: 80, step: 1, format: formatPercentage, description: "占相邻两段流光间距的比例。" },
  { field: "canvasEdgeFlowSpeed", title: "流光速度", icon: IconGauge, min: 25, max: 300, step: 25, format: (value: number) => `${value / 100}×`, description: "" },
  { field: "canvasEdgeDensity", title: "密集程度", icon: IconSpacingHorizontal, min: 1, max: 6, step: 1, format: (value: number) => t`${value} 段`, description: "每条连线上同时显示的流光数量。" },
] as const;
const visibleGlowControls = computed(() => glowControls.filter(({ field }) => field === "canvasEdgeGlowSize" || generalSettings.value.canvasEdgeAnimationEnabled));
const glowValues = reactive<Record<string, number>>({});
const dimOpacity = ref(generalSettings.value.canvasDimUnrelatedOpacity);
// 拖动时只更新读数，松手后再保存，避免每次滑动都提交完整设置。
watchEffect(() => {
  for (const { field } of glowControls) glowValues[field] = generalSettings.value[field];
  dimOpacity.value = generalSettings.value.canvasDimUnrelatedOpacity;
});
const associationsVisible = ref(false);
const compositingWarningVisible = ref(false);
const keepOffButton = ref<ButtonInstance>();
// 仅在编辑中保留本地草稿，其他时间跟随窗口间同步的设置。
const collabNameDraft = ref<string>();
const notificationPermission = ref(getNotificationPermission());
const requestingPermission = ref(false);

function formatPercentage(value: number) {
  return `${value}%`;
}

function saveCollabName(value: string) {
  collabNameDraft.value = undefined;
  updateGeneralSettings({ collabName: value.trim() });
}

function changeCanvasCompositing(enabled: boolean) {
  if (enabled) compositingWarningVisible.value = true;
  else updateGeneralSettings({ canvasCompositingEnabled: false });
}

function enableCanvasCompositing() {
  updateGeneralSettings({ canvasCompositingEnabled: true });
  compositingWarningVisible.value = false;
}

function refreshNotificationPermission() {
  notificationPermission.value = getNotificationPermission();
}

async function authorizeNotifications() {
  if (requestingPermission.value) return;
  requestingPermission.value = true;
  try { notificationPermission.value = await requestNotificationPermission(); }
  catch { ElMessage.error("请求通知授权失败，请检查浏览器的网站设置"); }
  finally { requestingPermission.value = false; }
}

onMounted(() => { if (!draft.value) window.addEventListener("focus", refreshNotificationPermission); });
onBeforeUnmount(() => window.removeEventListener("focus", refreshNotificationPermission));
</script>

<style lang="scss" scoped>
:global(.el-dialog.canvasCompositingDialog) {
  zoom: calc(var(--controlZoom) / var(--uiZoom));
  --el-dialog-padding-primary: 20px;
}

:global(.canvasCompositingDialog .el-dialog__headerbtn) {
  top: 8px;
  right: 8px;
}

.compositingTitle {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0;
  font-size: 18px;
  line-height: 1.4;
  color: var(--el-text-color-primary);

  svg { flex: none; color: var(--el-color-warning); }
}

.compositingWarning {
  line-height: 1.6;
  p { margin: 0; text-wrap: balance; }
  ul {
    display: grid;
    gap: 10px;
    margin: 12px 0;
    padding: 14px 16px;
    border-radius: var(--el-border-radius-base);
    background: var(--el-fill-color-light);
    color: var(--el-text-color-primary);

    li {
      display: flex;
      gap: 10px;
      svg { flex: none; margin-top: 2px; color: var(--el-text-color-regular); }
    }
  }
}

.compositingActions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 10px;

  .el-button {
    margin: 0;
    padding-inline: 20px;
    min-height: 36px;
    @media (any-pointer: coarse) { min-height: 44px; }
  }
}

.general {
  display: flex;
  flex-direction: column;
  gap: 22px;
  padding-bottom: 8px;

  .permissionAction { padding: 0; font-size: inherit; vertical-align: baseline; }
  .collabNameInput { width: 200px; }
  .edgeColorMode, .closeBehavior { width: 160px; }

  .backgroundSample {
    display: block;
    width: min(100%, 112px);
    height: 30px;
    border: 1px solid var(--el-border-color);
    border-radius: 5px;
    background-color: var(--canvasPreviewBackground);
    background-image: var(--canvasPreviewPattern);
    background-size: var(--canvasPreviewSize);
    background-position: center;
  }

  .backgroundChips {
    display: flex;
    gap: 6px;
    .backgroundSample { width: 40px; height: 24px; }
  }

  .backgroundControls {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px 18px;

    .patternLabel, .colorControl {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .colorControl.hidden { visibility: hidden; }
  }

  .edgeStyles {
    width: min(50cqi, 290px);

    .styleLabel {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      white-space: normal;
      line-height: 1.4;

      .lineSample {
        width: 26px;
        border-top: 2px dashed;
        flex-shrink: 0;
        &.glow {
          border-top-style: solid;
          box-shadow: 0 0 5px 1px var(--glowColor);
        }
      }

      .glowSample {
        flex-shrink: 0;
        width: 38px;
        height: 3px;
        border-radius: 2px;
        background: linear-gradient(90deg, transparent, currentColor, transparent);
        filter: drop-shadow(0 0 3px currentColor);
        &.meteor {
          position: relative;
          height: 10px;
          background: none;

          &::before,
          &::after {
            content: "";
            position: absolute;
          }
          &::before {
            inset: 0;
            background: linear-gradient(90deg, transparent, currentColor 85%);
            clip-path: polygon(0 50%, 58% 39%, 85% 22%, 94% 24%, 100% 50%, 94% 76%, 85% 78%, 58% 61%);
          }
          &::after {
            inset: 4px 2px 4px 45%;
            border-radius: 50%;
            background: linear-gradient(90deg, transparent, color-mix(in srgb, currentColor 40%, white));
          }
        }
      }
    }
  }

  .glowControl {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 48px;
    align-items: center;
    width: clamp(240px, 42cqi, 360px);
    padding-inline-start: 12px;
    gap: 16px;
    text-align: end;
  }

  details {
    .layoutChoices, .nodeMenuSettings, .canvasShortcuts { padding-bottom: 16px; }
  }

  .dimOpacity {
    display: flex;
    align-items: center;
    gap: 16px;
    font-size: 12px;
    color: var(--el-text-color-regular);

    .el-slider { flex: 1; min-width: 0; }
    .opacityValue {
      width: 40px;
      text-align: end;
      font-variant-numeric: tabular-nums;
    }
  }

  @container generalGroup (max-width: 540px) {
    .backgroundSample { width: 100%; }
    .backgroundControls {
      width: 100%;
      justify-content: space-between;
      .colorControl.hidden { display: none; }
    }
    .collabNameInput, .edgeColorMode, .edgeStyles, .glowControl { width: 100%; }
  }
  @container generalGroup (max-width: 480px) {
    .backgroundControls .el-segmented { width: 100%; }
  }
  @container generalGroup (max-width: 310px) {
    .backgroundControls .patternLabel { flex-direction: column; gap: 3px; }
    .edgeStyles .styleLabel { flex-direction: column; padding-block: 4px; }
    .edgeColorMode { min-width: 0; flex: 1; }
  }
}
</style>
