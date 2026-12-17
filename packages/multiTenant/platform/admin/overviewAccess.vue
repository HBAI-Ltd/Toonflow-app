<template>
  <section class="settingSection overviewAccess" aria-labelledby="overviewAccessTitle">
    <div class="settingHeader">
      <div class="settingInfo">
        <h3 id="overviewAccessTitle">{{ translate("创作入口") }}</h3>
        <p class="description">{{ translate("成员可在浏览器中打开地址登录，局域网地址仅限同一网络访问。") }}</p>
      </div>
      <routeLink v-if="!addresses" class="moreLink" :to="{ name: 'multiTenantRunMode' }">{{ translate("运行模式") }}<icon-chevron-right :size="14" aria-hidden="true" /></routeLink>
    </div>
    <ul class="settingCard accessList">
      <li v-for="address in accessAddresses" :key="address" class="settingRow">
        <div class="addressInfo">
          <span class="description">{{ addressHint(address) }}</span>
          <code class="addressText" dir="ltr">{{ address }}</code>
        </div>
        <el-button size="small" :icon="IconCopy" @click="copyUrl(address)">{{ translate("复制地址") }}</el-button>
      </li>
      <li v-if="port" class="settingRow">
        <span class="rowTitle">{{ translate("访问端口") }}</span>
        <code class="addressText">{{ port }}</code>
      </li>
    </ul>
  </section>
  <section v-if="adminUrl" class="settingSection overviewAccess" aria-labelledby="adminAccessTitle">
    <div class="settingHeader">
      <div class="settingInfo">
        <h3 id="adminAccessTitle">{{ translate("后台入口") }}</h3>
        <p class="description">{{ translate("仅供管理员使用，请勿分享给成员。") }}</p>
      </div>
    </div>
    <div class="settingCard accessList">
      <div class="settingRow">
        <code class="addressText" dir="ltr">{{ adminUrl }}</code>
        <el-button size="small" :icon="IconCopy" @click="copyUrl(adminUrl)">{{ translate("复制后台地址") }}</el-button>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { computed, inject, onBeforeUnmount, onMounted, ref } from "vue";
import { IconChevronRight, IconCopy } from "@tabler/icons-vue";
import { ElButton, ElMessage } from "element-plus";
import routeLink from "@toonflow/multi-tenant-scaffold/admin/routeLink";
import { adminShellKey } from "@toonflow/multi-tenant-scaffold/admin/types";
import type { AdminRequest } from "@toonflow/multi-tenant-scaffold/admin/types";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/message/style/css";

// 总览只显示可分享的创作入口，运行模式页另外显示后台入口。
const props = defineProps<{ request: AdminRequest; addresses?: string[]; adminPath?: string; port?: string }>();
const emit = defineEmits<{ sessionExpired: [] }>();
const creationUrl = inject(adminShellKey)?.creationUrl ?? "";
const adminUrl = computed(() => props.adminPath && creationUrl ? creationUrl + props.adminPath : "");
// 主机在局域网里的地址排在前面，当前浏览器用的地址放最后（它可能是只有本机能用的 localhost）。
const hostAddresses = ref<string[]>([]);
const localAddresses = computed(() => props.addresses ?? hostAddresses.value);
const accessAddresses = computed(() => [...new Set([...localAddresses.value, creationUrl].filter(Boolean))]);
function addressHint(address: string) {
  try {
    const { hostname } = new URL(address);
    if (hostname === "localhost" || hostname === "[::1]" || hostname.startsWith("127.")) return translate("仅本机可用");
  } catch { return translate("当前地址"); }
  return localAddresses.value.includes(address) ? translate("局域网") : translate("当前地址");
}
const controller = new AbortController();

async function copyUrl(address: string) {
  try {
    await navigator.clipboard.writeText(address);
    ElMessage.success(translate("已复制"));
  } catch { ElMessage.error(translate("复制失败，请手动选择并复制")); }
}

onMounted(async () => {
  if (props.addresses) return;
  try { hostAddresses.value = (await props.request<{ addresses: string[] }>({ method: "GET", url: "/api/multiTenant/host/get", signal: controller.signal })).addresses; }
  catch (cause) {
    // 读不到主机地址时只显示当前浏览器用的地址。
    if (!controller.signal.aborted && (cause as { status?: number } | null)?.status === 401) emit("sessionExpired");
  }
});
onBeforeUnmount(() => controller.abort());
</script>

<style lang="scss" scoped>
.overviewAccess {
  .moreLink {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    gap: 2px;
    color: var(--el-color-primary);
    font-size: 12px;
    text-decoration: none;

    &:hover { text-decoration: underline; text-underline-offset: 4px; }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
    &:dir(rtl) svg { transform: scaleX(-1); }
  }
  .accessList {
    margin: 0;
    padding: 0;
    list-style: none;

    .addressInfo { display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: baseline; min-width: 0; .description { margin: 0; } }
    .addressText { min-width: 0; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 13px; overflow-wrap: anywhere; user-select: all; }
    .el-button { flex-shrink: 0; margin: 0; }
  }
}
</style>
