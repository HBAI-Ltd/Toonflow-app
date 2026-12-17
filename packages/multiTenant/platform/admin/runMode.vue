<template>
  <article class="adminPage runModePage">
    <overviewAccess :request="request" :addresses="hostState?.addresses ?? []" :adminPath="hostState?.adminPath" :port="accessPort" @sessionExpired="emit('sessionExpired')" />

    <section ref="maintenanceArea" class="settingSection" aria-labelledby="runModeMaintenanceTitle">
      <div class="settingHeader"><h3 id="runModeMaintenanceTitle">{{ translate("创作端维护") }}</h3></div>
      <el-alert v-if="maintenanceError" :title="maintenanceError" type="error" :closable="false" showIcon>
        <el-button v-if="!maintenance" link type="primary" @click="loadMaintenance">{{ translate("重试") }}</el-button>
      </el-alert>
      <div class="settingCard">
        <div class="settingRow">
          <div class="settingInfo">
            <label class="rowTitle" for="runModeMaintenance">{{ translate("维护模式") }}</label>
            <p id="runModeMaintenanceHint" class="description">{{ translate("开启后成员暂时无法创作。管理员仍可使用后台，已开始的生成任务会继续运行。") }}</p>
          </div>
          <div class="rowControl">
            <el-button v-if="maintenance && !maintenance.enabled" size="small" :aria-expanded="showOptions" aria-controls="maintenanceOptions" :disabled="maintenanceSaving" @click="showOptions = !showOptions">
              {{ showOptions ? translate("收起设置") : maintenanceChanged ? translate("维护设置未保存") : translate("说明与定时") }}
            </el-button>
            <el-tag v-if="maintenance?.enabled" type="warning" size="small">{{ maintenance.endsAt ? `${translate("维护中")} · ${formatTime(maintenance.endsAt)} ${translate("自动结束")}` : translate("维护中") }}</el-tag>
            <el-switch id="runModeMaintenance" :modelValue="maintenance?.enabled ?? false" :loading="maintenanceSaving" :disabled="!maintenance || maintenanceSaving"
              :aria-label="translate('维护模式')" aria-describedby="runModeMaintenanceHint" @change="toggleMaintenance" />
          </div>
        </div>
        <el-form v-if="maintenance" v-show="showOptions || maintenance.enabled" id="maintenanceOptions" class="settingRow stackedRow" :disabled="maintenanceSaving" @submit.prevent="saveMaintenance(maintenance.enabled)">
          <div class="settingInfo">
            <label class="rowTitle" for="runModeMaintenanceMessage">{{ translate("维护说明") }}</label>
            <p id="runModeMaintenanceMessageHint" class="description">{{ translate("显示在登录页和成员维护页。留空时使用默认说明。") }}</p>
          </div>
          <el-input id="runModeMaintenanceMessage" v-model="maintenanceMessage" type="textarea" :autosize="{ minRows: 2, maxRows: 5 }" :maxlength="500" showWordLimit aria-describedby="runModeMaintenanceMessageHint" />
          <div class="endsAtRow">
            <label class="rowTitle" for="runModeMaintenanceEndsAt">{{ translate("定时结束") }}</label>
            <el-date-picker id="runModeMaintenanceEndsAt" v-model="maintenanceEndsAt" type="datetime" valueFormat="x" size="small" clearable :disabledDate="(date: Date) => date.getTime() < Date.now() - 86400000"
              :placeholder="translate('不定时，手动结束')" :aria-label="translate('定时结束')" />
            <span class="description">{{ translate("到点后自动结束维护，成员恢复使用。") }}</span>
          </div>
          <div class="formActions">
            <span v-if="!maintenance.enabled" class="description">{{ translate("保存设置不会开启维护。") }}</span>
            <el-button v-if="maintenanceChanged" size="small" @click="resetMaintenance">{{ translate("撤销修改") }}</el-button>
            <el-button size="small" nativeType="submit" :loading="maintenanceSaving" :disabled="maintenanceSaving || !maintenanceChanged">{{ translate("保存设置") }}</el-button>
          </div>
        </el-form>
      </div>
    </section>

    <section class="settingSection" aria-labelledby="runModeTitle">
      <div class="settingHeader"><h3 id="runModeTitle">{{ translate("运行模式") }}</h3></div>
      <el-alert v-if="modeError" :title="modeError" type="error" :closable="false" showIcon>
        <el-button link type="primary" @click="loadHost">{{ translate("重新读取") }}</el-button>
      </el-alert>
      <div class="settingCard">
        <div class="settingRow">
          <div class="settingInfo">
            <p class="rowTitle">{{ translate("多租户模式") }}</p>
            <p class="description">{{ translate("切回单机模式后需要重启服务。账号、项目和设置会保留。") }}</p>
          </div>
          <div class="rowControl">
            <el-tag v-if="hostState?.locked" type="info" size="small">{{ translate("运行模式由启动参数指定，不能在这里修改") }}</el-tag>
            <template v-else-if="hostState?.pending">
              <el-tag type="warning" size="small">{{ translate("已设置为单机模式，重新启动后生效") }}</el-tag>
              <el-button size="small" :loading="modeSaving" :disabled="modeSaving" @click="changeMode(true)">{{ translate("继续使用多租户") }}</el-button>
            </template>
            <el-button v-else-if="hostState" size="small" :loading="modeSaving" :disabled="modeSaving" @click="changeMode(false)">{{ translate("切回单机模式") }}</el-button>
          </div>
        </div>
      </div>
    </section>
  </article>
</template>

<script setup lang="ts">
import { locale, translate } from "@toonflow/i18n/vue";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import overviewAccess from "./overviewAccess.vue";
import { ElAlert, ElButton, ElDatePicker, ElForm, ElInput, ElMessage, ElMessageBox, ElSwitch, ElTag } from "element-plus";
import type { AdminRequest } from "@toonflow/multi-tenant-scaffold/admin/types";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/date-picker/style/css";
import "element-plus/es/components/form/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/switch/style/css";
import "element-plus/es/components/message/style/css";
import "element-plus/es/components/message-box/style/css";
import "element-plus/es/components/tag/style/css";

type HostState = { addresses: string[]; adminPath: string; locked: boolean; pending: boolean; port: number };
// endsAt 是定时结束的时间（毫秒），0 表示不定时。
type Maintenance = { enabled: boolean; message: string; endsAt: number };
const props = defineProps<{ request: AdminRequest; enabled: boolean; saving: boolean; creationUrl: string }>();
const emit = defineEmits<{ sessionExpired: [] }>();
const controller = new AbortController();
const hostState = ref<HostState | null>(null);
const modeSaving = ref(false);
const modeError = ref("");
const route = useRoute();
const showOptions = ref(false);
const maintenanceArea = ref<HTMLElement>();
watch(() => route.query.section, async section => {
  showOptions.value = section === "maintenance";
  await nextTick();
  if (section === "maintenance") maintenanceArea.value?.scrollIntoView({ block: "start" });
  if (section === "access") maintenanceArea.value?.closest(".adminPage")?.scrollIntoView({ block: "start" });
}, { immediate: true });
const maintenance = ref<Maintenance>();
const maintenanceMessage = ref("");
const maintenanceEndsAt = ref<number | null>(null);
const maintenanceChanged = computed(() => !!maintenance.value && (maintenanceMessage.value.trim() !== maintenance.value.message || Number(maintenanceEndsAt.value ?? 0) !== maintenance.value.endsAt));
function formatTime(value: number) { return new Intl.DateTimeFormat(locale.value, { dateStyle: "short", timeStyle: "short" }).format(value); }
const maintenanceSaving = ref(false);
const maintenanceError = ref("");
const accessPort = computed(() => {
  try {
    const url = new URL(props.creationUrl);
    return url.port || (url.protocol === "https:" ? "443" : "80");
  } catch { return hostState.value ? String(hostState.value.port) : ""; }
});

function errorMessage(cause: unknown, fallback: string) {
  if ((cause as { status?: number } | null)?.status === 401) emit("sessionExpired");
  return cause instanceof Error ? cause.message : fallback;
}

function resetMaintenance() {
  if (!maintenance.value) return;
  maintenanceMessage.value = maintenance.value.message;
  maintenanceEndsAt.value = maintenance.value.endsAt || null;
  maintenanceError.value = "";
}

async function loadMaintenance() {
  maintenanceError.value = "";
  try {
    maintenance.value = (await props.request<{ maintenance: Maintenance }>({ method: "GET", url: "/api/multiTenant/state", signal: controller.signal })).maintenance;
    resetMaintenance();
  } catch (cause) { if (!controller.signal.aborted) maintenanceError.value = errorMessage(cause, translate("读取失败，请重试")); }
}

// 开启前确认一次：成员会立刻被挡在维护页外；手动结束维护直接生效，同时清掉定时结束。
async function toggleMaintenance(value: boolean | string | number) {
  if (typeof value !== "boolean" || !maintenance.value || maintenanceSaving.value) return;
  if (value) {
    try {
      const endsAt = Number(maintenanceEndsAt.value ?? 0);
      if (endsAt && endsAt <= Date.now()) {
        showOptions.value = true;
        maintenanceError.value = translate("请选择未来的结束时间，或清空时间后手动结束维护。");
        return;
      }
      const schedule = endsAt ? formatTime(endsAt) + " " + translate("自动结束") : translate("需要手动结束维护");
      const notice = maintenanceChanged.value ? translate("本次设置将一并保存。") : "";
      await ElMessageBox.confirm(translate("开启后成员将立即暂停创作。") + notice + schedule, translate("开启维护"), {
        type: "warning", confirmButtonText: translate("开启"), cancelButtonText: translate("取消"), closeOnClickModal: false,
      });
    } catch { return; }
  }
  if (!controller.signal.aborted) await saveMaintenance(value);
}

async function saveMaintenance(enabled: boolean) {
  if (maintenanceSaving.value || !maintenance.value) return;
  const ending = !enabled && maintenance.value.enabled;
  const starting = enabled && !maintenance.value.enabled;
  maintenanceSaving.value = true;
  maintenanceError.value = "";
  try {
    maintenance.value = await props.request<Maintenance>({ method: "PUT", url: "/api/multiTenant/platform/maintenance", data: { enabled, message: maintenanceMessage.value.trim(), endsAt: ending ? 0 : Number(maintenanceEndsAt.value ?? 0) }, signal: controller.signal });
    resetMaintenance();
    ElMessage.success(ending ? translate("维护已结束") : starting ? translate("创作端已进入维护") : translate("已保存"));
  } catch (cause) { if (!controller.signal.aborted) maintenanceError.value = errorMessage(cause, translate("保存失败，请重试")); }
  finally { maintenanceSaving.value = false; }
}

async function loadHost() {
  modeError.value = "";
  try { hostState.value = await props.request<HostState>({ method: "GET", url: "/api/multiTenant/host/get", signal: controller.signal }); }
  catch (cause) { if (!controller.signal.aborted) modeError.value = errorMessage(cause, translate("读取失败，请重试")); }
}

// 运行模式在启动时确定：这里只改本机启动配置，重新启动后才生效。
async function changeMode(keepMultiTenant: boolean) {
  if (modeSaving.value || !hostState.value) return;
  modeError.value = "";
  if (!keepMultiTenant) {
    try {
      await ElMessageBox.confirm(translate("切回单机模式并重新启动后，成员将无法通过网址访问；账号、项目和设置都会保留。确定切回？"), translate("切回单机模式"), {
        type: "warning", confirmButtonText: translate("确认"), cancelButtonText: translate("取消"), closeOnClickModal: false,
      });
    } catch { return; }
  }
  modeSaving.value = true;
  try {
    await props.request({
      method: "POST", url: keepMultiTenant ? "/api/multiTenant/host/enable" : "/api/multiTenant/host/disable", signal: controller.signal,
      ...(keepMultiTenant ? { data: { port: hostState.value.port } } : {}),
    });
    ElMessage.success(keepMultiTenant ? translate("已保存") : translate("已设置为单机模式，重新启动后生效"));
    await loadHost();
  } catch (cause) {
    if (!controller.signal.aborted) modeError.value = errorMessage(cause, translate("操作失败，请重试"));
  } finally { modeSaving.value = false; }
}

onMounted(() => { void loadMaintenance(); void loadHost(); });
onBeforeUnmount(() => controller.abort());
</script>

<style lang="scss" scoped>
.runModePage {
  .formActions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; .description { margin-inline-end: auto; } .el-button { margin: 0; } }
  .endsAtRow { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; .description { margin: 0; } }
  .rowControl { max-width: 100%; :deep(.el-tag) { height: auto; min-height: 20px; line-height: 1.5; white-space: normal; } }
}
</style>
