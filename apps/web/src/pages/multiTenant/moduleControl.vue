<template>
  <div v-if="admin" class="adminPage moduleControl">
    <div class="pageActions inlineActions">
      <el-button :icon="IconRefresh" :loading="loading" :disabled="busy" :aria-label="translate('刷新状态')" :title="translate('刷新状态')" @click="refresh()" />
      <el-button type="primary" :icon="IconUpload" :disabled="!editable" @click="openInstaller()">手动安装</el-button>
    </div>
    <el-alert v-if="failure" type="error" :title="failure" showIcon :closable="false">
      <el-button type="primary" link :loading="loading" :disabled="busy" @click="refresh()">{{ translate("刷新状态") }}</el-button>
    </el-alert>
    <el-alert v-if="cleanupWarning" type="warning" :title="cleanupWarning" showIcon @close="cleanupWarning = ''" />
    <el-skeleton v-if="loading && !state" :rows="6" animated />
    <template v-if="state">
      <el-alert v-if="state.pending" type="info" :title="state.reason || translate('配置已保存，等待当前实例加载。')"
        :description="translate('此页会自动刷新，请以当前运行状态为准。')" showIcon :closable="false" />
      <el-alert v-else-if="!state.writable || state.reason" :title="state.reason || translate('当前配置为只读，请联系部署人员。')" type="warning" showIcon :closable="false" />
      <section class="catalog">
        <div class="adminTabs" role="group" :aria-label="translate('模块分类')">
          <button v-for="tab in views" :key="tab.id" type="button" :aria-pressed="view === tab.id" @click="switchView(tab.id)">
            {{ translate(tab.label) }}
          </button>
        </div>
        <div class="filters">
          <div v-if="view !== 'events'" class="states" role="group" :aria-label="translate('按状态筛选')">
            <button v-for="filter in filters" v-show="filter.id !== 'missing' || filter.count || status === filter.id" :key="filter.id" type="button" :aria-pressed="status === filter.id" @click="status = filter.id">
              {{ translate(filter.label) }} <span>{{ filter.count }}</span>
            </button>
          </div>
          <div v-else class="states" role="group" :aria-label="translate('按事件状态筛选')">
            <button v-for="filter in eventFilters" :key="filter.id" type="button" :aria-pressed="eventStatus === filter.id" @click="eventStatus = filter.id">
              {{ filter.label }} <span>{{ filter.count }}</span>
            </button>
          </div>
          <el-input v-if="view !== 'events'" v-model="moduleQuery" :prefixIcon="IconSearch" clearable
            :placeholder="translate('搜索名称或包名')" :aria-label="translate('搜索名称或包名')" />
          <el-input v-else v-model="eventQuery" :prefixIcon="IconSearch" clearable
            :placeholder="translate('搜索事件或监听模块')" :aria-label="translate('搜索事件或监听模块')" />
        </div>
        <div v-if="view !== 'events'" class="settingCard">
          <div v-if="items.length" class="grid heading"><span>名称与功能</span><span>版本</span><span>状态</span><span>操作</span></div>
          <article v-for="item in items" :key="item.slot" class="grid moduleRow">
            <div class="identity">
              <div class="glyph"><component :is="icons.get(item.slot) || IconPackage" :size="19" aria-hidden="true" /></div>
              <div>
                <strong>{{ moduleName(item.slot) }}</strong>
                <p v-if="item.description">{{ translate(item.description) }}</p>
                <p v-else-if="item.packageId && item.kind === 'module'">{{ item.packageId }}</p>
              </div>
            </div>
            <span class="version">{{ versionLabel(item) }}</span>
            <span class="status" :class="itemStatus(item)">{{ statusLabel(item) }}</span>
            <div class="actions">
              <span v-if="item.required" class="locked">必需</span>
              <el-button v-else-if="!item.installed && !item.canRestore && hasPendingVersion(item)" type="primary" link :disabled="!editable" @click="openInstaller(item)">安装</el-button>
              <el-button v-else-if="canToggle(item)" link :type="item.active ? 'default' : 'primary'" :disabled="!editable" @click="toggle(item)">
                {{ item.active ? translate("停用") : translate("启用") }}
              </el-button>
              <span v-else-if="!item.canUninstall && !item.canRestore" class="locked">已锁定</span>
              <el-button v-if="item.canRestore" link type="primary" :disabled="!editable" @click="restore(item)">{{ translate("重新安装") }}</el-button>
              <el-button link type="primary" :disabled="busy" :aria-label="moduleName(item.slot) + ' · ' + translate('详情')" @click="detail = item">详情</el-button>
              <el-button v-if="item.canUninstall" class="removeLink" link :aria-label="moduleName(item.slot) + ' · ' + translate('卸载')" :disabled="!editable" @click="requestUninstall(item)">{{ translate("卸载") }}</el-button>
            </div>
          </article>
          <div v-if="!items.length" class="empty" role="status">
            {{ group.length ? translate("没有符合筛选条件的模块") : translate("此分类暂无模块") }}
            <el-button v-if="group.length" type="primary" link @click="resetFilters">{{ translate("清除筛选") }}</el-button>
          </div>
        </div>
        <template v-else>
          <div class="eventContext">
            <el-button v-if="eventSource" link type="primary" @click="returnToModule">{{ translate("返回模块详情") }}</el-button>
            <span>{{ translate("按执行顺序显示监听模块。次数从当前实例启动或切换配置时算起。") }}</span>
          </div>
          <div class="settingCard">
            <article v-for="event in events" :key="event.name" class="eventRow">
              <div class="eventHeading">
                <code>{{ event.name }}</code>
                <span>{{ t`调用 ${event.calls} 次` }}</span>
                <span :class="{ denied: event.denied > 0 }">{{ t`拒绝 ${event.denied} 次` }}</span>
                <span :class="{ denied: event.errors > 0 }">{{ t`观察或清理异常 ${event.errors ?? 0} 次` }}</span>
              </div>
              <ol v-if="event.listeners.length" class="chain">
                <li v-for="(slot, index) in event.listeners" :key="slot + index">
                  <span>{{ index + 1 }}</span>
                  <b :title="slot">{{ moduleName(slot) }}</b>
                  <code v-if="order(slot, event.name) !== undefined">({{ order(slot, event.name) }})</code>
                </li>
              </ol>
              <p v-else class="muted">暂无监听模块</p>
            </article>
            <div v-if="!events.length" class="empty" role="status">
              {{ translate("没有匹配的事件") }}
              <el-button v-if="eventStatus !== 'all' || eventQuery" type="primary" link @click="clearEvents">{{ translate("显示全部事件") }}</el-button>
            </div>
          </div>
        </template>
      </section>
    </template>
    <moduleInstaller v-if="installation" :items="installation.items" :target="installation.target" :saving="saving" :failure="installError"
      @reset="installError = ''" @close="closeInstaller" @install="install" />
    <el-dialog :modelValue="!!detail" :title="detail ? moduleName(detail.slot) : ''" width="min(510px, 94vw)"
      appendToBody alignCenter destroyOnClose @close="detail = undefined">
      <div v-if="detail" class="moduleInfo">
        <p v-if="detail.description">{{ translate(detail.description) }}</p>
        <div v-if="detailLinks.length" class="pageLinks">
          <routeLink v-for="link in detailLinks" :key="link.name" :to="{ name: link.name }" @click="detail = undefined">
            <component :is="link.icon" :size="16" aria-hidden="true" />{{ link.label() }}
          </routeLink>
        </div>
        <dl>
          <dt>运行状态</dt><dd>{{ statusLabel(detail) }} · {{ versionLabel(detail) }}</dd>
          <dt>目标配置</dt><dd>{{ detail.installed ? choiceLabel(detail, detail.choice) : translate("未安装") }}</dd>
          <template v-if="detail.mounts.length">
            <dt>事件监听</dt>
            <dd><el-button type="primary" link @click="showEvents(detail.slot)">{{ t`查看 ${detail.mounts.length} 个挂载点` }}</el-button></dd>
          </template>
        </dl>
        <p v-if="detail.required">该模块提供必需能力，只能切换兼容版本。</p>
        <p v-else-if="detail.canRestore">{{ translate("可直接重新安装预装版本，无需上传文件。") }}</p>
        <p v-else-if="!detail.options.length && !detail.canUninstall">该模块由部署方维护。</p>
        <div v-if="detail.releases.length" class="releases">
          <strong>模块版本</strong>
          <div v-for="version in detail.releases" :key="version.digest" class="release">
            <code>{{ version.packageId }} · {{ version.version }}</code>
            <span>{{ version.installed ? (version.bundled ? translate("预装") : translate("已安装")) : (version.bundled ? translate("预装 · 未安装") : translate("未安装")) }}</span>
          </div>
        </div>
        <details v-if="state">
          <summary>{{ translate("技术信息与实例诊断") }}</summary>
          <dl>
            <dt>模块标识</dt><dd><code>{{ detail.slot }}</code></dd>
            <dt v-if="detail.packageId">当前包名</dt><dd v-if="detail.packageId"><code>{{ detail.packageId }}</code></dd>
            <template v-if="detail.provides?.length"><dt>提供能力</dt><dd><code>{{ detail.provides.join(" · ") }}</code></dd></template>
            <template v-if="detail.schema">
              <dt>数据版本</dt><dd>写入 {{ detail.schema.writeVersion }} · 读取 {{ detail.schema.readRange }}</dd>
            </template>
            <template v-if="detail.memberUi?.points.length"><dt>成员端入口</dt><dd><code>{{ detail.memberUi.points.join(" · ") }}</code></dd></template>
            <template v-if="detail.memberUi?.actions.length"><dt>操作前检查</dt><dd><code>{{ detail.memberUi.actions.join(" · ") }}</code></dd></template>
          </dl>
          <p>运行版本 <code>{{ state.activeRevision }}</code></p>
          <p>配置版本 <code>{{ state.revision }}</code></p>
        </details>
      </div>
      <template v-if="detail" #footer>
        <div class="dialogActions">
          <el-button v-if="detail.canUninstall" class="uninstallButton" type="danger" plain :disabled="!editable" @click="requestUninstall(detail)">{{ translate("卸载") }}</el-button>
          <el-button @click="detail = undefined">关闭</el-button>
          <el-button v-if="detail.canRestore" type="primary" :disabled="!editable" @click="restore(detail)">{{ translate("重新安装") }}</el-button>
          <el-button v-else-if="hasPendingVersion(detail)" :disabled="!editable" @click="openInstaller(detail)">安装版本</el-button>
          <el-button v-if="detail.installed && canChange(detail)" type="primary" :disabled="!editable" @click="edit(detail)">
            {{ detail.active ? translate("调整配置") : translate("启用") }}
          </el-button>
        </div>
      </template>
    </el-dialog>
    <el-dialog :modelValue="!!removal" :title="translate('卸载模块')" width="min(460px, 94vw)"
      appendToBody alignCenter destroyOnClose :showClose="!saving" :closeOnClickModal="false" :closeOnPressEscape="!saving" @close="cancelUninstall">
      <div v-if="removal" class="change">
        <p><strong>{{ moduleName(removal.item.slot) }}</strong><template v-if="moduleName(removal.item.slot) !== removal.item.slot"> · <code>{{ removal.item.slot }}</code></template></p>
        <p v-if="removal.count > 1">{{ t`将卸载该模块在本站安装的全部 ${removal.count} 个版本。` }}</p>
        <p v-else>{{ t`确认从本站卸载此模块（${versionLabel(removal.item)}）吗？` }}</p>
        <p v-if="removal.item.active">{{ translate("正在运行的版本将停止，相关入口和事件监听将一并撤下。") }}</p>
        <p>{{ translate("本站将保留模块的业务数据和设置。") }}</p>
        <p v-if="removal.item.releases.some(version => version.bundled)">{{ translate("预装版本可从模块列表重新安装。") }}</p>
        <p v-if="removal.item.releases.some(version => version.installed && version.uploaded)">
          {{ translate("手动安装的版本需重新上传 .mt.js 文件才能重装。共享存储中的文件会保留。") }}
        </p>
        <p v-if="removal.item.disableNotice" class="warning">{{ translate(removal.item.disableNotice) }}</p>
      </div>
      <template #footer>
        <div class="dialogActions">
          <el-button :disabled="saving" @click="cancelUninstall">{{ translate("取消") }}</el-button>
          <el-button type="danger" :loading="saving" :disabled="!removal" @click="uninstall">{{ translate("确认卸载") }}</el-button>
        </div>
      </template>
    </el-dialog>
    <el-dialog :modelValue="!!draft" :title="changeTitle" width="min(460px, 94vw)"
      appendToBody alignCenter destroyOnClose :showClose="!saving" :closeOnClickModal="false" :closeOnPressEscape="!saving" @close="cancel">
      <div v-if="draft" class="change">
        <p v-if="draft.installed">{{ draft.item.active ? translate("新版本已安装。现在切换，还是继续使用当前版本？") : translate("安装完成。现在启用这个模块吗？") }}</p>
        <p v-else-if="!draft.direct">{{ t`当前配置为${choiceLabel(draft.item, draft.item.choice)}。请选择新的目标配置。` }}</p>
        <p v-if="draft.direct && draft.choice !== 'off'">{{ choiceLabel(draft.item, draft.choice) }}</p>
        <label v-for="option in draft.direct ? [] : draft.item.options" :key="option.value">
          <input v-model="draft.choice" type="radio" name="moduleChoice" :value="option.value" :disabled="saving" />
          <span>{{ translate(option.label) }}</span>
        </label>
        <template v-if="selectedScope">
          <p v-if="selectedScope.points.length">成员端入口 <code>{{ selectedScope.points.join(" · ") }}</code></p>
          <p v-if="selectedScope.actions.length">操作前检查 <code>{{ selectedScope.actions.join(" · ") }}</code></p>
        </template>
        <p v-if="draft.choice === 'off'" class="warning">
          {{ draft.item.disableNotice ? translate(draft.item.disableNotice) : translate("停用后，该模块的入口和事件监听将不再可用。") }}
          <template v-if="draft.item.memberUi?.actions.length">{{ translate("正在等待检查的操作需要重新发起。") }}</template>
        </p>
        <p v-else>此操作将对本站使用该模块的账号生效。</p>
      </div>
      <template #footer>
        <div class="dialogActions">
          <el-button :disabled="saving" @click="cancel">{{ draft?.installed ? translate("稍后再说") : translate("取消") }}</el-button>
          <el-button v-if="draft" :type="draft.choice === 'off' ? 'danger' : 'primary'" :loading="saving"
            :disabled="draft.choice === draft.item.choice" @click="save">
            {{ draft.choice === "off" ? translate("确认停用") : draft.item.choice === "off" ? translate("确认启用") : translate("确认切换") }}
          </el-button>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import { ElAlert, ElButton, ElDialog, ElInput, ElMessage, ElSkeleton } from "element-plus";
import { IconPackage, IconRefresh, IconSearch, IconUpload } from "@tabler/icons-vue";
import { t, translate } from "@toonflow/i18n/vue";
import { currentUser } from "@/stores/multiTenant";
import { useAdminSection } from "@toonflow/multi-tenant-scaffold/admin/routes";
import routeLink from "@toonflow/multi-tenant-scaffold/admin/routeLink";
import { installedAdminModules } from "./router";
import moduleInstaller from "./moduleInstaller.vue";
import type { PackageItem, Upload } from "./modulePackage";
import http from "@/lib/http";

type MemberScope = import("@toonflow/multi-tenant-scaffold/member/ui").MemberApproval;
type ModuleItem = PackageItem & {
  kind: "module" | "node" | "system";
  memberUi?: MemberScope;
  description: string;
  required?: boolean; provides?: string[]; schema?: { writeVersion: number; readRange: string };
  canUninstall: boolean; canRestore: boolean;
  installed: boolean; active: boolean; disableNotice?: string; packageId: string; version: string; choice: string;
  options: { value: string; label: string; memberUi?: MemberScope }[];
  mounts: { event: string; order: number }[];
};
type Control = {
  revision: string; activeRevision: string; writable: boolean; reason?: string; pending: boolean;
  items: ModuleItem[];
  cleanupWarning?: string;
  events: { name: string; calls: number; denied: number; errors: number; listeners: string[] }[];
};
const short = (value: string) => value.slice(0, 10) || "—";
const admin = computed(() => currentUser.value?.role === "admin");
const state = shallowRef<Control>();
// 停用的模块没有页面包。名称、功能和待选版本均以服务端当前目录为准。
const labels = computed(() => new Map(state.value?.items.map(item => [item.slot, item.displayName ? translate(item.displayName) : item.slot] as const)));
const moduleName = (slot: string) => labels.value.get(slot) || slot;
const draft = ref<{ revision: string; item: ModuleItem; choice: string; installed?: boolean; direct?: boolean }>();
const changeTitle = computed(() => {
  if (!draft.value) return "";
  const { item, installed, direct, choice } = draft.value;
  const action = installed ? translate("安装成功") : !direct ? translate("调整配置") : choice === "off" ? translate("停用") : translate("启用");
  return action + " · " + moduleName(item.slot);
});
const views = [
  { id: "module", label: "功能模块" }, { id: "node", label: "画布节点" },
  { id: "system", label: "基础服务" }, { id: "events", label: "事件链" },
] as const;
type View = typeof views[number]["id"];
const { section: view, selectSection } = useAdminSection(["module", "node", "system", "events"]);
const eventSource = ref<string>();
const eventStatus = ref<"all" | "linked" | "errors">("all");
const status = ref<"all" | "enabled" | "disabled" | "missing">("all");
const moduleQuery = ref("");
const eventQuery = ref("");
const failure = ref("");
const cleanupWarning = ref("");
const loading = ref(false);
const saving = ref(false);
const detail = shallowRef<ModuleItem>();
const installation = shallowRef<{ items: ModuleItem[]; revision: string; target?: string }>();
const installError = ref("");
const removal = shallowRef<{ revision: string; item: ModuleItem; count: number }>();
const busy = computed(() => saving.value || !!draft.value || !!installation.value || !!removal.value);
const editable = computed(() => state.value?.writable && !loading.value && !busy.value);
const detailLinks = computed(() => {
  const item = detail.value;
  if (!item?.active) return [];
  const module = installedAdminModules.value.find(entry => entry.name === item.slot);
  return module?.menu.filter(link => !link.visible || link.visible()).sort((a, b) => a.order - b.order) ?? [];
});
const icons = computed(() => new Map(installedAdminModules.value.map(module => [module.name, module.menu[0]?.icon])));
const group = computed(() => (state.value?.items ?? []).filter(item => item.kind === view.value));
function itemStatus(item: ModuleItem) {
  return item.active ? "enabled" : item.installed ? "disabled" : "missing";
}
const filters = computed(() => [
  { id: "all", label: "全部", count: group.value.length },
  { id: "enabled", label: "已启用", count: group.value.filter(item => item.active).length },
  { id: "disabled", label: "已停用", count: group.value.filter(item => itemStatus(item) === "disabled").length },
  { id: "missing", label: "未安装", count: group.value.filter(item => !item.installed).length },
] as const);
function statusLabel(item: ModuleItem) {
  return translate(filters.value.find(filter => filter.id === itemStatus(item))!.label);
}
function versionLabel(item: ModuleItem) {
  const releases = item.releases.filter(version => version.installed);
  if (item.version) return item.version;
  if (releases.length > 1) return t`${releases.length} 个版本`;
  return releases[0]?.version ?? (item.installed ? translate("内置") : item.releases[0]?.version) ?? "—";
}
const hasPendingVersion = (item: ModuleItem) => item.releases.some(version => !version.installed);
const canToggle = (item: ModuleItem) => item.installed && item.options.some(option => item.active ? option.value === "off" : option.value !== "off");
function switchView(next: View) {
  if (view.value === next) return;
  eventSource.value = undefined;
  resetFilters();
  void selectSection(next);
}
function resetFilters() {
  status.value = "all";
  moduleQuery.value = "";
  clearEvents();
}
function clearEvents() {
  eventStatus.value = "all";
  eventQuery.value = "";
}
const items = computed(() => group.value.filter(item =>
  (status.value === "all" || itemStatus(item) === status.value) &&
  [item.slot, moduleName(item.slot), translate(item.description || ""), item.packageId, item.version, ...item.options.map(option => translate(option.label)),
    ...item.releases.map(version => version.packageId + " " + version.version)].join(" ").toLowerCase().includes(moduleQuery.value.trim().toLowerCase())));
const matchingEvents = computed(() => {
  const query = eventQuery.value.trim().toLowerCase();
  const source = eventSource.value;
  const entries = state.value?.events ?? [];
  if (!query) return entries;
  if (source && query === source.toLowerCase()) return entries.filter(event => event.listeners.includes(source));
  return entries.filter(event => [event.name, ...event.listeners, ...event.listeners.map(moduleName)].join(" ").toLowerCase().includes(query));
});
const eventFilters = computed(() => {
  const entries = matchingEvents.value;
  return [
    { id: "all", label: translate("全部"), count: entries.length },
    { id: "linked", label: translate("有监听"), count: entries.filter(item => item.listeners.length).length },
    { id: "errors", label: translate("有异常"), count: entries.filter(item => item.errors > 0).length },
  ] as const;
});
const events = computed(() => matchingEvents.value.filter(event =>
  eventStatus.value === "all" || (eventStatus.value === "linked" ? event.listeners.length > 0 : event.errors > 0)));
function order(slot: string, event: string) {
  return state.value?.items.find(item => item.slot === slot)?.mounts.find(mount => mount.event === event)?.order;
}
function showEvents(slot: string) {
  detail.value = undefined;
  eventSource.value = slot;
  eventQuery.value = slot;
  eventStatus.value = "all";
  void selectSection("events");
}
async function returnToModule() {
  const item = state.value?.items.find(entry => entry.slot === eventSource.value);
  if (!item) return switchView("module");
  if (await selectSection(item.kind)) return;
  eventSource.value = undefined;
  detail.value = item;
}
function canChange(item: ModuleItem) {
  return item.options.some(option => option.value !== item.choice);
}
function choiceLabel(item: ModuleItem, value: string) {
  const option = item.options.find(option => option.value === value);
  if (option) return translate(option.label);
  if (value === "off") return translate("已停用");
  return item.options.length ? short(value) : translate("部署方指定");
}

const selectedScope = computed(() => draft.value?.item.options.find(option => option.value === draft.value?.choice)?.memberUi);
const url = "/api/multiTenant/modules/control";
const controller = new AbortController();
let timer: number | undefined;
function schedule() {
  window.clearTimeout(timer);
  if (state.value?.pending && !controller.signal.aborted && !busy.value && admin.value) {
    timer = window.setTimeout(() => refresh(true), 3000);
  }
}
function apply(result: Control) {
  if (controller.signal.aborted || !admin.value) return;
  const previous = state.value;
  state.value = result;
  if (result.cleanupWarning) cleanupWarning.value = result.cleanupWarning;
  if (detail.value) detail.value = result.items.find(item => item.slot === detail.value?.slot);
  if (previous && previous.activeRevision !== result.activeRevision) {
    window.dispatchEvent(new Event("toonflow:refresh-tenant-modules"));
  }
}
function message(cause: unknown) {
  return cause instanceof Error ? cause.message : translate("操作失败，请刷新重试");
}
async function refresh(background = false) {
  if (!admin.value || loading.value || busy.value || controller.signal.aborted) return;
  loading.value = true;
  if (!background) failure.value = "";
  try {
    apply(await http<Control>({ method: "GET", url, signal: controller.signal, timeout: 10000 }));
  } catch (cause) {
    if (!controller.signal.aborted) failure.value = message(cause);
  } finally {
    loading.value = false;
    schedule();
  }
}
function openInstaller(item?: ModuleItem) {
  if (!admin.value || !state.value || !editable.value) return;
  detail.value = undefined;
  installError.value = "";
  installation.value = { items: state.value.items, revision: state.value.revision, target: item?.slot };
}
function closeInstaller() {
  if (saving.value) return;
  installation.value = undefined;
  schedule();
}
function requestUninstall(item: ModuleItem) {
  if (!admin.value || !state.value || !editable.value || !item.canUninstall) return;
  window.clearTimeout(timer);
  detail.value = undefined;
  removal.value = { revision: state.value.revision, item, count: item.releases.filter(version => version.installed).length };
}
function cancelUninstall() {
  if (saving.value) return;
  removal.value = undefined;
  schedule();
}
function uninstall() {
  if (!removal.value?.item.canUninstall) return;
  const { revision, item } = removal.value;
  return changePackage({ revision, slot: item.slot, action: "uninstall" });
}
function restore(item: ModuleItem) {
  if (!admin.value || !state.value || !editable.value || !item.canRestore) return;
  detail.value = undefined;
  return changePackage({ revision: state.value.revision, slot: item.slot, action: "restore" });
}
function install(upload: Upload) {
  if (!installation.value) return;
  const { revision } = installation.value;
  const { item: { slot }, release: { digest: choice }, bundle } = upload;
  return changePackage({ revision, slot, choice, bundle });
}

// 预装版本在选项中使用 standard。上传后只提示启用摘要匹配的版本。
function offerActivation(result: Control, slot: string, digest?: string) {
  const item = result.items.find(entry => entry.slot === slot);
  if (item) {
    switchView(item.kind);
    status.value = "all";
    moduleQuery.value = "";
    const bundled = item.releases.some(version => version.bundled && version.installed && version.digest === digest);
    const preferred = !digest || bundled ? "standard" : digest;
    const option = item.options.find(option => option.value === preferred)
      ?? item.options.find(option => digest ? option.value === digest : option.value !== "off");
    if (result.writable && option && option.value !== item.choice) {
      draft.value = { revision: result.revision, item, choice: option.value, direct: true, installed: true };
      return;
    }
  }
  ElMessage.success(translate("安装成功"));
}

type PackageChange = { revision: string; slot: string } & ({ action: "uninstall" | "restore" } | { choice: string; bundle: string });
async function changePackage(data: PackageChange) {
  if (!admin.value || !state.value?.writable || saving.value || loading.value || controller.signal.aborted) return;
  window.clearTimeout(timer);
  saving.value = true;
  installError.value = "";
  failure.value = "";
  try {
    const result = await http<Control>({ method: "POST", url, data, signal: controller.signal, timeout: 60000 });
    if (controller.signal.aborted || !admin.value) return;
    apply(result);
    installation.value = undefined;
    if ("action" in data && data.action === "uninstall") {
      ElMessage.success(result.pending ? translate("卸载请求已保存，等待生效") : translate("已卸载模块"));
    } else {
      offerActivation(result, data.slot, "choice" in data ? data.choice : undefined);
    }
  } catch (cause) {
    if (controller.signal.aborted || !admin.value) return;
    const conflict = (cause as { status?: number })?.status === 409;
    if (conflict || "action" in data) {
      installation.value = undefined;
      failure.value = conflict ? message(cause) + " " + translate("请核对最新状态后再操作。") : message(cause);
    } else installError.value = message(cause);
  } finally {
    saving.value = false;
    removal.value = undefined;
    if (failure.value) void refresh(true);
    else schedule();
  }
}
function toggle(item: ModuleItem) {
  edit(item, item.active ? "off" : item.options.find(option => option.value !== "off")?.value);
}
function edit(item: ModuleItem, choice = item.choice) {
  if (!admin.value || !state.value || !editable.value || !item.installed || !canChange(item)) return;
  window.clearTimeout(timer);
  detail.value = undefined;
  const direct = choice !== item.choice && (choice === "off" || item.options.filter(option => option.value !== "off").length === 1);
  draft.value = { revision: state.value.revision, item, choice, direct };
}
function cancel() {
  if (saving.value) return;
  draft.value = undefined;
  schedule();
}
async function save() {
  if (!admin.value || !state.value?.writable || !draft.value || saving.value) return;
  // 使用打开确认框时的修订号。冲突后只拉取最新状态，不能自动重放刚才的修改。
  const { item, revision, choice } = draft.value;
  if (choice === item.choice || !item.options.some(option => option.value === choice)) return;
  saving.value = true;
  failure.value = "";
  try {
    const result = await http<Control>({ method: "POST", url, data: { revision, slot: item.slot, choice }, signal: controller.signal, timeout: 15000 });
    if (controller.signal.aborted || !admin.value) return;
    apply(result);
    ElMessage.success(result.pending ? translate("配置已保存，等待生效") : translate("配置已生效"));
  } catch (cause) {
    if (controller.signal.aborted) return;
    failure.value = message(cause);
  } finally {
    saving.value = false;
    draft.value = undefined;
    if (failure.value) void refresh(true);
    else schedule();
  }
}
const changed = () => { void refresh(true); };
onMounted(() => {
  window.addEventListener("toonflow:tenant-modules-changed", changed);
  void refresh();
});
onBeforeUnmount(() => {
  window.removeEventListener("toonflow:tenant-modules-changed", changed);
  window.clearTimeout(timer);
  controller.abort();
});
</script>

<style scoped lang="scss">
.moduleControl {
  :deep(.el-alert__title) { overflow-wrap: anywhere; }
  .catalog { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; container-type: inline-size; }
  .states {
    display: flex;
    align-items: center;
    gap: 24px;
    button {
      background: transparent;
      border: 0;
      font: inherit;
      color: var(--el-text-color-regular);
      white-space: nowrap;
      cursor: pointer;
      &:hover { color: var(--el-color-primary); }
    }
  }
  .states {
    font-size: 13px;
    gap: 3px;
    button {
      border-radius: 6px;
      padding: 6px 10px;
      span { margin-inline-start: 3px; font-size: 12px; font-variant-numeric: tabular-nums; }
      &[aria-pressed="true"] { background: var(--el-color-primary-light-9); color: var(--el-color-primary); font-weight: 500; }
    }
  }
  .filters {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 12px;
    justify-content: space-between;
    .el-input { inline-size: 235px; max-inline-size: 100%; }
  }
  .grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(80px, 14%) minmax(78px, 13%) 152px;
    gap: 16px;
    align-items: center;
    padding: 13px 18px;
    font-size: 13px;
    color: var(--el-text-color-regular);
    > :last-child { text-align: end; }
  }
  .heading { padding-block: 10px; background: var(--el-fill-color-light); font-size: 12px; }
  .moduleRow {
    border-block-start: 1px solid var(--el-border-color-lighter);
    overflow-wrap: anywhere;
    &:hover { background: var(--el-fill-color-lighter); }
    .identity { display: flex; gap: 12px; align-items: center; }
    .glyph {
      display: grid;
      place-items: center;
      flex: 0 0 36px;
      block-size: 36px;
      border-radius: 9px;
      background: var(--el-fill-color-light);
      color: var(--el-text-color-regular);
    }
    strong { color: var(--el-text-color-primary); font-weight: 550; font-size: 14px; }
    p { margin: 4px 0 0; font-size: 12px; line-height: 1.5; color: var(--el-text-color-regular); }
    .version { font-variant-numeric: tabular-nums; }
    .status {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      &::before { content: ""; flex: 0 0 7px; block-size: 7px; border-radius: 50%; background: var(--el-text-color-placeholder); }
      &.enabled::before { background: var(--el-color-success); }
      &.missing::before { background: var(--el-color-warning); }
    }
    .actions {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      flex-wrap: wrap;
      gap: 6px 12px;
      min-inline-size: 0;
      .el-button { margin: 0; padding-block: 6px; font-size: 13px; max-inline-size: 100%; white-space: normal; }
      .locked { font-size: 12px; color: var(--el-text-color-secondary); }
    }
  }
  .removeLink:not(.is-disabled) {
    color: var(--el-text-color-secondary);
    &:hover, &:focus-visible { color: var(--el-color-danger); }
  }
  .eventContext { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; color: var(--el-text-color-secondary); font-size: 12px; }
  .eventHeading, .chain {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px 18px;
    font-size: 13px;
    color: var(--el-text-color-regular);
  }
  .description { margin: 0; line-height: 1.6; }
  code { direction: ltr; unicode-bidi: isolate; overflow-wrap: anywhere; font-size: 12px; }
  .eventRow {
    padding: 16px;
    & + .eventRow { border-top: 1px solid var(--el-border-color-lighter); }
    .eventHeading > code { margin-inline-end: auto; color: var(--el-text-color-primary); font-size: 14px; }
    .denied { color: var(--el-color-danger); }
    .chain {
      list-style: none;
      margin: 12px 0 0;
      padding: 0;
      gap: 10px;
      li {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        overflow-wrap: anywhere;
        span { border-radius: 50%; color: var(--el-color-primary); background: var(--el-color-primary-light-9); min-width: 22px; line-height: 22px; text-align: center; }
        b { font-weight: 500; }
      }
    }
  }
  .empty, .muted { color: var(--el-text-color-secondary); font-size: 12px; }
  .empty { text-align: center; padding-block: 36px; }

  @container (max-width: 635px) {
    .states {
      inline-size: 100%;
      justify-content: space-between;
      flex-wrap: wrap;
      button { padding: 6px 4px; font-size: 12px; span { margin: 0; font-size: 11px; } }
    }
    .filters .el-input { inline-size: 100%; }
    .heading { display: none; }
    .moduleRow {
      padding: 14px;
      grid-template-columns: minmax(0, 1fr) auto auto;
      gap: 10px 14px;
      .identity { grid-column: 1 / -1; }
      .status, .version { font-size: 12px; }
      .actions { gap: 6px 10px; }
    }
    .moduleRow:first-of-type { border-block-start: none; }
  }

  @container (max-width: 420px) {
    .moduleRow {
      padding: 12px;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 8px 12px;

      .actions { grid-column: 1 / -1; gap: 6px 14px; }
      .identity { gap: 10px; > :last-child { min-inline-size: 0; } }
    }
  }
}
.dialogActions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;

  .el-button {
    max-inline-size: 100%;
    height: auto;
    min-height: 32px;
    margin: 0;
    padding-inline: 12px;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .uninstallButton { margin-inline-end: auto; }
}
.moduleInfo {
  display: grid;
  gap: 16px;
  font-size: 13px;
  line-height: 1.65;
  overflow-wrap: anywhere;
  p, dd { margin: 0; }
  dl { display: grid; grid-template-columns: fit-content(38%) minmax(0, 1fr); gap: 8px 12px; margin: 0; }
  dt { color: var(--el-text-color-regular); }
  code { font-size: 12px; }
  summary { cursor: pointer; }
  details dl { margin-block: 10px; }
  .pageLinks {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    a {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 6px 10px;
      color: var(--el-color-primary);
      background: var(--el-color-primary-light-9);
      text-decoration: none;
      border-radius: 6px;
      &:hover, &:focus-visible { text-decoration: underline; }
    }
  }
  .releases { display: grid; gap: 6px; }
  .release { display: flex; flex-wrap: wrap; gap: 4px 10px; justify-content: space-between; span { flex-shrink: 0; } }
}
.change {
  display: grid;
  gap: 12px;
  overflow-wrap: anywhere;
  label { display: flex; gap: 10px; align-items: center; cursor: pointer; padding: 12px; border: 1px solid var(--el-border-color); border-radius: 8px; }
  label:has(input:checked) { color: var(--el-color-primary); border-color: var(--el-color-primary); }
  input { accent-color: var(--el-color-primary); }
  p { margin: 0; font-size: 13px; line-height: 1.6; }
  .warning { color: var(--el-color-danger); }
}
</style>
