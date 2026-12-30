<template>
  <div v-loading="loading" class="deviceLink">
    <section class="overview" aria-labelledby="deviceLinkTitle">
      <div class="intro">
        <div v-if="isRemoteConnection" class="introCopy">
          <h3 id="deviceLinkTitle">{{ mobileConnection.name || "Toonflow" }}</h3>
          <code dir="ltr">{{ mobileConnection.url }}</code>
          <p>当前使用这个设备的项目与配置。断开后恢复独立运行，才可以允许其他设备连接。</p>
          <div class="connectionState" aria-live="polite">
            <el-tag :type="mobileConnection.online === true ? mobileConnectionVersionWarning ? 'warning' : 'success' : mobileConnection.online === false ? 'danger' : 'info'">{{ mobileConnectionLabel }}</el-tag>
            <el-button :icon="IconLinkOff" :loading="saving" @click="disconnectRemote">断开并独立运行</el-button>
          </div>
        </div>
        <div v-else class="introCopy">
          <h3 id="deviceLinkTitle">允许其他设备连接</h3>
          <p v-if="isMobile">其他手机和电脑可连接这部手机，使用本机的项目与配置。共享时请保持 Toonflow 在前台运行。</p>
          <p v-else>其他电脑和手机可连接这台电脑，使用本机的项目与配置。共享时请保持 Toonflow 运行。</p>
          <div class="connectionState" aria-live="polite">
            <el-switch :modelValue="form.enabled" :disabled="busy || !status" aria-label="允许其他设备连接" @change="value => saveConfig(value === true)" />
            <span v-if="status">{{ status.enabled ? "共享中" : status.hubEnabled ? "共享未运行" : "已关闭" }}</span>
            <span v-if="status?.enabled" class="connectionCount">{{ onlineCount }} 台设备在线</span>
          </div>
        </div>
        <div class="connectionMap" :class="{ enabled: isRemoteConnection ? mobileConnection.online : status?.enabled }" role="img" aria-label="电脑之间、手机之间以及电脑和手机之间均可互联" dir="ltr">
          <svg class="deviceArt" viewBox="0 0 316 168" fill="none" stroke-width="1.5">
            <path class="signal" d="M96 35C132 35 104 84 148 84H168C212 84 184 35 220 35 M68 126H92C132 126 104 84 148 84 M248 126H224C184 126 212 84 168 84" />
            <g v-for="x in [8, 216]" :key="x" :transform="`translate(${x} 6)`">
              <g class="deviceFrame">
                <path d="M38 54H54L57 66H35Z" />
                <rect x="24" y="66" width="44" height="4" rx="2" />
                <rect width="92" height="57" rx="7" />
              </g>
              <rect class="screen" x="4" y="4" width="84" height="49" rx="4" />
              <image class="brand" :href="logoUrl" x="31" y="13.5" width="30" height="30" />
            </g>
            <g v-for="x in [36, 244]" :key="x" :transform="`translate(${x} 94)`">
              <rect class="deviceFrame" width="36" height="65" rx="7" />
              <rect class="screen" x="3" y="3" width="30" height="59" rx="5" />
              <image class="brand" :href="logoUrl" x="9" y="23.5" width="18" height="18" />
              <path d="M15 7H21M13 58H23" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
            </g>
          </svg>
          <span class="signalIcon">
            <icon-link v-if="isRemoteConnection" aria-hidden="true" />
            <icon-world v-else-if="addressMode === 'public'" aria-hidden="true" />
            <icon-wifi v-else aria-hidden="true" />
          </span>
        </div>
      </div>
    </section>
    <el-alert v-if="isRemoteConnection && mobileConnectionVersionWarning" :title="mobileConnectionVersionWarning" type="warning" :closable="false" showIcon />
    <el-alert v-if="error" :title="error" type="error" :closable="false" showIcon />

    <template v-if="!isRemoteConnection">
      <el-button v-if="!status && !loading" :icon="IconRefresh" @click="loadStatus()">重新加载</el-button>
      <template v-if="status?.enabled">
        <section class="pairingSection" aria-labelledby="pairingTitle">
          <div class="pairingIntro">
            <div class="sectionHeader">
              <h3 id="pairingTitle">连接新设备</h3>
              <el-button text :icon="pairing ? IconRefresh : IconQrcode" :loading="generating" :disabled="busy || !pairingUrl" @click="generatePairing">
                {{ pairing ? "刷新二维码" : pairedSuccessfully ? "连接另一个设备" : "生成二维码" }}
              </el-button>
            </div>
            <p v-if="addressMode === 'lan'">在同一 Wi-Fi 下，打开另一台设备的“设备互联”，扫码或手动输入。</p>
            <p v-else>打开另一台设备的“设备互联”，扫码或手动输入，即可通过公网连接。</p>
          </div>
          <div v-if="pairing" class="pairingCode">
            <q-r-code :value="pairing.qrCode" :size="176" type="svg" color="#18181b" bgColor="#ffffff" borderless role="img" aria-label="设备配对二维码" />
          </div>
          <p v-else-if="generating" role="status">正在准备二维码…</p>
          <el-alert v-else-if="pairingNotice" :title="pairingNotice" :type="pairedSuccessfully && pairedDevice?.online ? 'success' : 'info'" :closable="false" showIcon />
          <el-alert v-else-if="!pairingUrl" :title="addressMode === 'lan' ? '没有找到可用的 Wi-Fi 地址，请检查本机网络，或在高级选项中选择其他连接方式。' : '请在高级选项中填写并保存公网连接地址。'" type="warning" :closable="false" showIcon />
          <div v-if="pairing?.manualCode" class="manualConnection" role="group" aria-label="手动连接信息">
            <div class="manualField">
              <span>连接地址</span>
              <div class="fieldValue">
                <code dir="ltr">{{ pairing.url }}</code>
                <el-button text :icon="IconCopy" aria-label="复制地址" @click="copyConnectionInfo(pairing.url)">复制</el-button>
              </div>
            </div>
            <div class="manualField">
              <span>12 位配对码</span>
              <div class="fieldValue">
                <code class="manualCode" dir="ltr">{{ formattedManualCode }}</code>
                <el-button text :icon="IconCopy" aria-label="复制配对码" @click="copyConnectionInfo(formattedManualCode)">复制</el-button>
              </div>
            </div>
          </div>
        </section>

        <section class="devicePanel" aria-labelledby="linkedDevicesTitle">
          <div class="sectionHeader">
            <h3 id="linkedDevicesTitle">设备连接状态</h3>
            <el-button :icon="IconRefresh" :disabled="busy" text aria-label="刷新设备连接状态" @click="loadStatus(false, true)">刷新</el-button>
          </div>
          <div v-for="device in status.devices" :key="device.id" class="deviceItem">
            <icon-devices :size="18" aria-hidden="true" />
            <span>{{ device.name }}</span>
            <span class="deviceState" :class="{ online: device.online }">{{ device.online ? "已连接" : "离线" }}</span>
            <el-button type="danger" text :disabled="busy" @click="revokeDevice(device.id)">撤销</el-button>
            <el-alert v-if="device.online && getDeviceVersionWarning(status.appVersion, device.appVersion)" class="deviceVersionWarning" :title="getDeviceVersionWarning(status.appVersion, device.appVersion)" type="warning" :closable="false" showIcon />
          </div>
          <p v-if="!status.devices.length">等待设备连接</p>
        </section>
      </template>

      <el-collapse v-model="expandedSections" class="advancedSettings">
        <el-collapse-item name="advanced">
          <template #title>
            <span class="optionHeader">
              <span class="optionIcon"><icon-adjustments-horizontal :size="21" aria-hidden="true" /></span>
              <strong>高级选项</strong>
              <span v-if="status" class="optionSummary">
                <span>{{ addressMode === "lan" ? "同一 Wi-Fi" : "公网连接" }}</span>
                <span v-if="form.port">互联端口 {{ form.port }}</span>
              </span>
            </span>
          </template>
          <el-form class="connectionForm" labelPosition="top" :disabled="busy || !status" aria-label="连接设置">
            <el-form-item label="连接方式">
              <el-radio-group v-model="addressMode" aria-label="连接方式">
                <el-radio-button value="lan">同一 Wi-Fi</el-radio-button>
                <el-radio-button value="public">公网连接</el-radio-button>
              </el-radio-group>
            </el-form-item>
            <el-form-item label="互联端口">
              <el-input-number v-model="form.port" :min="1" :max="65535" :precision="0" controlsPosition="right" aria-label="互联端口" />
              <p>通常无需修改。</p>
            </el-form-item>
            <el-form-item v-if="addressMode === 'lan'" class="addressField" label="本机地址">
              <el-select v-if="(status?.addresses.length ?? 0) > 1" v-model="selectedAddress" aria-label="局域网地址">
                <el-option v-for="address in status?.addresses ?? []" :key="address" :label="address" :value="address" />
              </el-select>
              <code v-else dir="ltr">{{ selectedAddress || "未找到可用地址" }}</code>
              <p>无法连接时可尝试其他地址，并检查本机是否允许 Toonflow 访问局域网。</p>
            </el-form-item>
            <el-form-item v-else class="addressField" label="公网 HTTPS 地址">
              <el-input v-model="form.publicUrl" placeholder="https://toonflow.example.com" aria-label="公网 HTTPS 地址" />
              <p>请将这个 HTTPS 地址转发到互联端口，保留请求路径。保存后生效。</p>
            </el-form-item>
          </el-form>
        </el-collapse-item>
        <el-collapse-item v-if="!isMobile" name="directories">
          <template #title>
            <span class="optionHeader">
              <span class="optionIcon"><icon-folder :size="21" aria-hidden="true" /></span>
              <strong>共享工作目录</strong>
              <span v-if="status" class="optionSummary">{{ form.directories.length }} 个目录</span>
            </span>
          </template>
          <div class="sectionHeader">
            <p>连接的设备可访问这些目录和服务器自带的工作区。首次开启会使用已有项目的工作目录。</p>
            <el-button :icon="IconFolderPlus" :disabled="busy || !status" @click="addDirectory">添加目录</el-button>
          </div>
          <div v-if="form.directories.length" class="directoryList">
            <el-tag v-for="directory in form.directories" :key="directory" class="directoryTag" :closable="!busy" :title="directory" @close="removeDirectory(directory)">{{ directory }}</el-tag>
          </div>
        </el-collapse-item>
      </el-collapse>
      <el-button v-if="expandedSections.length" class="primaryAction" :loading="saving" :disabled="busy || !status || !dirty" @click="saveConfig()">保存修改</el-button>
      <workspacePicker v-if="!isMobile" ref="directoryPicker" hideTrigger />
    </template>
  </div>
</template>

<script setup lang="ts">
import axios from "axios";
import { msg, translate, type MessageDescriptor } from "@toonflow/i18n/vue";
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { QRCode } from "tdesign-vue-next";
import {
  IconAdjustmentsHorizontal, IconCopy, IconDevices, IconFolder, IconFolderPlus, IconLink,
  IconLinkOff, IconQrcode, IconRefresh, IconWifi, IconWorld,
} from "@tabler/icons-vue";
import logoUrl from "@toonflow/assets/logo.svg";
import { useWorkspaceStore } from "@/stores/workspace";
import workspacePicker from "@/pages/home/workspacePicker.vue";
import { writeClipboardText } from "@/lib/clipboard";
import { changeDeviceConnection, deviceHubEnabled, getDeviceVersionWarning, mobileConnection, mobileConnectionLabel, mobileConnectionVersionWarning } from "@/lib/mobile";
import { actualPlatform, isMobile, isRemoteConnection } from "@/lib/platform";

type LinkStatus = { enabled: boolean; hubEnabled?: boolean; initialized: boolean; pairingAvailable: boolean; port: number; addresses: string[]; publicUrl: string; directories: string[]; appVersion?: string; devices: { id: string; name: string; online: boolean; lastSeen?: number; appVersion?: string }[] };
type Pairing = { qrCode: string; manualCode: string; url: string };
type ApiResponse<T> = { code: number; data: T; message?: string };

const props = withDefaults(defineProps<{ visible?: boolean }>(), { visible: true });
const workspaceStore = useWorkspaceStore();
const headers = { "x-toonflow-mobile-link": "1" };
const status = ref<LinkStatus>();
const onlineCount = computed(() => status.value?.devices.filter(device => device.online).length ?? 0);
const expandedSections = ref<string[]>([]);
const form = reactive({ enabled: false, port: 43123, publicUrl: "", directories: [] as string[] });
const directoryPicker = ref<InstanceType<typeof workspacePicker>>();
const addressMode = ref<"lan" | "public">("lan");
const selectedAddress = ref("");
const pairing = ref<Pairing>();
const formattedManualCode = computed(() => (pairing.value?.manualCode ?? "").replace(/(\d{4})(?=\d)/g, "$1 "));
const pairingMessage = ref<string | MessageDescriptor>("");
const pairedSuccessfully = ref(false);
const pairingFinished = ref(false);
const pairedDevice = computed(() => status.value?.devices.find(device => !pairingDeviceIds.has(device.id)));
const pairingNotice = computed(() => {
  if (!pairedSuccessfully.value) return translate(pairingMessage.value);
  if (pairedDevice.value?.online) return translate("设备已连接");
  return pairedDevice.value?.lastSeen !== undefined ? translate("设备连接已断开") : translate("配对成功，等待设备连接");
});
const error = ref("");
const loading = ref(false);
const saving = ref(false);
const generating = ref(false);
const revoking = ref(false);
const selecting = ref(false);
const busy = computed(() => loading.value || saving.value || generating.value || revoking.value || selecting.value);
const pairingUrl = computed(() => addressMode.value === "public" ? status.value?.publicUrl ?? "" : selectedAddress.value);
const dirty = computed(() => !!status.value && (!status.value.initialized || form.enabled !== (status.value.hubEnabled ?? status.value.enabled) || form.port !== status.value.port
  || form.publicUrl.trim() !== status.value.publicUrl || JSON.stringify(form.directories) !== JSON.stringify(status.value.directories)));
let readController: AbortController | undefined;
let pairingController: AbortController | undefined;
let autoPairingUrl = "";
let pairingDeviceIds = new Set<string>();
let polling = false;
let timer: ReturnType<typeof setInterval> | undefined;

function errorMessage(cause: unknown) {
  return axios.isAxiosError<{ message?: string }>(cause) ? cause.response?.data?.message || cause.message : cause instanceof Error ? cause.message : translate("操作失败，请重试");
}

async function copyConnectionInfo(value: string) {
  try {
    await writeClipboardText(value);
    ElMessage.success("已复制");
  } catch {
    ElMessage.error("复制失败，请手动选择并复制");
  }
}

async function disconnectRemote() {
  if (saving.value) return;
  saving.value = true;
  error.value = "";
  try {
    await changeDeviceConnection("disconnect");
  } catch (cause) {
    error.value = errorMessage(cause);
    saving.value = false;
  }
}

function applyStatus(next: LinkStatus, resetForm: boolean) {
  status.value = next;
  deviceHubEnabled.value = next.hubEnabled ?? next.enabled;
  form.enabled = deviceHubEnabled.value;
  if (resetForm) Object.assign(form, {
    port: next.port, publicUrl: next.publicUrl,
    directories: actualPlatform.isMobile ? [] : next.initialized === false ? [...new Set(workspaceStore.projectList.map(project => project.directory))] : [...next.directories],
  });
  if (!next.addresses.includes(selectedAddress.value)) selectedAddress.value = next.addresses[0] ?? "";
}

async function loadStatus(resetForm = true, quiet = false) {
  if (isRemoteConnection) return;
  if (quiet && (busy.value || polling || !props.visible || document.hidden)) return;
  readController?.abort();
  const request = new AbortController();
  readController = request;
  polling = quiet;
  if (!quiet) {
    loading.value = true;
    error.value = "";
  }
  try {
    const { data } = await axios.get<ApiResponse<LinkStatus>>("/api/mobileLink/status", { headers, signal: request.signal, timeout: 8000 });
    if (request.signal.aborted) return;
    if (data.code !== 200) throw new Error(data.message || "读取互联状态失败");
    const preserveForm = quiet || !resetForm && dirty.value;
    if (pairing.value && !data.data.pairingAvailable) {
      pairedSuccessfully.value = data.data.devices.some(device => !pairingDeviceIds.has(device.id));
      pairingMessage.value = pairedSuccessfully.value ? "" : msg`二维码已更新，请重新生成。`;
      pairingFinished.value = true;
      pairing.value = undefined;
    }
    if (pairedSuccessfully.value && !data.data.devices.some(device => !pairingDeviceIds.has(device.id))) {
      pairedSuccessfully.value = false;
      pairingMessage.value = msg`设备授权已撤销，可重新生成二维码。`;
    }
    applyStatus(data.data, !preserveForm);
    if (!data.data.enabled) pairing.value = undefined;
    if (!quiet && !pairing.value && !pairingFinished.value) autoPairingUrl = "";
  } catch (cause) {
    if (!request.signal.aborted) {
      if (!quiet) error.value = errorMessage(cause);
      else if (status.value) status.value = { ...status.value, devices: status.value.devices.map(device => ({ ...device, online: false })) };
    }
  } finally {
    if (readController === request) {
      loading.value = false;
      polling = false;
    }
  }
}

async function saveConfig(enabled = form.enabled) {
  if (isRemoteConnection || busy.value || !status.value) return;
  readController?.abort();
  form.enabled = enabled;
  saving.value = true;
  error.value = "";
  try {
    if (!Number.isInteger(form.port) || form.port < 1 || form.port > 65535) throw new Error("请输入 1–65535 之间的端口");
    const { data } = await axios.put<ApiResponse<LinkStatus>>("/api/mobileLink/config", { ...form, publicUrl: form.publicUrl.trim() }, { headers });
    if (data.code !== 200) throw new Error(data.message || "保存配置失败");
    applyStatus(data.data, true);
    pairing.value = undefined;
    pairingMessage.value = "";
    pairedSuccessfully.value = pairingFinished.value = false;
    autoPairingUrl = "";
    ElMessage.success("互联配置已保存");
  } catch (cause) {
    form.enabled = status.value.hubEnabled ?? status.value.enabled;
    error.value = errorMessage(cause);
  } finally {
    saving.value = false;
  }
}

async function addDirectory() {
  if (busy.value) return;
  selecting.value = true;
  try {
    const directory = await directoryPicker.value?.chooseDirectory();
    if (directory && !form.directories.includes(directory)) form.directories.push(directory);
  } finally {
    selecting.value = false;
  }
}

function removeDirectory(directory: string) {
  if (!busy.value) form.directories = form.directories.filter(item => item !== directory);
}

async function generatePairing() {
  if (busy.value || !props.visible || !status.value?.enabled || !pairingUrl.value) return;
  const url = pairingUrl.value;
  if (polling) readController?.abort();
  autoPairingUrl = url;
  const request = new AbortController();
  pairingController = request;
  generating.value = true;
  pairing.value = undefined;
  pairingMessage.value = "";
  pairedSuccessfully.value = pairingFinished.value = false;
  error.value = "";
  try {
    const { data } = await axios.post<ApiResponse<Pairing>>("/api/mobileLink/pairing", { url }, { headers, signal: request.signal });
    if (request.signal.aborted || !props.visible || url !== pairingUrl.value) return;
    if (data.code !== 200) throw new Error(data.message || "生成二维码失败");
    pairing.value = data.data;
    pairingDeviceIds = new Set(status.value.devices.map(device => device.id));
  } catch (cause) {
    if (!request.signal.aborted) error.value = errorMessage(cause);
  } finally {
    if (pairingController === request) generating.value = false;
  }
}

async function revokeDevice(id: string) {
  if (busy.value) return;
  revoking.value = true;
  error.value = "";
  try {
    await ElMessageBox.confirm("撤销后，这个设备将无法继续访问当前 Toonflow。", "撤销设备授权", { confirmButtonText: "撤销授权", cancelButtonText: "取消", type: "warning" });
    const { data } = await axios.post<ApiResponse<unknown>>("/api/mobileLink/revoke", { id }, { headers });
    if (data.code !== 200) throw new Error(data.message || "撤销授权失败");
    await loadStatus(false);
  } catch (cause) {
    if (cause !== "cancel" && cause !== "close") error.value = errorMessage(cause);
  } finally {
    revoking.value = false;
  }
}

watch(pairingUrl, () => {
  pairing.value = undefined;
  pairingMessage.value = "";
  pairedSuccessfully.value = pairingFinished.value = false;
  autoPairingUrl = "";
});
watch(() => props.visible, visible => {
  readController?.abort();
  pairingController?.abort();
  pairingController = undefined;
  generating.value = false;
  loading.value = polling = false;
  pairing.value = undefined;
  pairingMessage.value = "";
  pairedSuccessfully.value = pairingFinished.value = false;
  autoPairingUrl = "";
  if (!visible || isRemoteConnection) return;
  addressMode.value = "lan";
  selectedAddress.value = "";
  void loadStatus();
}, { immediate: true });
watch([() => props.visible, () => status.value?.enabled], updatePolling);
watch([() => props.visible, () => status.value?.enabled, pairingUrl, pairing, busy], () => {
  if (props.visible && status.value?.enabled && pairingUrl.value && !pairing.value && !pairingFinished.value && !busy.value && autoPairingUrl !== pairingUrl.value) {
    void generatePairing();
  }
});

function updatePolling() {
  clearInterval(timer);
  if (props.visible && status.value?.enabled && !isRemoteConnection && !document.hidden) {
    timer = setInterval(() => { void loadStatus(false, true); }, 3000);
  }
}

function visibilityChanged() {
  updatePolling();
  if (!document.hidden) void loadStatus(false, true);
}

onMounted(() => document.addEventListener("visibilitychange", visibilityChanged));
onBeforeUnmount(() => {
  readController?.abort();
  pairingController?.abort();
  clearInterval(timer);
  document.removeEventListener("visibilitychange", visibilityChanged);
});
</script>

<style lang="scss" scoped>
@use "../../connectionPanel";

:global(.settings .panelContent:has(.deviceLink)) { padding-bottom: 8px; }

.deviceLink {
  @include connectionPanel.layout;

  code {
    min-width: 0;
    color: var(--el-text-color-primary);
    font: 13px/1.5 ui-monospace, SFMono-Regular, Consolas, monospace;
    user-select: text;
  }

  .overview .intro {
    .introCopy {
      min-width: 0;

      code { display: block; margin-top: 6px; }
      .el-tag { max-width: 100%; height: auto; padding-block: 5px; white-space: normal; line-height: 1.4; }
    }

    .connectionMap {
      .deviceArt {
        display: block;
        width: 100%;
        filter: drop-shadow(0 4px 5px #00000012);

        .signal { stroke: currentColor; stroke-dasharray: 4 4; }
        .deviceFrame { fill: var(--el-bg-color-overlay); stroke: var(--el-border-color-darker); }
        .screen { fill: var(--el-text-color-primary); }
        .brand { filter: invert(1); }
        .dark & .brand { filter: none; }
      }

      .signalIcon {
        position: absolute;
        top: 50%;
        left: 50%;
        transform: translate(-50%, -50%);
        display: grid;
        place-items: center;
        width: 14%;
        aspect-ratio: 1;
        border-radius: 50%;
        border: 1px solid var(--el-border-color);
        color: var(--el-text-color-regular);
        background: var(--el-bg-color-overlay);

        svg { width: 60%; height: auto; }
      }

      &.enabled {
        .signal { stroke: var(--el-color-primary); stroke-dasharray: none; }
        .signalIcon {
          color: var(--el-color-primary);
          border-color: currentColor;
          box-shadow: 0 0 0 4px var(--el-color-primary-light-9);
        }
      }
    }
  }

  .sectionHeader {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 8px 12px;

    p { flex: 1 1 270px; }
    .el-button.is-text { padding-inline: 8px; font-size: 13px; }
  }

  .pairingSection {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-items: center;
    gap: 12px 24px;

    @container (min-width: 560px) {
      &:has(.pairingCode) { grid-template-columns: 208px minmax(0, 1fr); }
      .pairingCode { grid-area: 1 / 1 / 3 / 2; }
    }

    .pairingCode {
      justify-self: center;
      width: min(208px, 100%);
      padding: 16px;
      border-radius: var(--ui-radius-large);
      background: #fff;
      box-shadow: 0 0 0 1px var(--el-border-color-lighter);

      :deep(.t-qrcode) { max-width: 100%; height: auto !important; }
      :deep(svg) { display: block; width: 100%; height: auto; }
    }

    .manualConnection {
      display: grid;
      gap: 10px;
      min-width: 0;

      .manualField {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: 4px;
        font-size: 13px;
        color: var(--el-text-color-regular);

        .fieldValue {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          padding: 3px 4px;
          padding-inline-start: 12px;
          background: var(--el-fill-color-light);
          border: 1px solid var(--el-border-color-lighter);
          border-radius: var(--ui-radius);

          .manualCode { font-size: 18px; font-weight: 600; letter-spacing: 1px; }
          .el-button { flex: none; padding-inline: 8px; font-size: 13px; }

          @container (max-width: 300px) {
            flex-wrap: wrap;
            padding-block: 8px;

            .manualCode { font-size: 15px; }
          }
        }
      }
    }
  }

  .devicePanel {
    padding-top: 16px;
    border-top: 1px solid var(--el-border-color-lighter);

    .deviceItem {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr) auto auto;
      align-items: center;
      gap: 10px;
      padding: 8px 0;
      font-size: 14px;

      & + .deviceItem { border-top: 1px solid var(--el-border-color-extra-light); }

      .deviceState {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 13px;
        color: var(--el-text-color-regular);

        &::before {
          content: "";
          width: 7px;
          height: 7px;
          border-radius: 50%;
          background: var(--el-text-color-placeholder);
        }
        &.online::before { background: var(--el-color-success); }
      }

      .deviceVersionWarning { grid-column: 1 / -1; }

      @container (max-width: 360px) {
        grid-template-columns: auto minmax(0, 1fr) auto;
        .deviceState { grid-column: 2; }
      }
    }
  }

  .advancedSettings {
    --el-collapse-header-bg-color: transparent;
    --el-collapse-content-bg-color: transparent;
    border: 0;

    :deep(.el-collapse-item__title) { min-width: 0; }

    .optionHeader {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr) auto;
      align-items: center;
      gap: 4px 14px;
      padding: 16px 0;
      padding-inline-end: 12px;
      line-height: 1.5;
      text-align: start;

      .optionIcon {
        display: grid;
        place-items: center;
        width: 40px;
        height: 40px;
        background: var(--el-fill-color-light);
        border-radius: var(--ui-radius-large);
      }

      strong { font-size: 15px; font-weight: 600; }

      .optionSummary {
        display: flex;
        flex-wrap: wrap;
        gap: 4px 16px;
        font-size: 13px;
        font-weight: 400;
        color: var(--el-text-color-regular);
      }

      @container (max-width: 510px) {
        grid-template-columns: auto minmax(0, 1fr);
        gap: 2px 10px;

        .optionIcon { grid-row: 1 / 3; }
        .optionSummary { grid-column: 2; }
      }
    }

    .connectionForm {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      gap: 16px;

      .el-form-item {
        min-width: 0;
        margin: 0;

        .el-input-number { max-width: 100%; }
        p { flex-basis: 100%; margin-top: 6px; }
      }

      .addressField { grid-column: 1 / -1; }
      @container (max-width: 510px) { grid-template-columns: minmax(0, 1fr); }
    }

    .directoryList {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 12px;

      .directoryTag {
        max-width: 100%;
        height: auto;
        padding: 6px 10px;
        :deep(.el-tag__content) { min-width: 0; overflow-wrap: anywhere; white-space: normal; }
      }
    }
  }

  .primaryAction { justify-self: end; }
}
</style>
