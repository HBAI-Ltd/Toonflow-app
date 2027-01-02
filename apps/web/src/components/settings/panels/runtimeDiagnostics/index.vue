<template>
  <div class="runtimeDiagnostics">
    <header class="diagnosticsHeader">
      <div class="diagnosticsHeading">
        <h3>运行诊断</h3>
        <p>只读检查本地服务、代理、上游连通与模型目录，不会修改任何配置。</p>
      </div>
      <el-button :loading="loading" @click="load(true)">重新检测</el-button>
    </header>

    <el-alert v-if="errorMessage" type="warning" :closable="false" show-icon :title="errorMessage" />
    <div v-else-if="loading && !diagnostics" class="diagnosticsLoading">正在读取运行诊断…</div>
    <template v-else-if="diagnostics">
      <section class="diagnosticsSection">
        <h4>本地服务</h4>
        <dl class="diagnosticsList">
          <div><dt>状态</dt><dd>正常</dd></div>
          <div><dt>运行宿主</dt><dd>{{ hostKindLabels[diagnostics.local.hostKind] }}</dd></div>
          <div><dt>运行模式</dt><dd>{{ diagnostics.local.development ? "开发双进程" : "生产单端口" }}</dd></div>
          <div><dt>监听地址</dt><dd>{{ diagnostics.local.address || "—" }}:{{ diagnostics.local.port ?? "—" }}</dd></div>
          <div><dt>运行时长</dt><dd>{{ formatDuration(diagnostics.local.uptimeMs) }}</dd></div>
          <div><dt>页面产物</dt><dd>{{ diagnostics.local.webRootExists ? "存在" : "缺失（需先构建）" }}</dd></div>
          <div><dt>数据目录</dt><dd>{{ diagnostics.local.dataDirectoryLabel }}</dd></div>
        </dl>
      </section>

      <section class="diagnosticsSection">
        <h4>页面代理</h4>
        <dl class="diagnosticsList">
          <div><dt>代理目标</dt><dd>{{ proxyTargetLabel }}</dd></div>
          <div><dt>一致性</dt><dd>{{ proxyConclusion }}</dd></div>
        </dl>
      </section>

      <section class="diagnosticsSection">
        <h4>上游连通</h4>
        <dl class="diagnosticsList">
          <div><dt>状态</dt><dd>{{ upstreamStatusLabels[diagnostics.upstream.status] }}</dd></div>
          <div><dt>主机</dt><dd>{{ diagnostics.upstream.host }}</dd></div>
          <div><dt>最近检测</dt><dd>{{ formatTime(diagnostics.upstream.checkedAt) }}</dd></div>
          <div><dt>耗时</dt><dd>{{ diagnostics.upstream.latencyMs === undefined ? "—" : `${diagnostics.upstream.latencyMs} ms` }}</dd></div>
          <div><dt>HTTP 状态</dt><dd>{{ diagnostics.upstream.httpStatus ?? "—" }}</dd></div>
        </dl>
      </section>

      <section class="diagnosticsSection">
        <h4>模型目录</h4>
        <dl class="diagnosticsList">
          <div><dt>目录状态</dt><dd>{{ diagnostics.catalog.state === "ok" ? "正常" : "读取失败" }}</dd></div>
          <div><dt>本地供应商</dt><dd>{{ diagnostics.catalog.localProviderCount }} 个</dd></div>
          <div><dt>本地模型</dt><dd>{{ diagnostics.catalog.localModelCount }} 条</dd></div>
          <div><dt>官方供应商</dt><dd>{{ diagnostics.catalog.officialProviderInstalled ? "已安装" : "未安装" }}</dd></div>
          <div><dt>当前可见模型</dt><dd>{{ diagnostics.catalog.total }} 条（租户 {{ diagnostics.catalog.tenantModelCount }} 条）</dd></div>
          <div><dt>页面目录状态</dt><dd>{{ catalogStatusLabel }}<template v-if="catalogErrorId">（{{ catalogErrorId }}）</template></dd></div>
          <div v-if="diagnostics.catalog.errorId"><dt>失败标识</dt><dd>{{ diagnostics.catalog.errorId }}</dd></div>
        </dl>
      </section>

      <section class="diagnosticsSection">
        <h4>账号与最近失败</h4>
        <dl class="diagnosticsList">
          <div><dt>登录状态</dt><dd>{{ diagnostics.auth.loggedIn ? "已登录" : "未登录" }}</dd></div>
          <template v-if="diagnostics.recentFailure">
            <div><dt>最近失败</dt><dd>{{ diagnostics.recentFailure.errorId || "—" }}</dd></div>
            <div><dt>故障层</dt><dd>{{ runtimeErrorLayer(diagnostics.recentFailure.errorId) || "—" }}</dd></div>
            <div><dt>发生时间</dt><dd>{{ formatTime(diagnostics.recentFailure.at) }}</dd></div>
            <div><dt>目标</dt><dd>{{ failureTargetLabel }}</dd></div>
            <div><dt>说明</dt><dd>{{ runtimeErrorMessage(diagnostics.recentFailure.errorId) || "—" }}</dd></div>
          </template>
          <div v-else><dt>最近失败</dt><dd>无</dd></div>
        </dl>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import type { RuntimeDiagnostics, UpstreamProbeStatus } from "@toonflow/contracts";
import http from "@/lib/http";
import { catalogReasonToErrorId, runtimeErrorLayer, runtimeErrorMessage } from "@/lib/apiError";
import { textModelCatalog } from "@/stores/settings";

const diagnostics = ref<RuntimeDiagnostics>();
const loading = ref(false);
const errorMessage = ref("");

const hostKindLabels = { server: "独立服务", desktop: "桌面端", mobile: "移动端" } as const;
const upstreamStatusLabels: Record<UpstreamProbeStatus, string> = {
  unprobed: "尚未检测", reachable: "可达", unreachable: "不可达", timeout: "超时",
  tls: "证书或 TLS 异常", proxyAuth: "代理认证失败", httpError: "上游返回错误状态",
};

const proxyTarget = computed(() => {
  const raw = import.meta.env.toonflowProxyTarget;
  if (raw === undefined) return { kind: "unknown" as const };
  if (!raw) return { kind: "none" as const };
  try {
    const url = new URL(raw);
    return { kind: "target" as const, host: url.hostname, port: Number(url.port || 80) };
  } catch {
    return { kind: "unknown" as const };
  }
});
const proxyTargetLabel = computed(() => {
  const target = proxyTarget.value;
  if (target.kind === "none") return "生产单端口，无代理";
  if (target.kind === "unknown") return "未知代理目标";
  return `${target.host}:${target.port}`;
});
const proxyMismatch = computed(() => {
  const target = proxyTarget.value;
  const port = diagnostics.value?.local.port;
  return target.kind === "target" && port != null && target.port !== port;
});
const proxyConclusion = computed(() => proxyMismatch.value
  ? `代理目标与本地服务端口不一致（${proxyTargetLabel.value} ↔ ${diagnostics.value?.local.port}），请统一 TOONFLOW_SERVER_PORT 后重启两个进程`
  : proxyTarget.value.kind === "target" ? "一致" : "—");

const catalogErrorId = computed(() => {
  const catalog = textModelCatalog.value;
  return catalog.status === "empty" || catalog.status === "failed" || catalog.status === "timeout"
    ? catalogReasonToErrorId(catalog.reason) : "";
});
const catalogStatusLabel = computed(() => {
  const catalog = textModelCatalog.value;
  if (catalog.status === "ready") return "可用";
  if (catalog.status === "loading") return "读取中";
  if (catalog.status === "empty") return runtimeErrorMessage(catalogReasonToErrorId(catalog.reason));
  if (catalog.status === "failed" || catalog.status === "timeout") return runtimeErrorMessage("runtime.catalogFailed");
  return "尚未读取";
});

const failureTargetLabel = computed(() => {
  const failure = diagnostics.value?.recentFailure;
  if (!failure) return "—";
  if (!failure.host && failure.port === undefined) return "—";
  return `${failure.host ?? "—"}${failure.port === undefined ? "" : `:${failure.port}`}`;
});

function formatTime(value?: number) {
  if (!value) return "—";
  return new Date(value).toLocaleString();
}

function formatDuration(ms: number) {
  if (ms < 60000) return `${Math.max(1, Math.round(ms / 1000))} 秒`;
  const minutes = Math.floor(ms / 60000);
  if (minutes < 60) return `${minutes} 分钟`;
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`;
}

async function load(refresh = false) {
  loading.value = true;
  errorMessage.value = "";
  try {
    diagnostics.value = await http<RuntimeDiagnostics>({
      method: "GET",
      url: "/api/runtime/diagnostics",
      ...(refresh ? { params: { refresh: "1" } } : {}),
    });
  } catch (error) {
    errorMessage.value = error instanceof Error && error.message
      ? `${error.message}（诊断暂不可用，仅本机页面或管理员可查看）`
      : "诊断暂不可用，仅本机页面或管理员可查看。";
  } finally {
    loading.value = false;
  }
}

onMounted(() => { void load(); });
</script>

<style scoped lang="scss">
.runtimeDiagnostics {
  display: grid;
  gap: 16px;
  color: var(--el-text-color-regular);
  font-size: 13px;

  .diagnosticsHeader {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
  }

  .diagnosticsHeading {
    min-width: 0;

    h3 { margin: 0 0 4px; font-size: 16px; }
    p { margin: 0; color: var(--el-text-color-secondary); line-height: 1.6; }
  }

  .diagnosticsLoading { color: var(--el-text-color-secondary); }

  .diagnosticsSection {
    padding: 14px 16px;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: var(--ui-radius);
    background: var(--el-bg-color);

    h4 { margin: 0 0 10px; font-size: 13px; }
  }

  .diagnosticsList {
    display: grid;
    gap: 8px;
    margin: 0;

    div {
      display: grid;
      grid-template-columns: 120px minmax(0, 1fr);
      gap: 12px;
    }

    dt { color: var(--el-text-color-secondary); }
    dd { margin: 0; word-break: break-word; }
  }

  @media (max-width: 640px) {
    .diagnosticsHeader { flex-direction: column; }
    .diagnosticsList div { grid-template-columns: 96px minmax(0, 1fr); }
  }
}
</style>