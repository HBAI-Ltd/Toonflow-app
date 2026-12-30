<template>
  <div class="developerPanel">
    <section v-if="developerLocked" class="developerConfirm" aria-labelledby="developerConfirmTitle">
      <el-card shadow="never" class="confirmCard">
        <h3 id="developerConfirmTitle"><icon-alert-triangle :size="20" aria-hidden="true" />确认进入开发者选项</h3>
        <p>此功能仅供开发调试，普通用户请勿开启。安装未知节点或修改、清除缓存可能导致程序异常或数据丢失。</p>
        <p>请确认你了解相关风险后继续，系统将记住你的选择。</p>
        <el-button type="primary" @click="confirmDeveloper">确认并继续</el-button>
      </el-card>
    </section>

    <div v-else class="developer">
      <settingGroup title="环境与调试">
        <settingRow title="开发者工具" titleId="devToolsTitle" :icon="IconTerminal2" wide>
          <template #description>
            查看页面结构、控制台与网络请求。
            <template v-if="!actualPlatform.isDesktop">浏览器模式请从浏览器菜单打开开发者工具。</template>
          </template>
          <el-button class="rowAction" type="primary" :loading="opening" :disabled="!actualPlatform.isDesktop" @click="openDevTools">打开 DevTools</el-button>
          <template v-if="requestError" #extra>
            <el-text type="danger" role="alert">{{ requestError }}</el-text>
          </template>
        </settingRow>
        <settingRow title="模拟平台" titleId="platformSimulationTitle" :icon="IconDevices" wide
          description="切换会重新加载当前页面。仅模拟前端分支，原生能力与服务端权限仍以实际环境为准。">
          <el-select class="rowAction" :modelValue="platformSimulation" aria-label="模拟平台" @change="setPlatformSimulation">
            <el-option label="实际平台" value="actual" />
            <el-option label="浏览器" value="browser" />
            <el-option label="Windows 桌面" value="windowsDesktop" />
            <el-option label="macOS 桌面" value="macDesktop" />
            <el-option label="移动端" value="mobile" />
          </el-select>
        </settingRow>
        <settingRow tag="button" title="供应商开发工具" titleId="providerDebugTitle" :icon="IconCode" aria-haspopup="dialog"
          description="授权读取本地供应商文件，调试生成接口与媒体结果。" @click="providerDebugVisible = true" />
        <settingRow tag="button" title="Agent 系统提示词" titleId="developerPromptTitle" :icon="IconMessageCode" aria-haspopup="dialog"
          description="编辑 Agent 的基础指令，保存后下一条消息生效。" @click="systemPromptVisible = true" />
      </settingGroup>

      <settingGroup title="引导与更新">
        <settingRow title="首次使用引导" titleId="helloResetTitle" :icon="IconRestore" wide>
          <template #description>当前{{ hello.completed ? '已完成' : '未完成' }}。重置后打开引导页，保留已配置的模型。</template>
          <el-button class="rowAction" :loading="resettingHello" :disabled="importingStorage || writingStorage" @click="resetHello">重置并打开引导页</el-button>
        </settingRow>
        <settingRow title="更新说明" titleId="developerUpdateTitle" :icon="IconFileText" wide>
          <el-button class="rowAction" :loading="openingUpdateBox" @click="openUpdateBox">查看更新说明</el-button>
        </settingRow>
        <settingRow v-if="!isRemoteConnection" title="自定义更新源" titleId="customUpdateTitle" :icon="IconCloudDownload"
          description="填写更新清单和安装包所在的目录地址，保存后可在关于页选择。">
          <template #extra>
            <div class="urlEditor">
              <el-input v-model="customUpdateUrl" placeholder="https://example.com/desktopUpdates" aria-label="自定义更新源目录地址"
                clearable :disabled="savingUpdateUrl" @keyup.enter="saveCustomUpdateUrl" />
              <el-button type="primary" :loading="savingUpdateUrl" @click="saveCustomUpdateUrl">保存</el-button>
            </div>
            <el-text v-if="updateUrlError" class="feedback" type="danger" role="alert">{{ updateUrlError }}</el-text>
          </template>
        </settingRow>
      </settingGroup>

      <settingGroup :title="isRemoteConnection ? '本地缓存' : '插件与缓存'">
        <div v-if="!isRemoteConnection">
          <details>
            <settingRow tag="summary" title="手动安装插件" titleId="manualInstallTitle" :icon="IconPuzzle"
              description="支持本地文件或文件直链，安装后可在插件市场查看。" />
            <div class="pluginInstaller">
              <div class="installOptions">
                <el-select v-model="installType" class="rowAction" :disabled="!!installing" aria-label="安装插件类型">
                  <el-option v-for="(item, type) in installTypes" :key="type" :label="item.label" :value="type" />
                  <el-option label="Agent（暂未开放）" value="agent" disabled />
                </el-select>
                <el-checkbox v-if="canForceInstall" v-model="forceInstall" :disabled="!!installing">强制安装（允许覆盖同版本或降级）</el-checkbox>
              </div>
              <p>{{ selectedInstaller.description }}</p>
              <input ref="fileInput" type="file" hidden :accept="selectedInstaller.accept" @change="installFile" />
              <el-button :icon="IconFolderOpen" :loading="installing === 'file'" :disabled="!!installing" @click="fileInput?.click()">选择本地{{ selectedInstaller.label }}文件</el-button>
              <div class="urlEditor">
                <el-input v-model="pluginUrl" :disabled="!!installing" :placeholder="`https://example.com/${selectedInstaller.example}`"
                  :aria-label="`${selectedInstaller.label}文件地址`" clearable @keyup.enter="installUrl" />
                <el-button type="primary" :icon="IconDownload" :loading="installing === 'url'" :disabled="!!installing || !pluginUrl.trim()" @click="installUrl">从 URL 安装</el-button>
              </div>
            </div>
          </details>
          <el-text v-if="installError" class="feedback" type="danger" role="alert">{{ installError }}</el-text>
          <el-text v-else-if="installedName" class="feedback" type="success" role="status">{{ installedName }} 已安装</el-text>
        </div>
        <div>
          <details>
            <settingRow tag="summary" title="浏览器持久缓存" titleId="developerStorageTitle" :icon="IconDatabase">
              <template #description>
                管理当前站点的 localStorage。修改后需重新加载页面。
                <el-text v-if="storageError" class="feedback" type="danger" role="alert">{{ storageError }}</el-text>
                <el-text v-else-if="storageMessage" class="feedback" type="success" role="status">{{ translate(storageMessage) }}</el-text>
              </template>
              {{ storageEntries.length }} 项
            </settingRow>
            <div class="storageManager">
              <p>导入会覆盖同名项，保留其他项。请通过上方的「首次使用引导」重置引导页。</p>
              <div class="storageToolbar">
                <input ref="storageFileInput" type="file" accept=".json,application/json" hidden @change="importStorage" />
                <el-button :icon="IconUpload" :loading="importingStorage" :disabled="storageBusy" @click="storageFileInput?.click()">导入</el-button>
                <el-button :icon="IconDownload" :disabled="storageBusy" @click="exportStorage">导出</el-button>
                <el-button :icon="IconRefresh" :disabled="storageBusy" @click="loadStorage">刷新列表</el-button>
              </div>
              <div v-for="entry in storageEntries" :key="entry.key" class="storageItem">
                <div class="storageHeader">
                  <span class="storageKey">{{ entry.key || '（空键名）' }}</span>
                  <div class="storageActions">
                    <el-button :icon="IconPencil" text :disabled="storageBusy" :aria-label="`修改 ${entry.key}`" @click="editStorage(entry)">修改</el-button>
                    <el-popconfirm title="确定删除这条缓存？" confirmButtonText="删除" cancelButtonText="取消" @confirm="writeStorage(entry, null)">
                      <template #reference>
                        <el-button :icon="IconTrash" type="danger" text :disabled="storageBusy" :aria-label="`删除 ${entry.key}`">删除</el-button>
                      </template>
                    </el-popconfirm>
                  </div>
                </div>
                <template v-if="editingKey === entry.key">
                  <el-input v-model="storageValue" type="textarea" :rows="5" :disabled="storageBusy" :aria-label="`${entry.key} 的值`" />
                  <div class="storageActions">
                    <el-button :disabled="storageBusy" @click="editingKey = null">取消</el-button>
                    <el-button type="primary" :loading="writingStorage" :disabled="storageBusy" @click="writeStorage(entry, storageValue)">保存</el-button>
                  </div>
                </template>
                <div v-else class="storageValue">{{ entry.value }}</div>
              </div>
            </div>
          </details>
        </div>
      </settingGroup>
    </div>
    <providerDebugDialog v-if="providerDebugVisible" v-model="providerDebugVisible" />
    <systemPromptDialog v-if="systemPromptVisible" v-model="systemPromptVisible" />
    <updateBox v-if="updateBoxVisible" v-model="updateBoxVisible" :version="updateBoxBuild.version" :buildCode="updateBoxBuild.hash || translate('未提供')" />
  </div>
</template>

<script setup lang="ts">
import { notifyPluginChange } from "@/lib/pluginChanges";
import { confirmPluginInstall } from "@/lib/pluginInstallConfirmation";
import { locale, msg, translate, type MessageDescriptor } from "@toonflow/i18n/vue";
import { browserOnly } from "@toonflow2/webHook/features";
import { computed, defineAsyncComponent, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { useDeveloperStore } from "@/stores/developer";
import { useHelloStore } from "@/stores/hello";
import { saveSettings, settings } from "@/stores/settings";
import { desktopUpdateSnapshot } from "@/stores/desktopUpdate";
import type { updateSnapshot } from "@toonflow/contracts/desktop";
import saveFile from "@/lib/saveFile";
import { actualPlatform, isRemoteConnection, platformSimulation, setPlatformSimulation } from "@/lib/platform";
import { installPluginFile } from "../../installPluginFile";
import { ElMessage } from "element-plus";
import axios from "axios";
import {
  IconAlertTriangle, IconCloudDownload, IconCode, IconDatabase, IconDevices, IconDownload, IconFileText, IconFolderOpen,
  IconMessageCode, IconPencil, IconPuzzle, IconRefresh, IconRestore, IconTerminal2, IconTrash, IconUpload,
} from "@tabler/icons-vue";
import settingGroup from "../../settingGroup.vue";
import settingRow from "../../settingRow.vue";

const developerStore = useDeveloperStore();
const hello = useHelloStore();
const router = useRouter();
const resettingHello = ref(false);
const providerDebugDialog = defineAsyncComponent(() => import("./providerDebugDialog.vue"));
const providerDebugVisible = ref(false);
const systemPromptDialog = defineAsyncComponent(() => import("./systemPromptDialog.vue"));
const systemPromptVisible = ref(false);
const updateBox = defineAsyncComponent(() => import("@/components/updateBox/index.vue"));
const updateBoxVisible = ref(false);
const openingUpdateBox = ref(false);
const updateBoxBuild = ref({ version: import.meta.env.appVersion ?? "", hash: import.meta.env.DEV ? "dev" : "" });
const developerLocked = computed(() => !developerStore.developerConfirmed);
const customUpdateUrl = ref(typeof settings.value.desktopUpdateCustomUrl === "string" ? settings.value.desktopUpdateCustomUrl : "");
const savingUpdateUrl = ref(false);
const updateUrlError = ref("");

async function openUpdateBox() {
  if (openingUpdateBox.value) return;
  openingUpdateBox.value = true;
  try {
    if (actualPlatform.isDesktop) {
      const snapshot = desktopUpdateSnapshot.value ?? (await axios.get<{ data: updateSnapshot }>("/api/desktop/update", { timeout: 10000 })).data.data;
      if (!snapshot?.version || !snapshot.hash) throw new Error("未能读取当前版本和构建代码，请重试。");
      updateBoxBuild.value = { version: snapshot.version, hash: snapshot.hash };
    }
    updateBoxVisible.value = true;
  } catch (error) {
    ElMessage.error(axios.isAxiosError<{ message?: string }>(error) ? error.response?.data?.message || error.message : error instanceof Error ? error.message : "读取版本信息失败");
  } finally {
    openingUpdateBox.value = false;
  }
}

async function saveCustomUpdateUrl() {
  if (isRemoteConnection) return;
  if (savingUpdateUrl.value) return;
  const url = customUpdateUrl.value.trim();
  updateUrlError.value = "";
  try {
    if (url && !URL.canParse(url)) throw new Error("请输入有效的 HTTP(S) 目录地址");
    if (url) {
      const parsed = new URL(url);
      if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash || url.length > 2048)
        throw new Error("请输入不含账号、查询参数或锚点的 HTTP(S) 目录地址");
    }
    savingUpdateUrl.value = true;
    await saveSettings(current => ({
      desktopUpdateCustomUrl: url,
      ...(url || current.desktopUpdateSource !== "custom" ? {} : { desktopUpdateSource: "official" }),
    }));
    customUpdateUrl.value = url;
    ElMessage.success("自定义更新源已保存");
  } catch (error) {
    updateUrlError.value = axios.isAxiosError<{ message?: string }>(error) ? error.response?.data?.message || error.message : error instanceof Error ? error.message : "保存更新源失败";
  } finally {
    savingUpdateUrl.value = false;
  }
}

async function resetHello() {
  if (storageBusy.value) return;
  resettingHello.value = true;
  try {
    await hello.reset();
    loadStorage();
    await router.replace("/hello");
  } catch {
    ElMessage.error("重置引导失败，请重试");
  } finally {
    resettingHello.value = false;
  }
}

function confirmDeveloper() {
  developerStore.developerConfirmed = true;
  loadStorage();
}

const installTypes = {
  node: { get label() { return translate("节点"); }, accept: ".umd.js", example: "imageNode.umd.js", get description() { return translate("选择脚手架打包的 .umd.js 文件。"); } },
  panel: { get label() { return translate("面板"); }, accept: ".panel.js", example: "myPanel.panel.js", get description() { return translate("选择面板脚手架打包的 .panel.js 文件。新装面板需在「插件市场 → 已安装 → 面板」中启用。"); } },
  ext: { get label() { return translate("文件扩展"); }, accept: ".ext.js,.umd.js", example: "image.ext.js", get description() { return translate("选择扩展脚手架打包的 .ext.js 文件。"); } },
  skill: { get label() { return translate("技能"); }, accept: ".zip,.md,.tar,.tar.gz,.tgz", example: "skill.zip", get description() { return translate("支持包含技能与资源的 .zip 包、SKILL.md，以及 .tar、.tar.gz、.tgz 包。"); } },
  tool: { get label() { return translate("工具"); }, accept: ".tool.js", example: "canvas.tool.js", get description() { return translate("选择脚手架打包的 .tool.js 文件。"); } },
};
const installType = ref<keyof typeof installTypes>("node");
const selectedInstaller = computed(() => installTypes[installType.value]);
const canForceInstall = computed(() => installType.value !== "panel" || !browserOnly);
const fileInput = ref<HTMLInputElement>();
const pluginUrl = ref("");
const forceInstall = ref(false);
const installing = ref<"file" | "url" | "">("");
const installError = ref("");
const installedName = ref("");
watch(installType, () => {
  pluginUrl.value = "";
  installError.value = "";
  installedName.value = "";
});
const storageEntries = ref<{ key: string; value: string }[]>([]);
const storageError = ref("");
const editingKey = ref<string | null>(null);
const storageValue = ref("");
const storageFileInput = ref<HTMLInputElement>();
const importingStorage = ref(false);
const writingStorage = ref(false);
const storageBusy = computed(() => importingStorage.value || writingStorage.value || resettingHello.value);
const storageMessage = ref<string | MessageDescriptor>("");

function readStorage() {
  return Object.fromEntries(Object.keys(localStorage).map(key => [key, localStorage.getItem(key) ?? ""]));
}

function saveStorage(entries: [string, string | null][]) {
  const previous = entries.map(([key]) => [key, localStorage.getItem(key)] as const);
  try {
    for (const [key, value] of entries) {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    }
  } catch (error) {
    // ACT: localStorage 没有事务，写入失败时恢复本次修改的项。
    for (const [key, value] of previous.reverse()) {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    }
    throw error;
  }
}

async function importStorage(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || storageBusy.value) return;
  importingStorage.value = true;
  storageError.value = "";
  storageMessage.value = "";
  try {
    const data: unknown = JSON.parse((await file.text()).replace(/^\uFEFF/, ""));
    if (!data || typeof data !== "object" || Array.isArray(data) || Object.values(data).some(value => typeof value !== "string")) {
      throw new Error("请选择键值均为字符串的 JSON 对象，例如 {\"key\":\"value\"}。");
    }
    const entries = Object.entries(data) as [string, string][];
    saveStorage(entries);
    loadStorage();
    storageMessage.value = msg`已导入 ${entries.length} 项，重新加载页面后生效。`;
  } catch (err) {
    storageError.value = err instanceof Error ? err.message : "导入缓存失败";
  } finally {
    importingStorage.value = false;
  }
}

async function exportStorage() {
  storageError.value = "";
  storageMessage.value = "";
  try {
    const data = readStorage();
    await saveFile(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }), "toonflowLocalStorage.json");
  } catch (err) {
    storageError.value = err instanceof Error ? err.message : "导出缓存失败";
  }
}

function loadStorage() {
  storageError.value = "";
  storageMessage.value = "";
  try {
    storageEntries.value = Object.entries(readStorage()).sort(([left], [right]) => left.localeCompare(right)).map(([key, value]) => ({ key, value }));
    editingKey.value = null;
  } catch (err) {
    storageError.value = err instanceof Error ? err.message : "读取缓存失败";
  }
}

function editStorage(entry: { key: string; value: string }) {
  editingKey.value = entry.key;
  storageValue.value = entry.value;
}

function writeStorage(entry: { key: string; value: string }, value: string | null) {
  if (storageBusy.value) return;
  writingStorage.value = true;
  storageError.value = "";
  storageMessage.value = "";
  try {
    if (readStorage()[entry.key] !== entry.value) throw new Error("这条数据已发生变化，请刷新列表后重试。");
    saveStorage([[entry.key, value]]);
    if (editingKey.value === entry.key) editingKey.value = null;
    loadStorage();
    storageMessage.value = msg`已保存，重新加载页面后生效。`;
  } catch (err) {
    storageError.value = err instanceof Error ? err.message : "更新缓存失败";
  } finally {
    writingStorage.value = false;
  }
}

loadStorage();

async function installFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || installing.value) return;
  await installPlugin("file", file);
}

async function installUrl() {
  if (!pluginUrl.value.trim() || installing.value) return;
  await installPlugin("url");
}

async function installPlugin(sourceType: "file" | "url", file?: File) {
  const type = installType.value;
  const url = pluginUrl.value.trim();
  const force = canForceInstall.value && forceInstall.value;
  installing.value = sourceType;
  installError.value = "";
  installedName.value = "";
  try {
    // 单网页版在校验脚本后展示摘要并确认来源。
    if (type === "panel" && !browserOnly) {
      const address = !file && URL.canParse(url) ? new URL(url) : undefined;
      const name = file?.name ?? address?.pathname.split("/").pop();
      if (!name) throw new Error("请选择 .panel.js 文件或填写包含文件名的直链");
      const source = address ? address.origin + address.pathname : translate("本地文件");
      if (!await confirmPluginInstall({ type, name, source, overwrite: force })) return;
    }
    if (file) {
      installedName.value = await installPluginFile(type, file, force);
    } else {
      const { data } = await axios.post(`/api/${type === "ext" ? "ext" : `${type}s`}/install`, { url, force }, { headers: { "x-toonflow-workspace": "1" } });
      if (data.code !== 200) throw new Error(data.message || "安装失败");
      installedName.value = data.data.name;
      notifyPluginChange(type, data.data.name, "installed", data.data.revision);
    }
  } catch (err) {
    installError.value = axios.isAxiosError<{ message?: string }>(err) ? err.response?.data.message || "安装失败，请检查网络后重试" : err instanceof Error ? err.message : "安装失败";
  } finally {
    installing.value = "";
  }
}

const opening = ref(false);
const requestError = ref("");

async function openDevTools() {
  if (!actualPlatform.isDesktop || opening.value) return;
  opening.value = true;
  requestError.value = "";
  try {
    const response = await fetch("/api/desktop/devtools", { method: "POST", headers: { "x-toonflow-desktop": "1", "Accept-Language": locale.value } });
    if (!response.ok) throw new Error((await response.json()).message || "打开开发者工具失败，请重试。");
  } catch (error) {
    requestError.value = error instanceof Error ? error.message : "打开开发者工具失败，请重试。";
  } finally {
    opening.value = false;
  }
}
</script>

<style lang="scss" scoped>
.developerPanel {
  .developerConfirm {
    display: grid;
    justify-items: center;
    padding-block: 24px;

    .confirmCard {
      width: min(100%, 460px);
      border-radius: var(--ui-radius);

      h3 {
        display: flex;
        align-items: center;
        gap: 8px;
        margin: 0;
        color: var(--el-text-color-primary);
        font-size: 16px;

        svg { flex-shrink: 0; color: var(--el-color-warning); }
      }

      p {
        margin: 12px 0;
        font-size: 14px;
        line-height: 1.7;
        color: var(--el-text-color-regular);
      }

      .el-button { margin-top: 4px; }
    }
  }

  .developer {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 22px;
    padding-bottom: 8px;

    .rowAction { width: 160px; }
    .feedback {
      display: block;
      margin-block: 6px 12px;
      overflow-wrap: anywhere;
    }

    .urlEditor, .installOptions, .storageToolbar, .storageActions, .storageHeader {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;

      .el-button { margin-inline-start: 0; }
    }

    .urlEditor {
      width: 100%;
      .el-input { flex: 1 1 180px; min-width: 0; }
    }

    .pluginInstaller, .storageManager {
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding-inline-start: var(--iconSpace);
      padding-bottom: 14px;

      p {
        margin: 0;
        font-size: 13px;
        line-height: 1.6;
        color: var(--el-text-color-regular);
      }
    }

    .pluginInstaller {
      align-items: flex-start;

      .installOptions {
        width: 100%;
        column-gap: 16px;
        .el-checkbox { height: auto; min-height: 32px; white-space: normal; }
      }
    }

    .storageManager {
      .storageItem {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: 8px;
        padding-top: 10px;
        border-block-start: 1px solid var(--el-border-color-lighter);
        overflow-wrap: anywhere;

        .storageHeader {
          justify-content: space-between;
          .storageKey { color: var(--el-text-color-primary); font-size: 13px; font-weight: 500; }
          .storageActions .el-button { padding-inline: 6px; }
        }

        .storageActions { justify-content: flex-end; }
        .storageValue {
          overflow: auto;
          max-height: 120px;
          white-space: pre-wrap;
          font-size: 13px;
          line-height: 1.5;
          color: var(--el-text-color-secondary);
        }
      }
    }

    @container generalGroup (max-width: 540px) {
      .rowAction, .pluginInstaller > .el-button { width: 100%; }
      .pluginInstaller, .storageManager { padding-inline-start: 0; }
      .storageToolbar .el-button { flex: 1 1 auto; }
    }

    @container generalGroup (max-width: 360px) {
      .urlEditor .el-button { width: 100%; }
      .el-button { height: auto; min-height: 32px; white-space: normal; }
    }
  }
}
</style>
