<template>
  <p v-if="unavailable" class="importLimit">{{ unavailable }}</p>
  <el-button v-else class="importTrigger" link type="primary" aria-haspopup="dialog" :icon="IconFileImport" :disabled="disabled" @click="visible = true">
    从第三方导入画布
  </el-button>
  <el-dialog v-model="visible" class="canvasImportDialog" :width="dialogWidth" title="导入画布" alignCenter appendToBody destroyOnClose
    :closeOnClickModal="!sessionId && !busy" :closeOnPressEscape="!sessionId && !busy" :showClose="!saving" @closed="reset">
    <template #header="{ titleId }">
      <div class="importHeader">
        <h2 :id="titleId">
          <platformFavicon v-if="sessionId" :key="selected" :platform="platform" :size="26" />
          <icon-file-import v-else :size="22" aria-hidden="true" />
          {{ sessionId ? platform?.name : "导入画布" }}
        </h2>
        <ol class="importSteps" aria-label="导入步骤">
          <li v-for="(name, index) in steps" :key="name" :aria-current="index === step ? 'step' : undefined" :class="{ complete: index < step }">
            <span class="stepNumber"><icon-check v-if="index < step" :size="13" stroke="2.5" aria-hidden="true" /><template v-else>{{ index + 1 }}</template></span>
            {{ name }}
          </li>
        </ol>
      </div>
    </template>
    <div class="importContent" :aria-busy="busy">
      <el-alert v-if="unavailable" :title="unavailable" type="info" :closable="false" showIcon />
      <sourceForm v-if="!embedded" v-model:platform="selected" :loadIcons="!unavailable" :disabled="!!unavailable || busy || !!disabled" @update:platform="error = ''" />
      <div v-else class="importPreview">
        <div class="importStage">
          <div v-if="canvas" class="previewTabs" role="group" aria-label="对比画布">
            <el-button text :type="!showOriginal ? 'primary' : 'default'" :aria-pressed="!showOriginal" @click="showOriginal = false">检测结果</el-button>
            <el-button text :type="showOriginal ? 'primary' : 'default'" :aria-pressed="showOriginal" @click="showOriginal = true">原画布</el-button>
          </div>
          <browserPanel v-show="!canvas || showOriginal" :key="sessionId" class="importBrowser" :embedded="embedded" :active="visible && !canvas" :live="true"
            :interactive="!busy && !canvas" @connection="connection = $event" />
          <graphPreview v-if="canvas && !showOriginal" :canvas="canvas" />
        </div>
        <detectionChat v-show="!confirming" :key="sessionId + 'chat'" :messages="messages" :busy="busy" :assisting="assisting" :canvas="canvas"
          :disabled="!visible || confirming || !!disabled || !!unavailable || (!canvas && connection !== 'live')" @send="readCanvas">
          <ul v-if="canvas?.warnings.length" class="detectionWarnings">
            <li v-for="warning in canvas.warnings" :key="warning">{{ warning }}</li>
          </ul>
        </detectionChat>
        <importSummary v-if="confirming && canvas" :canvas="canvas">
          <div v-if="progress" class="writeProgress" role="status">
            <p>{{ stopping ? "正在停止导入…" : progress.done === progress.total ? "正在保存画布…" : "正在导入节点" }}<span>{{ progress.done }} / {{ progress.total }}</span></p>
            <el-progress :percentage="progress.total ? Math.floor(progress.done * 100 / progress.total) : 100" :showText="false" />
          </div>
          <div v-else class="destination">
            <div class="destinationLabel">项目位置</div>
            <el-input v-if="canEnterPath" v-model="destination" :prefixIcon="IconFolder" size="large" aria-label="空文件夹路径" placeholder="选择或粘贴空文件夹路径"
              :disabled="busy" autocomplete="off" clearable @input="error = ''" @keydown.enter.prevent="submit">
              <template #suffix>
                <el-button text size="small" :disabled="busy" @click="chooseFolder">浏览</el-button>
              </template>
            </el-input>
            <el-button v-else :icon="IconFolder" :disabled="busy" class="chooseFolder" :title="destination" @click="chooseFolder">{{ destination || "选择空文件夹" }}</el-button>
            <p>导入后将在这里创建并打开新项目。</p>
          </div>
        </importSummary>
      </div>
      <el-alert v-if="error" :title="error" type="error" :closable="false" showIcon />
    </div>
    <template #footer>
      <div class="importActions">
        <el-button v-if="sessionId && !progress" text :icon="IconArrowLeft" :disabled="busy" @click="back">{{ confirming ? "返回检测" : canvas ? "返回浏览" : "选择来源" }}</el-button>
        <div v-if="!sessionId && !unavailable" class="browserChoice">
          <el-checkbox v-model="preferExisting" :disabled="busy">使用浏览器里的登录状态</el-checkbox>
          <el-popover trigger="click" placement="top-start" :width="290" title="需要重新登录吗？">
            <template #reference>
              <el-button text circle :icon="IconInfoCircle" aria-label="了解登录方式" />
            </template>
            已在 Chrome 或 Edge 登录并允许连接时，通常无需再扫码。取消勾选或无法连接时，使用 Toonflow 单独保存的登录状态。
          </el-popover>
        </div>
        <p v-else-if="sessionId && !canvas" class="actionHint">
          <icon-info-circle :size="17" aria-hidden="true" />
          <span>{{ selected === "other" ? "搜索平台名称，进入官网并打开画布，再点击「检测画布」。" : "打开画布后，点击「检测画布」。" }}</span>
        </p>
        <p v-else-if="canvas && !confirming" class="actionHint">
          <icon-info-circle :size="17" aria-hidden="true" />
          <span>核对节点和连线。有遗漏时，在对话中描述需要调整的内容。</span>
        </p>
        <el-popconfirm v-if="progress && progress.done < progress.total" title="停止后，目标文件夹可能保留已写入的文件。确定停止导入吗？"
          confirmButtonText="停止导入" cancelButtonText="继续导入" :width="250" @confirm="stopSave">
          <template #reference>
            <el-button :disabled="stopping">停止导入</el-button>
          </template>
        </el-popconfirm>
        <el-button v-if="!progress" class="primaryAction" size="large" type="primary" :loading="busy && !assisting" :disabled="!canSubmit" @click="submit">
          {{ actionLabel }}<icon-arrow-right v-if="!busy" :size="16" aria-hidden="true" />
        </el-button>
      </div>
    </template>
  </el-dialog>
  <workspacePicker v-if="confirming && canvas" ref="picker" hideTrigger />
</template>

<script setup lang="ts">
import { computed, h, ref, watch } from "vue";
import { ElNotification } from "element-plus";
import { IconArrowLeft, IconArrowRight, IconCheck, IconFileImport, IconFolder, IconInfoCircle } from "@tabler/icons-vue";
import type { ImportPlatform } from "@toonflow/contracts/canvasImport";
import browserPanel from "@toonflow/tool-browser/panel";
import { browserOnly, disabledReason } from "@toonflow2/webHook/features";
import { actualPlatform } from "@/lib/platform";
import { cloudStorage, publicWeb } from "@/stores/multiTenant";
import type { Project } from "@/stores/workspace";
import workspacePicker from "@/pages/home/workspacePicker.vue";
import useCanvasImport from "./canvasImport/useCanvasImport";
import { platforms } from "./canvasImport/platforms";
import platformFavicon from "./canvasImport/platformFavicon.vue";
import sourceForm from "./canvasImport/sourceForm.vue";
import importSummary from "./canvasImport/importSummary.vue";
import detectionChat from "./canvasImport/detectionChat.vue";
import graphPreview from "./canvasImport/graphPreview.vue";

const props = defineProps<{ disabled?: boolean }>();
const emit = defineEmits<{ open: [project: Project] }>();
const visible = ref(false);
const selected = ref<ImportPlatform>();
const preferExisting = ref(true);
const platform = computed(() => platforms.find(item => item.id === selected.value));
const destination = ref("");
const picker = ref<InstanceType<typeof workspacePicker>>();
const canEnterPath = computed(() => !cloudStorage.value && !publicWeb.value && !actualPlatform.isRemoteConnection
  && (actualPlatform.isLocalDesktop || (import.meta.env.DEV && (actualPlatform.isWindows || actualPlatform.isMac))));
const {
  sessionId, messages, assisting, canvas, error, busy, saving, stopping, progress,
  openBrowser, readCanvas, saveProject, stopSave, release,
} = useCanvasImport();
const embedded = computed(() => sessionId.value ? { sessionId: sessionId.value, endpoint: "/api/canvasImport" } : undefined);
const connection = ref<"connecting" | "live" | "error" | "ended">("connecting");
const confirming = ref(false);
const showOriginal = ref(false);
watch(canvas, () => { showOriginal.value = false; });
const steps = ["选择来源", "检测画布", "保存项目"];
const step = computed(() => confirming.value ? 2 : sessionId.value ? 1 : 0);
const dialogWidth = computed(() => {
  if (sessionId.value) return "min(1680px, calc(100% - 32px))";
  return "min(812px, calc(100% - 32px))";
});
const unavailable = computed(() => {
  if (publicWeb.value) return "多租户模式暂不支持从第三方导入画布。";
  if (browserOnly) return `${disabledReason("tool")}。请在桌面客户端导入第三方画布。`;
  if (!platforms.length) return "暂无可用的第三方导入平台。";
  const localDevelopment = import.meta.env.DEV && ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  if (actualPlatform.isMobile || actualPlatform.isRemoteConnection || !(actualPlatform.isLocalDesktop || localDevelopment)) {
    return "请在本机桌面客户端中导入第三方画布。";
  }
  return "";
});
const canSubmit = computed(() => !props.disabled && !unavailable.value && !busy.value
  && !!selected.value && (!sessionId.value || !!canvas.value || connection.value !== "connecting"));
const actionLabel = computed(() => {
  if (!sessionId.value) return busy.value ? "正在打开" : "打开平台";
  if (!canvas.value) {
    if (connection.value === "error" || connection.value === "ended") return "重新打开";
    return busy.value && !assisting.value ? "正在检测" : "检测画布";
  }
  if (!confirming.value) return "下一步";
  return destination.value.trim() ? "导入并打开" : "选择文件夹并导入";
});

function reset() {
  confirming.value = false;
  release();
  selected.value = undefined;
  destination.value = "";
  connection.value = "connecting";
}

function back() {
  if (confirming.value) {
    confirming.value = false;
    error.value = "";
    return;
  }
  if (canvas.value) {
    canvas.value = undefined;
    error.value = "";
  } else {
    release();
    destination.value = "";
  }
  connection.value = "connecting";
}

async function chooseFolder() {
  const target = picker.value;
  if (!target || busy.value) return;
  const path = await target.chooseDirectory();
  if (path && target === picker.value) {
    destination.value = path;
    error.value = "";
  }
}

async function submit() {
  if (!visible.value || !canSubmit.value || !selected.value) return;
  if (!canvas.value) {
    if (sessionId.value && connection.value === "live") return readCanvas();
    if (sessionId.value) release();
    connection.value = "connecting";
    return openBrowser(selected.value, preferExisting.value);
  }
  if (!confirming.value) {
    confirming.value = true;
    return;
  }
  const target = picker.value;
  if (!target) return;
  const path = destination.value.trim();
  const result = await saveProject(() => path ? Promise.resolve(path) : target.chooseDirectory());
  if (!result) return;
  visible.value = false;
  release();
  if (result.warnings.length) ElNotification.warning({
    title: "画布导入提示", duration: 0,
    message: h("div", { style: { maxHeight: "40vh", overflow: "auto", whiteSpace: "pre-wrap" } }, result.warnings.join("\n")),
  });
  emit("open", result.project);
}
</script>

<style lang="scss" scoped>
.importLimit {
  position: relative;
  margin: 12px 16px 18px;
  color: var(--el-text-color-regular);
  font-size: 12px;
  text-align: center;
  line-height: 1.6;
}
.importTrigger {
  position: relative;
  max-width: calc(100% - 24px);
  min-height: 44px;
  margin-bottom: 20px;
  font-size: 13px;
  line-height: 1.6;
  white-space: normal;
  &:enabled:hover { text-decoration: underline; text-underline-offset: 3px; }
}
</style>

<style lang="scss">
.canvasImportDialog.el-dialog {
  display: flex;
  flex-direction: column;
  max-height: calc(var(--appContentHeight) - 32px);
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--el-border-color-light);
  border-radius: calc(var(--ui-radius) * 2);
  --importGutter: 24px;

  .el-dialog__header {
    padding: 18px var(--importGutter);
    padding-inline-end: 58px;
    border-bottom: 1px solid var(--el-border-color-lighter);
    .el-dialog__headerbtn { inset-block-start: 9px; inset-inline-end: 8px; }

    .importHeader {
      display: flex;
      gap: 16px;
      align-items: center;
      justify-content: space-between;

      h2 {
        display: flex;
        gap: 9px;
        align-items: center;
        margin: 0;
        font-size: 17px;
        font-weight: 600;
        color: var(--el-text-color-primary);
        line-height: 26px;
        svg { color: var(--el-color-primary); }
      }
      .importSteps {
        display: flex;
        align-items: center;
        margin: 0;
        padding: 0;
        list-style: none;

        li {
          display: inline-flex;
          gap: 7px;
          align-items: center;
          color: var(--el-text-color-secondary);
          font-size: 13px;
          line-height: 1.5;
          .stepNumber {
            display: grid;
            place-items: center;
            width: 21px;
            height: 21px;
            border-radius: 50%;
            background: var(--el-fill-color);
            font-size: 12px;
            font-weight: 600;
          }
          & + li::before {
            content: "";
            width: 24px;
            height: 1px;
            margin-inline: 12px 5px;
            background: var(--el-border-color);
          }
          &[aria-current="step"] {
            color: var(--el-text-color-primary);
            font-weight: 500;
            .stepNumber { color: white; background: var(--el-color-primary); }
          }
          &.complete .stepNumber { color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
        }
      }
    }
  }

  .el-dialog__body {
    padding: 21px var(--importGutter);
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
    .importContent {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 12px;

      .importPreview {
        display: grid;
        grid-template-columns: minmax(0, 1fr) clamp(312px, 26vw, 392px);
        grid-template-rows: minmax(0, 1fr);
        gap: 16px;
        height: clamp(370px, calc(var(--appContentHeight) - 230px), 924px);
        .importStage {
          display: flex;
          flex-direction: column;
          min-width: 0;
          min-height: 0;
          .importBrowser, .graphPreview { flex: 1; }
          .importBrowser .browserPanelScreen { flex: 1; min-height: 0; aspect-ratio: auto; }
          .graphPreview { box-sizing: border-box; border: 1px solid var(--el-border-color-light); }
          .previewTabs {
            display: flex;
            align-self: center;
            padding: 3px;
            margin-bottom: 10px;
            border-radius: var(--ui-radius-large);
            background: var(--el-fill-color);
            .el-button {
              margin: 0;
              font-size: 13px;
              &[aria-pressed="true"] { background: var(--el-bg-color-overlay); box-shadow: var(--el-box-shadow-lighter); }
            }
          }
        }
        .detectionWarnings {
          margin: 0;
          padding: 10px 12px;
          list-style: none;
          border-radius: var(--ui-radius);
          background: var(--el-color-warning-light-9);
          font-size: 12px;
          color: var(--el-text-color-regular);
          li + li { margin-top: 5px; }
        }
        .importSummary { min-height: 0; overflow-y: auto; }

        .destination {
          margin-top: auto;
          .destinationLabel { margin-bottom: 8px; color: var(--el-text-color-primary); font-weight: 500; }
          .el-input__wrapper { padding-inline-end: 6px; }
          .el-input__suffix .el-button { padding: 6px 9px; height: 30px; font-size: 13px; }
          .chooseFolder { width: 100%; min-height: 38px; height: auto; white-space: normal; }
          p { margin: 8px 0 0; font-size: 12px; color: var(--el-text-color-regular); }
        }
        .writeProgress {
          padding-block: 8px;
          p { display: flex; justify-content: space-between; margin: 0 0 12px; }
        }
      }
    }
  }

  .el-dialog__footer {
    padding: 14px var(--importGutter);
    border-top: 1px solid var(--el-border-color-lighter);
    .importActions {
      display: flex;
      gap: 12px;
      align-items: center;
      flex-wrap: wrap;
      justify-content: space-between;
      .browserChoice {
        display: inline-flex;
        align-items: center;
        .el-checkbox { margin: 0; }
        .el-checkbox__label { color: var(--el-text-color-regular); font-size: 13px; }
        .el-button { color: var(--el-text-color-secondary); font-size: 16px; }
      }
      .el-button {
        margin: 0;
        &.is-text { padding-inline: 6px; }
        &.primaryAction {
          margin-inline-start: auto;
          min-width: 124px;
          font-size: 14px;
          > span { display: inline-flex; gap: 8px; align-items: center; }
        }
      }
      .actionHint {
        display: flex;
        gap: 7px;
        align-items: center;
        flex: 1;
        min-width: 145px;
        margin: 0;
        color: var(--el-text-color-regular);
        font-size: 13px;
        line-height: 1.55;
        text-align: start;
        svg { flex-shrink: 0; color: var(--el-text-color-secondary); }
      }
      .el-button + .actionHint { justify-content: center; }
    }
    &:has(.importActions:empty) { display: none; }
  }

  @media (max-width: 560px) {
    .el-dialog__footer .importActions {
      .browserChoice { flex-basis: 100%; }
      .el-button.primaryAction { padding-inline: 12px; }
    }
  }
  @media (max-width: 900px) {
    .el-dialog__body .importContent .importPreview {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: clamp(260px, 52vw, 450px) auto;
      height: auto;
      .detectionChat { height: clamp(340px, 46vh, 490px); }
    }
  }
  @media (max-width: 660px), (max-height: 600px) {
    --importGutter: 16px;
    .el-dialog__body { padding-block: 14px; }
    .el-dialog__header .importHeader .importSteps {
      li:not([aria-current="step"]) { display: none; }
      li[aria-current="step"]::before { display: none; }
    }
    .el-dialog__footer {
      padding-block: 12px;
      .importActions .actionHint { order: -1; flex-basis: 100%; font-size: 12px; }
    }
  }
}
</style>
