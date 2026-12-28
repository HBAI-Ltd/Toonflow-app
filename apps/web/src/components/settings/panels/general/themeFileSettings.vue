<template>
  <settingRow title="主题文件" titleId="themeFileTitle" :icon="IconFileSettings" wide>
    <template #description>
      <template v-if="savedThemeFile">
        {{ savedThemeFile.name }}
        <el-button link size="small" @click="updateUiSettings({ themeFile: undefined })">移除主题文件</el-button>
      </template>
      <template v-else>支持 .theme.json 文件</template>
      <el-button link size="small" @click="openThemeDialog(currentTheme, true)">自定义 CSS</el-button>
    </template>
    <div class="themeActions">
      <input ref="fileInput" type="file" accept=".theme.json,.json,application/json" hidden @change="loadFile" />
      <el-button :icon="IconUpload" :loading="loading" @click="fileInput?.click()">导入</el-button>
      <el-button :icon="IconDownload" :loading="downloading" @click="downloadTheme(currentTheme)">导出</el-button>
      <el-button :icon="IconCopy" @click="copyPrompt">复制生成提示词</el-button>
      <el-button type="primary" :icon="IconSparkles" :disabled="!!agentLimit" @click="agentVisible = true">AI 修改主题</el-button>
    </div>
    <template v-if="agentLimit || showPrompt" #extra>
      <el-text v-if="agentLimit" type="info" size="small">{{ agentLimit }}</el-text>
      <el-input v-if="showPrompt" type="textarea" :rows="5" readonly :modelValue="themePrompt(currentTheme)" aria-label="主题生成提示词" @focus="selectPrompt" />
    </template>
  </settingRow>
  <themeAgentDialog v-if="agentVisible" v-model="agentVisible" :theme="currentTheme" @apply="applyTheme" @download="downloadTheme" />
  <el-dialog v-model="dialogVisible" class="themeCssDialog" :title="cssSource === undefined ? '导入主题' : '自定义 CSS'"
    width="min(640px, calc(100vw / var(--controlZoom) - 32px))" alignCenter appendToBody destroyOnClose
    :closeOnClickModal="false" @closed="pendingTheme = undefined">
    <span v-if="cssSource === undefined">确认应用主题「{{ pendingTheme?.name }}」？</span>
    <div v-else class="cssEditor">
      <p>「{{ pendingTheme?.name }}」仅支持分区样式，例如 <code>[data-theme-part="sidebar"] .sidebarItem</code>。主色、字号、缩放、圆角、画布布局与背景、连线由通用设置控制。</p>
      <el-input v-model="cssSource" type="textarea" resize="none" dir="ltr" :spellcheck="false" aria-label="自定义 CSS 代码" />
      <p>请只应用可信的 CSS，不支持外部资源。</p>
    </div>
    <template #footer>
      <el-button @click="dialogVisible = false">取消</el-button>
      <el-button type="primary" @click="confirmTheme">确认应用</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, ref, shallowRef } from "vue";
import { ElMessage } from "element-plus";
import { IconCopy, IconDownload, IconFileSettings, IconSparkles, IconUpload } from "@tabler/icons-vue";
import { disabledReason } from "@toonflow2/webHook/features";
import { writeClipboardText } from "@/lib/clipboard";
import saveFile from "@/lib/saveFile";
import { baseThemeColors, parseThemeFile, themeFileLimit, themePrompt, type ThemeFile } from "@/lib/themeFile";
import { publicWeb } from "@/stores/multiTenant";
import { modelChoices, modelChoicesStatus, savedThemeFile, updateUiSettings } from "@/stores/settings";
import settingRow from "../../settingRow.vue";

const themeAgentDialog = defineAsyncComponent(() => import("./themeAgentDialog.vue"));
const agentVisible = ref(false);
const fileInput = ref<HTMLInputElement>();
const loading = ref(false);
const downloading = ref(false);
const showPrompt = ref(false);
const pendingTheme = shallowRef<ThemeFile>();
const dialogVisible = ref(false);
const cssSource = ref<string>();
const agentLimit = computed(() => {
  if (publicWeb.value) return "多租户模式暂不支持内置主题助手，可复制提示词给其他 AI。";
  return disabledReason("agent") || modelChoicesStatus.value || (!modelChoices.value.length ? "请先在文本模型设置中配置模型。" : "");
});

const currentTheme = computed<ThemeFile>(() => savedThemeFile.value ?? {
  schemaVersion: 1, id: "toonflow", name: "Toonflow", author: "", version: "1.0.0", description: "", ...baseThemeColors,
});

function openThemeDialog(themeFile: ThemeFile, editCss = !!themeFile.customCss?.trim()) {
  pendingTheme.value = themeFile;
  cssSource.value = editCss ? themeFile.customCss ?? "" : undefined;
  dialogVisible.value = true;
}

function confirmTheme() {
  const theme = pendingTheme.value;
  if (!theme) return;
  if (cssSource.value === undefined) return applyTheme(theme);
  try {
    const customCss = cssSource.value.trim() ? cssSource.value : undefined;
    applyTheme(parseThemeFile(JSON.stringify({ ...theme, customCss })));
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "主题样式无效");
  }
}

function applyTheme(themeFile: ThemeFile) {
  updateUiSettings({ themeFile });
  dialogVisible.value = false;
  agentVisible.value = false;
  showPrompt.value = false;
}

async function loadFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || loading.value) return;
  loading.value = true;
  try {
    if (!/\.theme\.json$/i.test(file.name) || file.size > themeFileLimit) throw new Error("请选择不超过 128 KB 的 .theme.json 文件");
    openThemeDialog(parseThemeFile(await file.text()));
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "读取主题文件失败");
  } finally {
    loading.value = false;
  }
}

async function downloadTheme(theme: ThemeFile) {
  if (downloading.value) return;
  downloading.value = true;
  try {
    let file = new Blob([JSON.stringify(theme, null, 2)], { type: "application/json" });
    if (file.size > themeFileLimit) file = new Blob([JSON.stringify(theme)], { type: "application/json" });
    if (file.size > themeFileLimit) throw new Error("主题超过 128 KB，请精简自定义 CSS 后导出");
    await saveFile(file, `${theme.id}.theme.json`);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "导出主题文件失败");
  } finally {
    downloading.value = false;
  }
}

async function copyPrompt() {
  const prompt = themePrompt(currentTheme.value);
  try {
    await writeClipboardText(prompt);
    showPrompt.value = false;
    ElMessage.success("已复制主题生成提示词和当前配置");
  } catch {
    showPrompt.value = true;
    ElMessage.error("复制失败，请手动复制下方提示词");
  }
}

function selectPrompt(event: FocusEvent) {
  if (event.target instanceof HTMLTextAreaElement) event.target.select();
}
</script>

<style scoped lang="scss">
:global(.el-dialog.themeCssDialog) {
  zoom: calc(var(--controlZoom) / var(--uiZoom));
}

.el-button.is-link {
  color: var(--el-text-color-primary);
  text-decoration: underline;
  text-underline-offset: 3px;
  margin-inline-start: 6px;
}

.cssEditor {
  display: grid;
  gap: 12px;
  max-height: min(60dvh, calc(var(--appContentHeight) * var(--uiZoom) / var(--controlZoom) - 128px));
  overflow: auto;
  p { margin: 0; line-height: 1.55; }
  :deep(textarea) {
    height: clamp(130px, 38dvh, 400px);
    font: 13px/1.65 var(--themeCodeFontFamily, monospace);
    tab-size: 2;
  }
}

.themeActions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;

  .el-button {
    margin: 0;
    padding-inline: 10px;
  }

  @container generalGroup (max-width: 540px) {
    display: grid;
    width: 100%;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    .el-button { min-height: 36px; height: auto; white-space: normal; }
  }

  @container generalGroup (max-width: 308px) {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
