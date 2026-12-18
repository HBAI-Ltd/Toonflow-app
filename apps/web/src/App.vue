<template>
  <el-config-provider :locale="elementLocale">
    <config-provider :globalConfig="tdesignLocale">
      <appTitleBar v-if="titleBarPlatform" :platform="titleBarPlatform" />
      <!-- 换页不做渐变：渐变要先把旧页面淡到全透明再建新页面，中间必然空白。
        工作区和首页都常驻，来回切换只是把页面放回去；首页重建一次要一百多毫秒，换页会卡一下。 -->
      <router-view v-slot="{ Component: currentComponent }">
        <keep-alive include="workspaceHost,home">
          <component :is="currentComponent" />
        </keep-alive>
      </router-view>
      <generationCostDialog v-if="costPrompt" :key="costPrompt.key" :modelValue="true" v-bind="costPrompt.props"
        @update:modelValue="costPrompt.setVisible" @confirm="costPrompt.confirm" />
      <loadingPage v-model:visible="workspaceStore.projectLoadingVisible" v-model:drawn="workspaceStore.projectLoadingDrawn" :active="workspaceStore.projectLoading" />
      <ffmpegRequired v-if="!publicWeb" />
      <updateBox
        v-if="updateBoxBuild && !installFailure"
        v-model="updateBoxVisible"
        :version="updateBoxBuild.version"
        :buildCode="updateBoxBuild.hash"
        @dismiss="rememberUpdateBox" />
      <el-dialog v-if="installFailure" v-model="installFailureVisible" title="更新未成功" width="min(520px, 92vw)" alignCenter appendToBody :closeOnClickModal="false">
        <div v-if="installFailure" class="installFailureContent">
          <p class="failureMessage">{{ installFailure.message }}</p>
          <dl class="failureVersions">
            <div>
              <dt>当前运行版本</dt>
              <dd><strong>{{ installFailure.currentVersion ? `v${installFailure.currentVersion}` : "未知版本" }}</strong><code>{{ installFailure.currentHash || "构建标识未知" }}</code></dd>
            </div>
            <div>
              <dt>本次更新目标</dt>
              <dd><strong>{{ installFailure.targetVersion ? `v${installFailure.targetVersion}` : "未知版本" }}</strong><code>{{ installFailure.targetHash || "构建标识未知" }}</code></dd>
            </div>
          </dl>
          <p class="failureHint">请前往 GitHub 最新发布页或官网 toonflow.net，选择适合当前系统的完整安装包，关闭客户端后重新安装。</p>
        </div>
        <template #footer>
          <el-button @click="installFailureVisible = false">稍后</el-button>
          <el-button tag="a" href="https://toonflow.net" target="_blank" rel="noopener noreferrer">前往官网</el-button>
          <el-button tag="a" type="primary" :href="installFailure.downloadUrl" target="_blank" rel="noopener noreferrer">前往下载页</el-button>
        </template>
      </el-dialog>
    </config-provider>
  </el-config-provider>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch, watchEffect } from "vue";
import { useZIndex } from "element-plus";
import { elementLocales } from "@toonflow/i18n/elementPlus";
import { ConfigProvider, type GlobalConfigProvider } from "tdesign-vue-next";
import tdesignZhCn from "tdesign-vue-next/es/locale/zh_CN";
import tdesignZhTw from "tdesign-vue-next/es/locale/zh_TW";
import tdesignEn from "tdesign-vue-next/es/locale/en_US";
import tdesignJa from "tdesign-vue-next/es/locale/ja_JP";
import tdesignRu from "tdesign-vue-next/es/locale/ru_RU";
import tdesignKo from "tdesign-vue-next/es/locale/ko_KR";
import tdesignAr from "tdesign-vue-next/es/locale/ar_KW";
import { locale } from "@toonflow/i18n/vue";
import type { updateSnapshot } from "@toonflow/contracts/desktop";
import { chatLocale } from "@/lib/i18n";
import { actualPlatform, isMobile, titleBarPlatform } from "@/lib/platform";
import { uiSettings } from "@/stores/settings";
import { desktopUpdateSnapshot, stopDesktopUpdateObservation } from "@/stores/desktopUpdate";
import { useWorkspaceStore } from "@/stores/workspace";
import { publicWeb } from "@/stores/multiTenant";
import loadingPage from "@/components/loadingPage.vue";
import generationCostDialog from "@/components/generationCostDialog.vue";
import { useMediaCostReminder } from "@/lib/mediaCostReminder";
import { useMcpControl } from "@/lib/mcpControl";
import { useProviderBalances } from "@/lib/providerBilling";
import ffmpegRequired from "@/components/settings/ffmpegRequired.vue";
import appTitleBar from "@/components/appTitleBar.vue";
import updateBox from "@/components/updateBox/index.vue";
import { useUpdateBox } from "@/components/updateBox/useUpdateBox";
import "element-plus/theme-chalk/dark/css-vars.css";

if (!publicWeb.value) useMcpControl();
// 余额显示在标题栏，首页也看得到，订阅放在应用这一层。
useProviderBalances();
const workspaceStore = useWorkspaceStore();
const costPrompt = useMediaCostReminder();

// ACT: TDesign 缺少的语言使用英语基底，聊天控件由应用字典补齐。
const tdesignLocales = {
  "zh-CN": tdesignZhCn, "zh-TW": tdesignZhTw, en: tdesignEn, ja: tdesignJa, ru: tdesignRu, vi: tdesignEn, th: tdesignEn, ko: tdesignKo, hi: tdesignEn,
  id: tdesignEn, ms: tdesignEn, fil: tdesignEn, bn: tdesignEn, ur: tdesignEn, ta: tdesignEn, te: tdesignEn, mr: tdesignEn, pa: tdesignEn, ar: tdesignAr, fa: tdesignEn, tr: tdesignEn, pt: tdesignEn,
};
const elementLocale = computed(() => elementLocales[locale.value]);
// ACT: TDesign 自带语言包声明为 readonly，而 ConfigProvider 的只读使用接口声明为可写。
const tdesignLocale = computed(() => ({ ...tdesignLocales[locale.value], chat: chatLocale.value }) as unknown as GlobalConfigProvider);

const { updateBoxVisible, updateBoxBuild, showUpdateBox, rememberUpdateBox } = useUpdateBox();
const installFailureVisible = ref(false);
const installFailure = shallowRef<updateSnapshot["installFailure"]>();
const shownInstallAttempts = new Set<string>();

watch(desktopUpdateSnapshot, snapshot => {
  if (!actualPlatform.isDesktop || !snapshot) return;
  if (snapshot.installFailure) {
    installFailure.value = snapshot.installFailure;
    updateBoxVisible.value = false;
    const attemptId = snapshot.installFailure.attemptId;
    if (shownInstallAttempts.has(attemptId)) return;
    shownInstallAttempts.add(attemptId);
    // ACT: 同一 WebView 刷新后仍不重复提醒；退出客户端后新会话可再次提醒。
    try {
      const key = `desktopUpdateFailure:${attemptId}`;
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch { /* 存储不可用时仍按当前页面去重。 */ }
    installFailureVisible.value = true;
    return;
  }
  if (!snapshot.version || !snapshot.hash || snapshot.channel === "dev") return;
  if (installFailure.value) {
    if (snapshot.error || snapshot.updating || snapshot.version !== installFailure.value.targetVersion || snapshot.hash !== installFailure.value.targetHash) return;
    installFailure.value = undefined;
    installFailureVisible.value = false;
  }
  showUpdateBox(snapshot.version, snapshot.hash);
}, { immediate: true });

function preventPageZoom(event: WheelEvent) {
  if (event.ctrlKey || event.metaKey) event.preventDefault();
}
function preventPageZoomShortcut(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && !event.altKey && ["+", "=", "-", "0"].includes(event.key)) event.preventDefault();
}
// 文件拖到不接收文件的地方（对话记录、浮层、空白处等）松手时，浏览器默认打开这个文件，整个应用被替换掉。
// 接收文件的区域在自己的 dragover、drop 里取消默认行为；冒泡到窗口仍没人接收的，显示为不可放下，并拦下放下动作。文件选择框保留原生拖入。
function preventFileDrop(event: DragEvent) {
  if (event.defaultPrevented || !event.dataTransfer?.types.includes("Files") || (event.target instanceof HTMLInputElement && event.target.type === "file")) return;
  event.preventDefault();
  if (event.type === "dragover") event.dataTransfer.dropEffect = "none";
}
// 仅取消浏览器默认缩放，继续传递事件供 Vue Flow 缩放画布。
window.addEventListener("wheel", preventPageZoom, { capture: true, passive: false });
// 画布在捕获阶段先处理自己的快捷键，再在冒泡阶段取消浏览器缩放。
window.addEventListener("keydown", preventPageZoomShortcut);
window.addEventListener("dragover", preventFileDrop);
window.addEventListener("drop", preventFileDrop);
onBeforeUnmount(() => {
  stopDesktopUpdateObservation();
  window.removeEventListener("wheel", preventPageZoom, true);
  window.removeEventListener("keydown", preventPageZoomShortcut);
  window.removeEventListener("dragover", preventFileDrop);
  window.removeEventListener("drop", preventFileDrop);
});

// 页面高度按标题栏扣减，手机端没有标题栏，变量为 0。
document.documentElement.style.setProperty("--titleBarHeight", titleBarPlatform ? "40px" : "0px");

const { currentZIndex } = useZIndex();
// vue-stream-markdown 复用这个浮层容器，避免每次打开弹窗都修改整页继承的样式。
const markdownOverlay = document.getElementById("stream-markdown-overlay")!;
watchEffect(() => markdownOverlay.style.setProperty("--markdown-tooltip-z-index", String(currentZIndex.value + 1)));

watchEffect(() => {
  if (!isMobile) return;
  const scale = uiSettings.value.mobileScale / 100;
  // ACT: 移动端视口比例由设置统一控制，避免输入聚焦自动放大后无法还原；画布仍由 Vue Flow 缩放。
  document.querySelector('meta[name="viewport"]')?.setAttribute("content", `width=device-width, initial-scale=${scale}, minimum-scale=${scale}, maximum-scale=${scale}, user-scalable=no`);
});

</script>

<style lang="scss">
html {
  --canvasGridBackground: var(--el-bg-color);
  background-color: var(--el-bg-color);
  color: var(--el-text-color-primary);

  &[theme-mode="light"] {
    --canvasGridBackground: var(--el-bg-color-page);
  }
}

.installFailureContent {
  .failureMessage {
    margin: 0;
    max-height: 160px;
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    color: var(--el-color-danger);
    line-height: 1.7;
  }

  .failureVersions {
    margin: 20px 0;
    padding: 14px;
    display: grid;
    gap: 16px;
    border-radius: var(--ui-radius);
    background: var(--el-fill-color-light);

    > div {
      dt { margin-bottom: 6px; color: var(--el-text-color-secondary); }
      dd {
        margin: 0;
        display: flex;
        flex-direction: column;
        gap: 5px;
        code { font-size: 12px; overflow-wrap: anywhere; }
      }
    }
  }

  .failureHint { margin: 0; line-height: 1.7; }
}

// ACT: RTL 只改变界面阅读方向，画布坐标、代码和技术值保留从左到右。
.vue-flow,
pre,
code,
input[type="url"],
input[type="email"],
input[type="password"],
input[type="number"],
input[inputmode="numeric"],
input[inputmode="decimal"],
.projectPath,
.locationPath {
  direction: ltr;
  unicode-bidi: isolate;
}

// 主题切换圆形扩散动效，坐标由触发点写入 --themeX/--themeY/--themeR。
::view-transition-old(root),
::view-transition-new(root) {
  animation: none;
  mix-blend-mode: normal;
}

::view-transition-new(root) {
  animation: themeReveal 0.4s ease-in forwards;
}

@keyframes themeReveal {
  from {
    clip-path: circle(0 at var(--themeX) var(--themeY));
  }
  to {
    clip-path: circle(var(--themeR) at var(--themeX) var(--themeY));
  }
}

.vue-flow {
  --vf-node-bg: var(--el-bg-color-overlay);
  --vf-node-text: var(--el-text-color-primary);
  --vf-node-color: var(--el-border-color-darker);
  --vf-connection-path: var(--el-text-color-secondary);
  --vf-handle: var(--el-text-color-secondary);

  .vue-flow__background { background-color: var(--canvasGridBackground); }

  html[theme-mode="light"] & {
    .vue-flow__node {
      .contentCard,
      .groupNode {
        border-color: color-mix(in srgb, var(--el-text-color-regular) 70%, var(--el-border-color));

        &.selected {
          border-color: color-mix(in srgb, var(--el-color-primary) 40%, var(--el-text-color-primary));
          outline: 1px solid var(--el-color-primary);
        }
      }

      .groupLabel { color: var(--el-text-color-regular); }
    }
  }

  .vue-flow__minimap {
    background-color: var(--el-bg-color);
  }
}
</style>
