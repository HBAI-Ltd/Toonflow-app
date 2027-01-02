<template>
  <div class="general">
    <ui />
    <section v-if="!publicWeb" class="settingSection" aria-labelledby="extensionAssociationsTitle">
      <div class="settingHeader">
        <div class="settingInfo">
          <h3 id="extensionAssociationsTitle">默认打开方式</h3>
          <p class="description">按文件类型选择默认扩展。</p>
        </div>
        <el-button size="small" aria-label="设置默认打开方式" @click="associationsVisible = true">设置</el-button>
      </div>
    </section>
    <section class="settingSection" aria-labelledby="startupTitle">
      <div class="settingHeader">
        <div class="settingInfo">
          <h3 id="startupTitle">启动动画</h3>
          <p class="description">启动时播放动画。关闭可加快启动速度，可能出现闪屏，下次启动生效。</p>
        </div>
        <el-switch
          :modelValue="uiSettings.startupAnimation"
          aria-label="启动动画"
          @change="(value) => updateUiSettings({ startupAnimation: value === true })" />
      </div>
    </section>
    <section class="settingSection" aria-labelledby="agentNotificationsTitle">
      <div class="settingHeader">
        <div class="settingInfo">
          <h3 id="agentNotificationsTitle">Agent 通知</h3>
          <p class="description">
            窗口未激活时，Agent 完成回答或等待确认会发送通知。
            <template v-if="!actualPlatform.isDesktop && generalSettings.agentNotificationsEnabled">
              <template v-if="notificationPermission === 'default'">
                浏览器需授权，<el-button class="permissionAction" link type="primary" :loading="requestingPermission" @click="authorizeNotifications">点击授权</el-button>。
              </template>
              <template v-else-if="notificationPermission === 'granted'">浏览器已授权。</template>
              <template v-else-if="notificationPermission === 'denied'">请在浏览器的网站设置中允许通知。</template>
              <template v-else-if="notificationPermission === 'insecure'">浏览器通知需要 HTTPS 或 localhost。</template>
              <template v-else>当前浏览器不支持系统通知。</template>
            </template>
          </p>
        </div>
        <el-switch
          :modelValue="generalSettings.agentNotificationsEnabled"
          aria-label="Agent 通知"
          @change="(value) => updateGeneralSettings({ agentNotificationsEnabled: value === true })" />
      </div>
    </section>
    <section v-if="currentUser?.role !== 'user'" class="settingSection" aria-labelledby="assetFoldersExpandedTitle">
      <div class="settingHeader">
        <div class="settingInfo">
          <h3 id="assetFoldersExpandedTitle">素材库文件夹默认展开</h3>
          <p class="description">打开素材库时展开全部文件夹。关闭后默认收起，下次打开素材库生效。</p>
        </div>
        <el-switch
          :modelValue="generalSettings.assetFoldersExpanded"
          aria-label="素材库文件夹默认展开"
          @change="(value) => updateGeneralSettings({ assetFoldersExpanded: value === true })" />
      </div>
    </section>
    <section class="settingSection" aria-labelledby="canvasCompositingTitle">
      <div class="settingHeader">
        <div class="settingInfo">
          <h3 id="canvasCompositingTitle">画布合成优化</h3>
          <p class="description">优化大量节点时的平移和缩放，可能增加显存占用并导致模糊，立即生效。</p>
        </div>
        <el-switch
          :modelValue="generalSettings.canvasCompositingEnabled"
          aria-label="画布合成优化"
          @change="(value) => updateGeneralSettings({ canvasCompositingEnabled: value === true })" />
      </div>
    </section>
    <section class="settingSection" aria-labelledby="canvasEdgeAnimationTitle">
      <div class="settingHeader">
        <div class="settingInfo">
          <h3 id="canvasEdgeAnimationTitle">节点连线动画</h3>
          <p class="description">选中或拖动节点时，与它直接相连的线条显示流动动画。关闭仍保留高亮，立即生效。</p>
        </div>
        <el-switch
          :modelValue="generalSettings.canvasEdgeAnimationEnabled"
          aria-label="节点连线动画"
          @change="(value) => updateGeneralSettings({ canvasEdgeAnimationEnabled: value === true })" />
      </div>
    </section>
    <section class="settingSection" aria-labelledby="canvasEdgeColorTitle">
      <div class="settingHeader">
        <div class="settingInfo">
          <h3 id="canvasEdgeColorTitle">节点连线高亮颜色</h3>
          <p class="description">设置选中或拖动节点时，与它直接相连的线条的高亮颜色，立即生效。</p>
        </div>
        <div class="edgeColorControls">
          <el-select
            :modelValue="generalSettings.canvasEdgeColorMode"
            aria-label="节点连线颜色模式"
            @change="(value) => updateGeneralSettings({ canvasEdgeColorMode: value })">
            <el-option label="不使用高亮颜色" value="none" />
            <el-option label="跟随主题色" value="theme" />
            <el-option label="自选颜色" value="custom" />
          </el-select>
          <el-color-picker
            v-if="generalSettings.canvasEdgeColorMode === 'custom'"
            :modelValue="generalSettings.canvasEdgeColor"
            colorFormat="hex"
            aria-label="节点连线自选颜色"
            @change="(value) => updateGeneralSettings({ canvasEdgeColor: value || defaultUiSettings.primaryColor })" />
        </div>
      </div>
    </section>
    <nodeMenuSettings class="settingSection toolSection" />
    <canvasShortcuts class="settingSection toolSection" />
    <extensionAssociationsDialog v-if="!publicWeb" v-model="associationsVisible" />
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import { defaultUiSettings, generalSettings, uiSettings, updateGeneralSettings, updateUiSettings } from "@/stores/settings";
import { currentUser, publicWeb } from "@/stores/multiTenant";
import { getNotificationPermission, requestNotificationPermission } from "@/lib/notification";
import { actualPlatform } from "@/lib/platform";
import ui from "./ui.vue";
import canvasShortcuts from "./canvasShortcuts.vue";
import nodeMenuSettings from "./nodeMenuSettings.vue";
import extensionAssociationsDialog from "./extensionAssociationsDialog.vue";

const associationsVisible = ref(false);
const notificationPermission = ref(getNotificationPermission());
const requestingPermission = ref(false);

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

onMounted(() => window.addEventListener("focus", refreshNotificationPermission));
onBeforeUnmount(() => window.removeEventListener("focus", refreshNotificationPermission));
</script>

<style lang="scss" scoped>
.general {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 2px 4px 12px;

  .settingSection {
    position: relative;
    min-width: 0;
    padding: 18px 20px;
    overflow: hidden;
    border: 1px solid var(--consoleLine);
    border-radius: 12px;
    background: linear-gradient(115deg, var(--consolePanel), color-mix(in srgb, var(--el-bg-color-overlay) 92%, transparent));
    box-shadow: inset 0 1px 0 color-mix(in srgb, var(--el-color-white) 5%, transparent);
    transition: border-color 180ms ease, box-shadow 180ms ease;

    &::before {
      position: absolute;
      top: 18px;
      bottom: 18px;
      left: 0;
      width: 2px;
      border-radius: 2px;
      background: linear-gradient(to bottom, var(--el-color-primary), var(--consoleSpectrum));
      box-shadow: 0 0 10px var(--consoleGlow);
      content: "";
      opacity: 0.7;
    }

    &::after {
      position: absolute;
      top: 0;
      right: 0;
      width: 28px;
      height: 28px;
      border-top: 1px solid var(--el-color-primary);
      border-right: 1px solid var(--el-color-primary);
      border-radius: 0 12px 0 0;
      content: "";
      opacity: 0.35;
      pointer-events: none;
    }

    &:hover {
      border-color: color-mix(in srgb, var(--el-color-primary) 38%, var(--consoleLine));
      box-shadow: 0 8px 24px color-mix(in srgb, var(--consoleGlow) 45%, transparent);
    }

    .settingHeader {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 24px;

      > .el-switch { flex-shrink: 0; }

      .edgeColorControls {
        display: flex;
        align-items: center;
        gap: 12px;
        flex-shrink: 0;

        .el-select { width: 140px; }
      }

      .settingInfo {
        min-width: 0;

        h3 {
          display: flex;
          align-items: center;
          gap: 8px;
          margin: 0;
          color: var(--el-text-color-primary);
          font-size: 14px;
          font-weight: 600;

          &::before {
            width: 5px;
            height: 5px;
            border: 1px solid var(--el-color-primary);
            content: "";
            transform: rotate(45deg);
          }
        }

        .description {
          margin: 7px 0 0;
          color: var(--el-text-color-secondary);
          font-size: 12px;
          line-height: 1.65;

          .permissionAction {
            padding: 0;
            font-size: inherit;
            vertical-align: baseline;
          }
        }
      }
    }
  }

  .toolSection { padding: 20px; }

  @media (max-width: 700px) {
    gap: 10px;
    padding-inline: 0;

    .settingSection,
    .toolSection { padding: 16px; }

    .settingSection .settingHeader {
      flex-wrap: wrap;
      gap: 14px;

      .settingInfo { flex: 1 1 210px; }
      .edgeColorControls { max-width: 100%; }
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .settingSection { transition: none; }
  }
}
</style>
