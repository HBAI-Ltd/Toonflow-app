<template>
  <article v-if="admin" class="adminPage">
    <el-skeleton v-if="!state && !failure" :rows="2" animated />
    <section v-else class="settingSection" aria-labelledby="versionTitle">
      <div class="settingHeader">
        <h3 id="versionTitle">{{ translate("站点版本") }}</h3>
      </div>
      <div v-if="state" class="settingCard">
        <div class="settingRow">
          <div class="settingInfo">
            <p class="rowTitle">{{ translate("当前版本") }} {{ state.version }}</p>
            <p v-if="state.latestVersion && state.latestVersion !== state.version" class="description">
              {{ translate("最新版本") }} {{ state.latestVersion }}
            </p>
            <p v-else-if="state.latestHash" class="description">{{ translate("发现同版本的新构建") }} {{ state.latestHash.slice(0, 12) }}</p>
            <p v-if="!failure && statusText" class="description" role="status">{{ statusText }}</p>
          </div>
          <div v-if="!failure" class="rowControl">
            <el-button v-if="state.phase === 'installer'" size="small" :loading="loading" @click="request('read')">
              {{ translate("刷新状态") }}
            </el-button>
            <a v-if="state.downloadUrl" :href="state.downloadUrl" target="_blank" rel="noopener noreferrer">{{ translate("下载完整安装包") }}</a>
            <el-button v-else size="small" :icon="IconRefresh" :loading="checking" :disabled="busy" @click="request('check')">
              {{ state.phase === "failed" || state.phase === "installer" ? translate("重新检查") : translate("检查更新") }}
            </el-button>
            <el-button v-if="state.phase === 'available' && state.latestVersion" type="primary" size="small"
              :loading="applying" :disabled="busy" @click="confirming = true">{{ translate("一键更新") }}</el-button>
          </div>
        </div>
        <div v-if="state.phase === 'downloading' && (state.total || state.received) && !failure && !reconnecting" class="settingRow stackedRow">
          <el-progress v-if="state.total" :percentage="percent" :aria-label="translate('下载进度')" />
          <span v-if="state.received !== undefined" class="description">
            {{ formatModelSize(state.received) }}<template v-if="state.total"> / {{ formatModelSize(state.total) }}</template>
          </span>
        </div>
      </div>
      <el-alert v-if="failure" type="error" :title="failure" showIcon :closable="false">
        <el-button type="primary" link :loading="loading" @click="request('read')">{{ translate("刷新状态") }}</el-button>
      </el-alert>
      <el-alert v-else-if="state?.phase === 'failed'" type="error" showIcon :closable="false"
        :title="state.message || translate('更新失败，请重新检查。')" />
      <el-alert v-else-if="state?.phase === 'unavailable'" type="warning" showIcon :closable="false"
        :title="state.message || translate('当前部署方式需在主机上手动更新。')" />
    </section>
    <el-dialog v-model="confirming" :title="translate('确认更新')" width="min(420px, 92vw)" alignCenter>
      <p>{{ t`即将更新到 ${state?.latestVersion}。更新期间所有成员的连接会短暂中断，请先通知成员保存工作。` }}</p>
      <p v-if="state?.latestHash">{{ translate("目标构建号") }} {{ state.latestHash.slice(0, 12) }}</p>
      <p v-if="state?.usesSystemInstaller">{{ translate("下载完成后，请在运行站点的 Mac 上完成系统安装并重新启动应用。") }}</p>
      <p v-if="state?.requiresAuthorization">{{ translate("安装时需要在运行站点的 Linux 主机上授权，请确保有人可以操作。") }}</p>
      <template #footer>
        <el-button @click="confirming = false">{{ translate("取消") }}</el-button>
        <el-button type="primary" :disabled="busy" @click="request('apply')">{{ translate("确认更新") }}</el-button>
      </template>
    </el-dialog>
  </article>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import { IconRefresh } from "@tabler/icons-vue";
import { t, translate } from "@toonflow/i18n/vue";
import { formatModelSize } from "@/components/settings/panels/pluginMarket/modelInstallation";
import http from "@/lib/http";
import { currentUser } from "@/stores/multiTenant";

type UpdateState = {
  version: string;
  latestVersion?: string;
  hash?: string;
  latestHash?: string;
  downloadUrl?: string;
  requiresAuthorization?: boolean;
  phase: "idle" | "checking" | "available" | "current" | "downloading" | "restarting" | "installer" | "failed" | "unavailable";
  message?: string;
  received?: number;
  total?: number;
  usesSystemInstaller?: boolean;
};
type Action = "read" | "check" | "apply";
const url = "/api/multiTenant/host/update";
const admin = computed(() => currentUser.value?.role === "admin");
const controller = new AbortController();
const state = shallowRef<UpdateState>();
const failure = ref("");
const confirming = ref(false);
const action = ref<Action>();
const reconnecting = ref(false);
const loading = computed(() => action.value === "read");
const checking = computed(() => action.value === "check" || state.value?.phase === "checking");
const applying = computed(() => action.value === "apply" || state.value?.phase === "downloading" || state.value?.phase === "restarting");
const busy = computed(() => loading.value || checking.value || applying.value || reconnecting.value);
const percent = computed(() => state.value?.total ? Math.min(100, Math.floor((state.value.received ?? 0) * 100 / state.value.total)) : 0);
const statusText = computed(() => {
  if (reconnecting.value) return translate("正在重新连接站点并确认版本…");
  const value = state.value;
  if (!value || value.phase === "failed" || value.phase === "unavailable") return "";
  if (value.message) return value.message;
  switch (value.phase) {
    case "checking": return translate("正在检查更新…");
    case "current": return translate("已是最新版本");
    case "downloading": return translate("正在下载更新…");
    case "restarting": return value.requiresAuthorization ? translate("请在 Linux 主机上授权安装，完成后站点将重启。") : translate("正在重启站点，请稍候…");
    case "installer": return translate("请在主机上完成系统安装并重新启动应用，然后刷新状态。");
  }
});

let timer: number | undefined;
let deadline = 0;
let target: { version: string; hash?: string } | undefined;
function schedule(waitForRestart = false) {
  if (waitForRestart) {
    deadline ||= performance.now() + 180000;
    if (performance.now() >= deadline) {
      failure.value = translate("暂时无法确认更新结果，请稍后刷新状态。");
      return;
    }
  } else deadline = 0;
  timer = window.setTimeout(() => request("read"), 1500);
}

async function request(next: Action) {
  if (!admin.value || controller.signal.aborted || action.value) return;
  if (next === "apply") {
    if (state.value?.phase !== "available" || !state.value.latestVersion) return;
    confirming.value = false;
    target = { version: state.value.latestVersion, hash: state.value.latestHash };
  }
  window.clearTimeout(timer);
  if (failure.value) {
    deadline = 0;
    failure.value = "";
  }
  action.value = next;
  try {
    const signal = controller.signal;
    const result = await http<UpdateState>(next === "read"
      ? { method: "GET", url, signal, timeout: 10000 }
      : { method: "POST", url: url + "/" + next, data: next === "apply" ? target : {}, signal });
    if (signal.aborted || !admin.value) return;
    state.value = result;
    reconnecting.value = false;
    // 旧进程可能还在响应。只有重新读到目标版本才能确认更新完成。
    if (next === "read" && target && result.version === target.version && result.hash === target.hash && ["idle", "current", "available"].includes(result.phase)) {
      window.location.reload();
      return;
    }
    if (result.phase === "downloading" || result.phase === "restarting" || result.phase === "installer") {
      if (result.latestVersion) target ??= { version: result.latestVersion, hash: result.latestHash };
      if (result.phase !== "installer") schedule(result.phase === "restarting");
    } else if (target && result.phase === "idle") {
      reconnecting.value = true;
      schedule(true);
    } else {
      target = undefined;
      deadline = 0;
      if (result.phase === "checking") schedule();
    }
  } catch (cause) {
    if (controller.signal.aborted) return;
    const status = (cause as { status?: number })?.status;
    // 更新期间断开连接时只回查状态，不能因应答丢失而重复提交安装。
    if ((target || checking.value || reconnecting.value) && (!status || status >= 500)) {
      reconnecting.value = true;
      schedule(true);
    } else {
      target = undefined;
      failure.value = cause instanceof Error ? cause.message : translate("无法读取更新状态，请重试。");
    }
  } finally { action.value = undefined; }
}

onMounted(() => request("read"));
onBeforeUnmount(() => {
  controller.abort();
  window.clearTimeout(timer);
});
</script>
