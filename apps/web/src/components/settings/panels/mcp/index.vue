<template>
  <div class="mcpPanel">
    <section class="overview" aria-labelledby="mcpEnabledTitle">
      <div class="intro">
        <div class="introCopy">
          <h3 id="mcpEnabledTitle">在 Agent 中使用 Toonflow</h3>
          <p>开启 MCP 后，将下方配置添加到 Agent 或编程工具，即可操作画布、节点和文档。</p>
          <div class="connectionState" aria-live="polite">
            <el-switch :modelValue="mcpSettings.enabled" :loading="saving" aria-label="开启 MCP" @change="(value) => setEnabled(value === true)" />
            <template v-if="status && !statusError">
              <span>{{ status.enabled ? "已开启" : "已关闭" }}</span>
              <span v-if="status.enabled" class="connectionCount">{{ status.connections.length }} 个界面已连接</span>
            </template>
            <el-button text circle :icon="IconRefresh" :loading="loading" :disabled="saving" title="刷新连接状态" aria-label="刷新连接状态" @click="refreshStatus" />
          </div>
        </div>
        <div class="connectionMap" :class="{ enabled: status?.enabled && !statusError }" aria-hidden="true" dir="ltr">
          <svg viewBox="0 0 316 168" fill="none" stroke="currentColor" stroke-width="1.5">
            <path d="M82 30 H94 C138 30 112 84 164 84 M32 84 H164 M82 138 H94 C138 138 112 84 164 84" />
            <path class="serviceLink" d="M164 84 H264" />
          </svg>
          <span v-for="client in ['claude', 'openai', 'gemini']" :key="client" class="clientNode"><modelIcon :model="client" :size="24" /></span>
          <span class="protocolNode"><modelIcon model="mcp" :size="28" /></span>
          <span class="toonflowNode"><img :src="logoUrl" alt="" /></span>
        </div>
      </div>
      <div v-if="status?.enabled && !statusError" class="connections">
        <ul v-if="status.connections.length" class="connectionList" aria-label="已连接的界面">
          <li v-for="connection in status.connections" :key="connection.id">
            <icon-device-desktop :size="16" aria-hidden="true" />
            <span>{{ connection.state.directory || "首页" }}</span>
            <small v-if="connection.state.directory">{{ connection.state.panel === "document" ? "文档" : "画布" }}</small>
          </li>
        </ul>
        <p>操作画布和节点时，请保持 Toonflow 界面打开。</p>
      </div>
    </section>
    <el-alert v-if="statusError" :title="statusError" type="error" :closable="false" showIcon />

    <section class="clientConfig" aria-labelledby="mcpEndpointTitle">
      <div class="configHeader">
        <h3 id="mcpEndpointTitle">客户端配置</h3>
        <el-button text :icon="IconAdjustmentsHorizontal" :aria-expanded="portExpanded" aria-controls="portSettings" @click="portExpanded = !portExpanded">
          {{ status?.port ? `本地端口 ${status.port}` : "端口设置" }}
          <icon-chevron-down class="chevron" :size="14" aria-hidden="true" />
        </el-button>
      </div>
      <div class="endpoint">
        <el-input :modelValue="status?.endpoint ?? ''" :prefixIcon="IconLink" dir="ltr" readonly aria-label="MCP 服务地址" />
        <el-button class="primaryAction" :icon="IconCopy" :disabled="!mcpSettings.enabled || !status?.endpoint || saving" @click="copyConfig('http')">复制 HTTP 配置</el-button>
        <el-button v-if="status?.stdio" :icon="IconTerminal2" :disabled="!mcpSettings.enabled || saving" @click="copyConfig('stdio')">复制 stdio 配置</el-button>
      </div>
      <p class="securityNote"><icon-shield-lock :size="15" aria-hidden="true" />HTTP 配置包含访问凭证，请仅提供给可信的客户端。</p>
      <div v-show="portExpanded" id="portSettings" class="portSettings">
        <div class="portField">
          <label for="mcpPort">首选本地端口</label>
          <el-input-number id="mcpPort" v-model="portDraft" :min="1" :max="65535" :precision="0" controlsPosition="right" :disabled="saving" />
          <el-button :loading="saving" :disabled="portDraft === undefined || portDraft === (status?.preferredPort ?? mcpSettings.port)" @click="savePort">保存</el-button>
        </div>
        <p>默认 10588，占用时自动顺延。保存后自动切换端口，地址变化后请重新复制客户端配置。</p>
      </div>
      <el-alert v-if="status?.error" :title="status.error" type="error" :closable="false" showIcon />
      <p v-else-if="status?.port && status.port !== status.preferredPort">首选端口 {{ status.preferredPort }} 已被占用，已顺延至 {{ status.port }}。</p>
    </section>

    <section class="skill" aria-labelledby="mcpSkillTitle">
      <div class="skillInfo">
        <span class="skillIcon"><icon-file-spark :size="26" stroke="1.6" aria-hidden="true" /></span>
        <div>
          <h3 id="mcpSkillTitle">Toonflow Skill</h3>
          <p>将 SKILL.md 放入编程工具的技能目录，让 Agent 学会组合使用 Toonflow 工具。</p>
        </div>
      </div>
      <div class="skillActions">
        <el-button text :icon="IconEye" :loading="skillAction === 'view'" :disabled="!!skillAction" @click="handleSkill('view')">查看</el-button>
        <el-button text :icon="IconCopy" :loading="skillAction === 'copy'" :disabled="!!skillAction" @click="handleSkill('copy')">复制</el-button>
        <el-button :icon="IconDownload" :loading="skillAction === 'download'" :disabled="!!skillAction" @click="handleSkill('download')">导出 Skill</el-button>
      </div>
    </section>

    <el-dialog v-model="skillVisible" title="Toonflow Skill" width="min(760px, calc(100vw - 32px))" alignCenter appendToBody>
      <div class="skillContent"><messageMarkdown :content="skillContent" /></div>
    </el-dialog>
    <el-dialog v-model="copyVisible" :title="`复制 ${copyTitle}`" width="min(680px, calc(100vw - 32px))" alignCenter appendToBody @opened="copyInput?.select()">
      <p class="copyHint">浏览器无法自动复制，请选中文本后手动复制。{{ copyHasCredential ? "此配置包含访问凭证，请仅提供给可信的客户端。" : "" }}</p>
      <el-input ref="copyInput" :modelValue="copyContent" type="textarea" dir="ltr" :autosize="{ minRows: 8, maxRows: 18 }" readonly :aria-label="copyTitle" />
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { computed, onMounted, ref, watch } from "vue";
import axios from "axios";
import { ElMessage, type InputInstance } from "element-plus";
import {
  IconAdjustmentsHorizontal, IconChevronDown, IconCopy, IconDeviceDesktop, IconDownload, IconEye,
  IconFileSpark, IconLink, IconRefresh, IconShieldLock, IconTerminal2,
} from "@tabler/icons-vue";
import logoUrl from "@toonflow/assets/logo.svg";
import { modelIcon } from "@toonflow/model-icons";
import { saveSettings, settings } from "@/stores/settings";
import saveFile from "@/lib/saveFile";
import { writeClipboardText } from "@/lib/clipboard";
import messageMarkdown from "@/components/messageMarkdown.vue";

type McpStatus = {
  enabled: boolean;
  connections: { id: string; state: { directory?: string; panel?: string; canvasId?: string } }[];
  endpoint: string | null;
  stdio: { command: string; args: string[] } | null;
  preferredPort: number;
  port: number | null;
  error: string | null;
};

const headers = { "x-toonflow-workspace": "1" };
const mcpSettings = computed(() => {
  const raw = settings.value.mcp;
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  return {
    enabled: value.enabled === true,
    token: typeof value.token === "string" ? value.token : "",
    port: typeof value.port === "number" && Number.isInteger(value.port) && value.port >= 1 && value.port <= 65535 ? value.port : 10588,
  };
});
const portExpanded = ref(false);
const portDraft = ref<number | undefined>(mcpSettings.value.port);
watch(() => mcpSettings.value.port, port => { portDraft.value = port; });
const status = ref<McpStatus>();
const statusError = ref("");
const loading = ref(false);
const saving = ref(false);
const skillContent = ref("");
const skillVisible = ref(false);
const skillAction = ref<"view" | "copy" | "download" | "">("");
const copyVisible = ref(false);
const copyContent = ref("");
const copyTitle = ref("");
const copyHasCredential = ref(false);
const copyInput = ref<InputInstance>();

function errorMessage(error: unknown) {
  return axios.isAxiosError<{ message?: string }>(error) ? error.response?.data?.message || error.message : error instanceof Error ? error.message : translate("操作失败");
}

async function refreshStatus() {
  loading.value = true;
  statusError.value = "";
  try {
    const { data } = await axios.get<{ code: number; data: McpStatus; message?: string }>("/api/mcp/status", { headers });
    if (data.code !== 200) throw new Error(data.message || "读取 MCP 状态失败");
    if (portDraft.value === (status.value?.preferredPort ?? mcpSettings.value.port)) portDraft.value = data.data.preferredPort;
    status.value = data.data;
  } catch (error) {
    statusError.value = errorMessage(error);
  } finally {
    loading.value = false;
  }
}

async function setEnabled(enabled: boolean) {
  saving.value = true;
  try {
    await saveSettings(current => {
      const raw = current.mcp;
      const mcp = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
      let token = typeof mcp.token === "string" ? mcp.token : "";
      if (enabled && !token) token = Array.from(crypto.getRandomValues(new Uint8Array(32)), value => value.toString(16).padStart(2, "0")).join("");
      return { mcp: { ...mcp, enabled, token } };
    });
    await refreshStatus();
  } catch (error) {
    ElMessage.error(errorMessage(error));
  } finally {
    saving.value = false;
  }
}

async function savePort() {
  const port = portDraft.value;
  if (port === undefined || !Number.isInteger(port) || port < 1 || port > 65535) {
    ElMessage.error("端口必须是 1 到 65535 的整数");
    return;
  }
  saving.value = true;
  try {
    await saveSettings(current => {
      const raw = current.mcp;
      const mcp = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
      return { mcp: { ...mcp, port } };
    });
    await refreshStatus();
  } catch (error) {
    ElMessage.error(errorMessage(error));
  } finally {
    saving.value = false;
  }
}

async function copyConfig(transport: "http" | "stdio") {
  if (!status.value || !mcpSettings.value.enabled) return;
  const config = transport === "stdio" ? status.value.stdio : {
    url: status.value.endpoint,
    headers: { Authorization: `Bearer ${mcpSettings.value.token}` },
  };
  if (!config) return;
  await copyText(JSON.stringify({ mcpServers: { toonflow: config } }, null, 2), translate("MCP 配置"), transport === "http");
}

async function copyText(content: string, title: string, hasCredential = false) {
  try {
    await writeClipboardText(content);
    ElMessage.success(`${title}已复制`);
    return;
  } catch {
    // ACT: HTTP 页面或剪贴板权限受限时保留手动复制入口。
  }
  copyContent.value = content;
  copyTitle.value = title;
  copyHasCredential.value = hasCredential;
  copyVisible.value = true;
}

async function handleSkill(action: "view" | "copy" | "download") {
  skillAction.value = action;
  try {
    const readSkill = () => axios.get<Blob>("/api/mcp/skill", { headers, responseType: "blob" }).then(({ data }) => data);
    if (action === "download") {
      await saveFile(readSkill, "SKILL.md");
      return;
    }
    skillContent.value ||= await (await readSkill()).text();
    if (action === "view") skillVisible.value = true;
    else await copyText(skillContent.value, "Skill");
  } catch (error) {
    ElMessage.error(errorMessage(error));
  } finally {
    skillAction.value = "";
  }
}

onMounted(refreshStatus);
</script>

<style lang="scss" scoped>
@use "../../connectionPanel";

.mcpPanel {
  @include connectionPanel.layout;

  .overview {
    .intro .connectionMap {
      svg { position: absolute; inset: 0; width: 100%; stroke-dasharray: 4 4; }

      span {
        position: absolute;
        top: 50%;
        transform: translate(-50%, -50%);
        display: grid;
        place-items: center;
        aspect-ratio: 1;
        background: var(--el-bg-color-overlay);
        border: 1px solid var(--el-border-color);
        border-radius: 28%;
        box-shadow: 0 3px 8px #00000012, inset 0 1px #ffffff0d;

        img { max-width: 65%; height: auto; }
      }

      .clientNode {
        width: 13.3%;
        left: 26%;
        top: 18%;

        &:nth-of-type(2) { left: 10%; top: 50%; }
        &:nth-of-type(3) { top: 82%; }
      }

      .protocolNode { width: 16%; left: 52%; }

      .toonflowNode {
        width: 22%;
        left: 86%;
        border-color: var(--el-border-color-darker);
        background: var(--el-text-color-primary);
        box-shadow: 0 0 0 5px var(--el-fill-color), 0 6px 16px #0000001a;

        img { width: 65%; filter: invert(1); }
        .dark & img { filter: none; }
      }

      &.enabled {
        .serviceLink { stroke: var(--el-color-primary); stroke-width: 2; stroke-dasharray: none; }
        .protocolNode { border-color: var(--el-color-primary); box-shadow: 0 0 0 4px var(--el-color-primary-light-9); }
      }
    }

    .connections {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px 20px;
      padding: 12px 24px;
      border-top: 1px solid var(--el-border-color-lighter);

      .connectionList {
        flex: 1 1 auto;
        min-width: 0;
        display: grid;
        gap: 8px;
        padding: 0;
        margin: 0;
        list-style: none;

        li {
          display: flex;
          gap: 8px;
          align-items: center;
          font-size: 13px;

          svg { flex: none; color: var(--el-color-success); }
          small { flex: none; color: var(--el-text-color-regular); }
        }
      }
    }
  }

  .clientConfig {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;

    .configHeader, .endpoint, .portField {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
    }

    .configHeader {
      justify-content: space-between;

      .el-button {
        padding-inline: 8px;
        font-size: 13px;

        .chevron { margin-inline-start: 6px; }
        &[aria-expanded="true"] .chevron { transform: rotate(180deg); }
      }
    }

    .endpoint {
      .el-input {
        flex: 1 1 260px;
        min-width: 0;
        --el-input-height: 38px;
        --el-input-bg-color: var(--el-fill-color-light);
        --el-input-text-color: var(--el-text-color-primary);

        :deep(input) { font: 13px/1.5 ui-monospace, SFMono-Regular, Consolas, monospace; }
      }

      .el-button { min-height: 38px; }

      @container (max-width: 610px) {
        .el-input { flex-basis: 100%; }
        .el-button { flex: 1 1 auto; }
      }
    }

    .securityNote {
      display: flex;
      align-items: flex-start;
      gap: 6px;

      svg { flex: none; margin-top: 3px; }
    }

    .portSettings {
      padding: 14px 16px;
      border-radius: var(--ui-radius);
      background: var(--el-fill-color-light);

      .portField {
        margin-bottom: 8px;
        font-size: 14px;

        .el-input-number { width: 128px; max-width: 100%; }
      }
    }
  }

  .skill {
    display: flex;
    flex-wrap: wrap;
    gap: 16px;
    align-items: center;
    padding-top: 20px;
    border-top: 1px solid var(--el-border-color-lighter);

    .skillInfo {
      flex: 1 1 350px;
      display: flex;
      gap: 14px;
      align-items: center;

      .skillIcon {
        display: grid;
        place-items: center;
        flex: 0 0 46px;
        height: 46px;
        background: var(--el-fill-color-light);
        border-radius: var(--ui-radius-large);
      }

      p { margin-top: 4px; }
    }

    .skillActions {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;

      @container (max-width: 320px) {
        width: 100%;
        .el-button { flex: auto; padding-inline: 6px; font-size: 13px; }
      }
    }
  }
}

.skillContent {
  max-height: 65vh;
  overflow: auto;
}

.copyHint {
  margin: 0 0 12px;
  color: var(--el-text-color-secondary);
  font-size: 12px;
  line-height: 1.6;
}
</style>
