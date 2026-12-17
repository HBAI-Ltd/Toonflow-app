export function starterFiles(name: string, kind: "full" | "admin" | "member" | "server"): Record<string, string> {
  const files: Record<string, string> = {};
  const full = kind === "full";
  const statusUrl = `/api/multiTenant/${name}/extensions/status`;

  if (full || kind === "server") {
    files["src/server/index.ts"] = `import { defineTenantServer } from "@toonflow/multi-tenant-scaffold/runtime";

export default defineTenantServer(host => {
  // 每个模块实例独立计数，卸载或重启后重新开始。
  let count = 0;
  return {
    handle(request) {
      if (request.method !== "GET" || request.path.toLowerCase() !== "${statusUrl.toLowerCase()}") return;
      const info = { slot: host.slot, version: host.version, role: request.role };
      return request.role === "admin" ? { ...info, count } : info;
    },
    onEvent(event) {
      if (event.name === "project.create" && event.phase === "committed") count++;
    },
  };
});
`;
  }

  if (full) {
    files["src/status.ts"] = `import { onBeforeUnmount, onMounted, ref } from "vue";
import { translate } from "@toonflow/i18n/vue";
import type { MemberContext } from "@toonflow/multi-tenant-scaffold/runtime";

type Status = { slot: string; version: string; role: "admin" | "user"; count?: number };

export function readStatus(request: MemberContext["request"], signal: AbortSignal) {
  return request<Status>({ method: "GET", url: "${statusUrl}", signal });
}

export function useStatus(request: MemberContext["request"], parent?: AbortSignal) {
  const lifetime = new AbortController();
  const signal = parent ? AbortSignal.any([parent, lifetime.signal]) : lifetime.signal;
  const status = ref<Status>();
  const loading = ref(false);
  const error = ref("");

  async function refresh() {
    if (loading.value || signal.aborted) return;
    loading.value = true;
    error.value = "";
    try {
      const result = await readStatus(request, signal);
      if (!signal.aborted) status.value = result;
    } catch (cause) {
      if (!signal.aborted) error.value = cause instanceof Error ? cause.message : translate("读取模块信息失败");
    } finally { if (!signal.aborted) loading.value = false; }
  }

  onMounted(refresh);
  onBeforeUnmount(() => lifetime.abort());
  return { status, loading, error, refresh };
}
`;
  }

  if (full || kind === "admin") {
    files["src/admin/index.ts"] = `import { IconPuzzle } from "@tabler/icons-vue";
import { t } from "@toonflow/i18n/vue";
import type { AdminModule } from "@toonflow/multi-tenant-scaffold/runtime";

const name = "${name}";
const route = "multiTenant${name[0]!.toUpperCase()}${name.slice(1)}Module";

export default {
  name,
  routes: [{ path: "tenantExt${name[0]!.toUpperCase()}${name.slice(1)}", name: route, component: () => import("./moduleInfo.vue") }],
  menu: [{ group: "operations", order: 50, name: route, label: () => t\`\${name} 模块\`, icon: IconPuzzle }],
} satisfies AdminModule;
`;
    files["src/admin/moduleInfo.vue"] = `<template>
  <article class="adminPage">
    <section class="settingSection">
      <header class="settingHeader">
        <h3>{{ translate("模块信息") }}</h3>${full ? `
        <el-button size="small" :loading="loading" @click="refresh">{{ translate("刷新") }}</el-button>` : ""}
      </header>${full ? `
      <p v-if="error" role="alert">{{ error }}</p>` : ""}
      <div${full ? ' v-if="status"' : ""} class="settingCard">
        <div class="settingRow">
          <span class="rowTitle">{{ translate("模块名称") }}</span>
          <strong>{{ status.slot }}</strong>
        </div>
        <div class="settingRow">
          <span class="rowTitle">{{ translate("版本") }}</span>
          <span>{{ status.version }}</span>
        </div>${full ? `
        <div v-if="status.count !== undefined" class="settingRow">
          <div class="settingInfo">
            <span class="rowTitle">{{ translate("已创建项目数") }}</span>
            <p class="description">{{ translate("仅统计当前实例启用后创建的项目，卸载或重启后归零。") }}</p>
          </div>
          <strong>{{ status.count }}</strong>
        </div>` : ""}
      </div>
    </section>
  </article>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
${full ? `import { ElButton } from "element-plus";
import type { AdminRequest } from "@toonflow/multi-tenant-scaffold/runtime";
import { useStatus } from "../status";
import "element-plus/es/components/button/style/css";

defineOptions({ inheritAttrs: false });
const props = defineProps<{ request: AdminRequest }>();
const { status, loading, error, refresh } = useStatus(props.request);` : `import { version } from "../../package.json";

defineOptions({ inheritAttrs: false });
const status = { slot: "${name}", version };`}
</script>
`;
  }

  if (full || kind === "member") {
    files["src/member/index.ts"] = `import { ElMessage } from "element-plus";
import { translate } from "@toonflow/i18n/vue";
import type { MemberContext, UserModule } from "@toonflow/multi-tenant-scaffold/runtime";
import moduleInfo from "./moduleInfo.vue";
${full ? 'import { readStatus } from "../status";' : 'import { version } from "../../package.json";'}
import "element-plus/es/components/message/style/css";

${full ? "async " : ""}function showInfo({ ${full ? "request, " : ""}signal }: MemberContext) {
${full ? "  const { slot, version } = await readStatus(request, signal);" : `  const slot = "${name}";`}
  if (signal.aborted) return;
  const close = () => message.close();
  const message = ElMessage.info({
    message: slot + " · " + version,
    onClose: () => signal.removeEventListener("abort", close),
  });
  signal.addEventListener("abort", close, { once: true });
}

export default {
  name: "${name}",
  mounts: [
    { point: "home.menu", id: "info", label: translate("模块信息"), run: showInfo },
    { point: "settings.panel", id: "info", label: translate("模块信息"), component: moduleInfo },
  ],
} satisfies UserModule;
`;
    files["src/member/moduleInfo.vue"] = `<template>
  <section class="moduleInfo">${full ? `
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="status">{{ status.slot }} · {{ translate("版本") }} {{ status.version }}</p>
    <el-button size="small" :loading="loading" @click="refresh">{{ translate("刷新") }}</el-button>` : `
    <p>${name} · {{ translate("版本") }} {{ version }}</p>`}
  </section>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
${full ? `import { ElButton } from "element-plus";
import type { MemberContext } from "@toonflow/multi-tenant-scaffold/runtime";
import { useStatus } from "../status";
import "element-plus/es/components/button/style/css";

defineOptions({ inheritAttrs: false });
const props = defineProps<{ request: MemberContext["request"]; signal: AbortSignal }>();
const { status, loading, error, refresh } = useStatus(props.request, props.signal);` : `import { version } from "../../package.json";

defineOptions({ inheritAttrs: false });`}
</script>
`;
  }

  return files;
}
