<template>
  <div ref="adminWeb" class="adminWeb" :class="{ authenticated: authenticated && !welcomeStep, sidebarCollapsed: compact, narrow, drawerOpen }">
    <main v-if="loading || !authenticated" class="authMain">
      <div v-if="loading" class="loginPanel" aria-busy="true">
        <el-skeleton :rows="4" animated />
      </div>
      <section v-else class="loginPanel" aria-labelledby="adminLoginTitle">
        <div class="brand">
          <img class="brandLogo" :class="{ customLogo }" :src="logoUrl" :alt="brandName" />
          <span class="brandName">{{ brandName }}</span>
        </div>
        <h1 id="adminLoginTitle">{{ translate("超管后台") }}</h1>
        <p class="description">{{ translate("登录超级管理员账号，管理多租户服务。") }}</p>
        <el-form class="loginForm" labelPosition="top" :hideRequiredAsterisk="true" :disabled="loggingIn" @submit.prevent="login">
          <el-form-item :label="translate('超级管理员账号')" for="adminLoginUserName" :error="userNameError" required>
            <el-input id="adminLoginUserName" ref="userNameInput" v-model="userName" autocomplete="username" :maxlength="64" />
          </el-form-item>
          <el-form-item :label="translate('超级管理员密码')" for="adminLoginPassword" :error="passwordError" required>
            <el-input id="adminLoginPassword" ref="passwordInput" v-model="password" type="password" showPassword autocomplete="current-password" :minlength="8" :maxlength="128" />
          </el-form-item>
          <captchaField ref="captchaInput" action="login" @input="requestError = ''" />
          <el-alert v-if="requestError" class="formError" :title="requestError" type="error" :closable="false" showIcon />
          <el-button class="loginButton" type="primary" nativeType="submit" :loading="loggingIn" :disabled="loggingIn || !captchaInput?.ready">{{ translate("登录") }}</el-button>
        </el-form>
      </section>
    </main>
    <component :is="setupLayout" v-else-if="welcomeStep" guided
      :aria-label="translate('开通引导')" :aria-busy="setupSaving || setupStatus?.busy">
      <template #configuration>
        <div :key="activeFlow?.group || welcomeStep.id" class="pageContent guideContent">
          <div class="contentInner">
            <setupFlow v-if="activeFlow" :flow="activeFlow" :pageProps="pageProps"
              :saving="setupSaving" :error="setupError || requestError" @finish="advanceSetup('flow')">
              <template v-if="activeFlow.items.length === setupQueue.length" #support><slot name="setupSupport" /></template>
            </setupFlow>
            <template v-else>
              <header class="guideHeading">
                <div v-if="setupGuides.size > 1" class="guideProgress">
                  {{ t`开通引导 · 第 ${stepNumber} 步，共 ${setupGuides.size} 步` }}
                </div>
                <h1 id="welcomeTitle" ref="guideTitle" tabindex="-1" aria-live="polite">{{ welcomeStep.title }}</h1>
                <p>{{ welcomeStep.description }}</p>
              </header>
              <div :inert="setupSaving">
                <component :is="welcomeStep.component" ref="setupPage" v-bind="pageProps" :setupStep="welcomeStep.key" />
              </div>
              <div v-if="!setupQueue[1]" class="guideSupport"><slot name="setupSupport" /></div>
            </template>
          </div>
        </div>
      </template>
      <template #footer>
        <div v-if="!activeFlow" class="guideFooter">
          <p v-if="setupError || requestError" class="guideError" role="alert">{{ setupError || requestError }}</p>
          <p v-else-if="setupStatus?.message" role="status">{{ setupStatus.message }}</p>
          <nav :aria-label="translate('开通引导')">
            <el-button v-if="setupQueue[1]" text :title="translate('跳过所有剩余步骤，后续登录不再提示')" :disabled="setupLocked" @click="advanceSetup('end')">{{ translate("结束引导") }}</el-button>
            <el-button class="skipStep" :title="translate('本步不再提示，可稍后在后台设置')" :disabled="setupLocked" @click="advanceSetup('skip')">{{ translate("先跳过") }}</el-button>
            <el-button type="primary" :disabled="!canContinue" :loading="setupSaving" @click="advanceSetup('next')">
              {{ setupQueue[1] ? t`下一步 · ${setupQueue[1].title}` : translate("完成引导") }}
            </el-button>
          </nav>
        </div>
      </template>
    </component>
    <template v-else>
      <div v-if="drawerOpen" class="sidebarBackdrop" aria-hidden="true" @click="closeDrawer" />
      <aside id="adminSidebar" class="sidebar" :aria-label="translate('超管后台')" @keydown.esc="escapeSidebar">
        <div class="sidebarHeader">
          <div class="sidebarBrand">
            <img class="sidebarLogo" :class="{ customLogo }" :src="logoUrl" :alt="brandName" />
            <span class="brandName" :title="brandName">{{ brandName }}</span>
          </div>
          <button ref="sidebarToggle" class="sidebarToggle" type="button" :aria-label="toggleLabel" :title="toggleLabel" :aria-expanded="!compact" aria-controls="adminSidebar" @click="toggleSidebar">
            <icon-layout-sidebar-left-expand v-if="compact" :size="18" aria-hidden="true" />
            <icon-layout-sidebar-left-collapse v-else :size="18" aria-hidden="true" />
          </button>
        </div>
        <nav class="sidebarNav" :aria-label="translate('后台导航')">
          <button v-if="compact" type="button" class="sidebarItem searchTrigger" :aria-label="translate('搜索后台功能')" @click="focusSearch">
            <icon-search :size="18" aria-hidden="true" />{{ translate("搜索") }}
          </button>
          <el-input v-else ref="searchInput" v-model="query" class="menuSearch" :prefixIcon="IconSearch" clearable
            :placeholder="translate('搜索后台功能')" :aria-label="translate('搜索后台功能')" @keydown.enter="openFirst" @keydown.down.prevent="focusFirst" />
          <routeLink v-if="!term" class="sidebarItem overviewLink" :to="{ name: 'multiTenantOverview' }" @click="closeDrawer">
            <icon-layout-dashboard :size="18" aria-hidden="true" />
            <span>{{ translate("总览") }}</span>
          </routeLink>
          <div ref="groupList" class="groupList">
            <template v-if="term">
              <routeLink v-for="result in results" :key="result.key" class="sidebarItem searchResult" ariaCurrentValue="false"
                :to="{ name: result.name, query: result.query }" @click="chooseResult">
                <component :is="result.icon" :size="17" aria-hidden="true" />
                <span>{{ result.label }}<small>{{ result.path }}</small></span>
              </routeLink>
              <p v-if="!results.length" class="emptySearch" role="status">{{ translate("没有匹配的功能，请换个关键词") }}</p>
            </template>
            <template v-else>
              <div v-for="(group, index) in menu" :key="group.group" class="menuGroup">
                <routeLink v-if="group.items.length === 1" class="sidebarItem category"
                  :to="{ name: group.items[0]!.name }" :aria-label="group.title === group.items[0]!.label ? group.title : group.title + ' · ' + group.items[0]!.label"
                  :title="group.title + ' · ' + group.items[0]!.label" @click="closeDrawer">
                  <component :is="group.icon" :size="18" aria-hidden="true" />
                  <span>{{ compact ? group.shortTitle : group.title }}</span>
                  <small v-if="!compact && group.title !== group.items[0]!.label">{{ group.items[0]!.label }}</small>
                </routeLink>
                <template v-else>
                  <button type="button" class="sidebarItem category" :class="{ current: currentGroup?.group === group.group }"
                    :aria-label="group.title" :title="compact ? group.title : undefined"
                    :aria-expanded="!compact && expanded === group.group" :aria-controls="'adminMenuGroup' + index" @click="toggleGroup(group.group)">
                    <component :is="group.icon" :size="18" aria-hidden="true" />
                    <span>{{ compact ? group.shortTitle : group.title }}</span>
                    <icon-chevron-down v-if="!compact" class="chevron" :size="15" aria-hidden="true" />
                  </button>
                  <div v-show="!compact && expanded === group.group" :id="'adminMenuGroup' + index" class="groupItems">
                    <routeLink v-for="item in group.items" :key="item.name" class="sidebarItem" :to="{ name: item.name }" @click="closeDrawer">
                      {{ item.label }}
                    </routeLink>
                  </div>
                </template>
              </div>
            </template>
          </div>
        </nav>
        <slot name="sidebarSupport" :compact="compact" />
        <div class="sidebarFooter">
          <el-dropdown class="accountDropdown" trigger="click" placement="top-start" @command="handleAccount">
            <button class="accountTrigger" type="button" :title="displayName" :aria-label="displayName" aria-haspopup="menu">
              <span class="accountAvatar" aria-hidden="true">{{ Array.from(displayName)[0]?.toUpperCase() }}</span>
              <span class="accountInfo">
                <span class="accountName">{{ displayName }}</span>
                <span class="accountRole">{{ translate("超级管理员") }}</span>
              </span>
              <icon-selector class="accountChevron" :size="14" aria-hidden="true" />
            </button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item v-if="!setupQueue.length && replaySteps.length" command="guide" :icon="IconRocket">{{ translate("开通引导") }}</el-dropdown-item>
                <el-dropdown-item command="preferences" :icon="IconSettings">{{ translate("个人设置") }}</el-dropdown-item>
                <el-dropdown-item command="password" :icon="IconLock">{{ translate("修改密码") }}</el-dropdown-item>
                <el-dropdown-item command="logout" :icon="IconLogout" :disabled="loggingOut" divided>{{ translate("退出登录") }}</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </aside>
      <main ref="pageContent" class="pageContent" :inert="drawerOpen">
        <!-- 与设置弹窗一样：标题由外壳显示，页面的操作按钮（.pageActions）放在标题行右侧。 -->
        <div class="contentInner">
          <h2 class="panelTitle">
            <span v-if="currentGroup && currentGroup.title !== currentLabel" class="parentLabel">{{ currentGroup.title }} <span aria-hidden="true">/</span></span>
            {{ currentLabel }}
          </h2>
          <el-alert v-if="requestError" class="requestError" :title="requestError" type="error" :closable="false" showIcon />
          <router-view v-slot="{ Component: currentComponent }">
            <component :is="currentComponent" v-bind="pageProps" />
          </router-view>
        </div>
      </main>
    </template>
  </div>
</template>

<script setup lang="ts">
import { t, translate } from "@toonflow/i18n/vue";
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, watch, type Component } from "vue";
import { RouterView, useRoute, useRouter } from "vue-router";
import routeLink from "./routeLink.vue";
import setupFlow from "./setupFlow.vue";
import captchaField from "../member/captchaField.vue";
import { IconChevronDown, IconSearch, IconLayoutDashboard, IconLock, IconLayoutSidebarLeftCollapse, IconLayoutSidebarLeftExpand, IconLogout, IconRocket, IconSelector, IconSettings } from "@tabler/icons-vue";
import { ElAlert, ElButton, ElDropdown, ElDropdownItem, ElDropdownMenu, ElForm, ElFormItem, ElInput, ElSkeleton, type InputInstance } from "element-plus";
import { adminShellKey } from "./types";
import type { AdminMenuGroup, AdminModule, AdminRequest, AdminSetupStatus, AdminSetupStep, SiteInfo } from "./types";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/dropdown/style/css";
import "element-plus/es/components/dropdown-item/style/css";
import "element-plus/es/components/dropdown-menu/style/css";
import "element-plus/es/components/form/style/css";
import "element-plus/es/components/form-item/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/skeleton/style/css";

// 后台外壳：登录、侧栏菜单、页面标题与各页共用的版式。它不认识任何一个模块，页面、菜单、总览上的内容都来自宿主交来的模块清单。
const props = defineProps<{
  /** 模块清单：顺序决定总览上数字的顺序；菜单的顺序由各菜单项自己的 order 决定。 */
  modules: AdminModule[];
  setupLayout: Component;
  logoUrl: string;
  // 站点名称留空时显示默认名称；自定义标识按原样显示，不随深色主题反色。
  siteName?: string;
  customLogo?: boolean;
  accountName?: string;
  creationUrl: string;
  request: AdminRequest;
  /** 本页加载后是否主动退出过（本页或同一浏览器的别的标签页）；这时收到的 401 不说登录失效。 */
  loggedOutSinceLoad?: () => boolean;
}>();
const emit = defineEmits<{ authenticated: []; changePassword: []; loggedOut: []; siteChanged: [site: SiteInfo] }>();
const route = useRoute();
const router = useRouter();
const brandName = computed(() => props.siteName || "Toonflow");
const sidebarCollapsed = ref(false);
const adminWeb = ref<HTMLElement>();
const narrow = ref(false);
const drawerOpen = ref(false);
const sidebarToggle = ref<HTMLButtonElement>();
const groupList = ref<HTMLElement>();
const compact = computed(() => narrow.value ? !drawerOpen.value : sidebarCollapsed.value);
const toggleLabel = computed(() => compact.value ? translate("展开侧栏") : translate("收起侧栏"));
const pageContent = ref<HTMLElement>();
const searchInput = ref<InputInstance>();
const query = ref("");
const term = computed(() => query.value.trim().toLocaleLowerCase());
const expanded = ref<AdminMenuGroup>();

function closeDrawer() {
  query.value = "";
  if (!drawerOpen.value) return;
  drawerOpen.value = false;
  sidebarToggle.value?.focus({ preventScroll: true });
}

function escapeSidebar() {
  if (!query.value) return closeDrawer();
  query.value = "";
  searchInput.value?.focus();
}

function toggleSidebar() {
  query.value = "";
  if (narrow.value) drawerOpen.value = !drawerOpen.value;
  else sidebarCollapsed.value = !sidebarCollapsed.value;
}

function toggleGroup(group: AdminMenuGroup) {
  if (compact.value) {
    toggleSidebar();
    expanded.value = group;
  } else expanded.value = expanded.value === group ? undefined : group;
}

async function focusSearch() {
  if (compact.value) toggleSidebar();
  await nextTick();
  searchInput.value?.focus();
}

// 只按模块声明的标识合并。同组中的任一包都可独立登记。
const menuItems = computed(() => props.modules.flatMap(module => module.menu).sort((left, right) => left.order - right.order));
const menu = computed(() => {
  const groups = new Map<AdminMenuGroup, { title: string; shortTitle?: string; order: number }>();
  for (const item of props.modules.flatMap(module => module.groups ?? [])) {
    if (!groups.has(item.group)) groups.set(item.group, { title: item.title(), shortTitle: item.shortTitle?.(), order: item.order });
  }
  const visible = menuItems.value.filter(item => !item.visible || item.visible() === true);
  const sections = Array.from(groups, ([group, detail]) => ({
    group, ...detail, rows: visible.filter(item => item.group === group),
  }));
  const other = visible.filter(item => !groups.has(item.group));
  if (other.length) sections.push({ group: "", title: translate("其他功能"), shortTitle: translate("其他"), order: Infinity, rows: other });
  return sections.filter(section => section.rows.length).sort((left, right) => left.order - right.order).map(section => ({
    group: section.group, title: section.title, shortTitle: section.shortTitle || section.title,
    icon: section.rows[0]!.icon,
    items: section.rows.map(item => ({ name: item.name, label: item.label(), icon: item.icon, searchLinks: item.searchLinks })),
  }));
});
const currentGroup = computed(() => menu.value.find(group => group.items.some(item => item.name === route.name)));
const results = computed(() => {
  const matches = (value: string) => value.toLocaleLowerCase().includes(term.value);
  // 同一页的多个分区可分别命中。优先展示分区名，避免泛关键词挤掉直接匹配。
  const hits = menu.value.flatMap(group => group.items.flatMap(item => {
    const links = item.searchLinks?.() ?? [];
    const labels = links.filter(link => matches(link.label));
    const matched = labels.length ? labels : links.filter(link => link.keywords?.some(matches));
    const options = matched.length ? matched : [undefined];
    return options.map((link, index) => ({
      key: item.name + "/" + index, name: item.name, icon: item.icon,
      label: link?.label ?? item.label, query: link?.query,
      path: link ? group.title + " / " + item.label : group.title,
      direct: !!link || matches(item.label), inGroup: matches(group.title),
    }));
  }));
  const direct = hits.filter(hit => hit.direct);
  return direct.length ? direct : hits.filter(hit => hit.inGroup);
});

function focusFirst() {
  groupList.value?.querySelector<HTMLElement>(".searchResult")?.focus();
}

function chooseResult() {
  closeDrawer();
  expanded.value = currentGroup.value?.group;
}

function openFirst(event: Event) {
  if (!(event instanceof KeyboardEvent) || event.isComposing || !term.value) return;
  const first = groupList.value?.querySelector<HTMLElement>(".searchResult");
  if (!first) return;
  // 窄屏跳转后焦点回到侧栏按钮，不能让同一次回车再触发按钮。
  event.preventDefault();
  first.click();
}

// 账号菜单里的“个人设置”（管理员自己的语言与外观）也由宿主注册同名路由，不在侧栏里。
const currentLabel = computed(() => route.name === "multiTenantPreferences" ? translate("个人设置")
  : currentGroup.value?.items.find(item => item.name === route.name)?.label ?? translate("总览"));
const authenticated = ref(false);
const loading = ref(true);
const userName = ref("");
const password = ref("");
const enabled = ref(false);
const loggingIn = ref(false);
const loggingOut = ref(false);
const setupSaving = ref(false);
const userNameError = ref("");
const passwordError = ref("");
const requestError = ref("");
const userNameInput = ref<InputInstance>();
const passwordInput = ref<InputInstance>();
const captchaInput = ref<InstanceType<typeof captchaField>>();
const displayName = computed(() => props.accountName || userName.value || translate("超级管理员"));
// 宿主注册的页面（route.meta.hostPage）是单机的设置面板，不接收后台页面的参数。
const pageProps = computed(() => route.meta.hostPage ? {}
  : { request: props.request, enabled: enabled.value, saving: setupSaving.value, creationUrl: props.creationUrl, onSessionExpired: sessionExpired });
const controller = new AbortController();
// 界面缩放不会触发视口断点，抽屉开关和侧栏样式都按后台实际宽度切换。
const layoutObserver = new ResizeObserver(([entry]) => {
  const compactWidth = entry.contentRect.width <= 760;
  if (compactWidth === narrow.value) return;
  query.value = "";
  narrow.value = compactWidth;
  drawerOpen.value = false;
});

watch([() => route.name, authenticated], closeDrawer);
watch([() => route.name, () => currentGroup.value?.group], ([, group]) => {
  expanded.value = group;
}, { immediate: true });
watch(() => route.name, () => { pageContent.value?.scrollTo({ top: 0 }); }, { flush: "post" });
watch([menu, expanded, authenticated, loading, compact, term], () => {
  const list = groupList.value;
  if (!list) return;
  if (term.value) { list.scrollTop = 0; return; }
  const target = list.querySelector<HTMLElement>('.category[aria-expanded="true"]') ??
    list.querySelector<HTMLElement>('.category.current, .category[aria-current="page"]');
  target?.scrollIntoView({ block: "nearest" });
  if (expanded.value === currentGroup.value?.group && !compact.value)
    list.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
}, { flush: "post" });

// 页面经 inject 取用的外壳能力。
provide(adminShellKey, {
  creationUrl: props.creationUrl,
  siteChanged: (value: SiteInfo) => emit("siteChanged", value),
  get modules() { return props.modules; },
  // 修改自己的密码是基座的接口，其余操作名称由各模块登记。
  operations: () => ({
    "multitenant/modules/control": translate("管理模块"),
    "multitenant/password": translate("修改本人密码"),
    ...Object.fromEntries(props.modules.flatMap(module => Object.entries(module.operations?.() ?? {})
      .map(([path, label]) => [`multitenant/${module.name}/${path}`.toLowerCase(), label]))),
  }),
});

watch([userName, password], () => { userNameError.value = ""; passwordError.value = ""; requestError.value = ""; });

function sessionExpired() {
  replaying.value = false;
  authenticated.value = false;
  requestError.value = props.loggedOutSinceLoad?.() ? "" : translate("账号登录已失效，请重新登录");
}

// 模块说了不显示的页面（例如来源改回云端后的审核页）不停留，直接打开地址也回到总览。
watch(() => menuItems.value.find(item => item.name === route.name)?.visible?.(), visible => {
  if (visible === false) void router.replace({ name: "multiTenantOverview" });
}, { immediate: true });

const setupSteps = ref<string[]>([]);
const setupError = ref("");
const guideTitle = ref<HTMLElement>();
const setupPage = ref<{ setupStatus: AdminSetupStatus }>();
const setupStatus = computed(() => setupPage.value?.setupStatus);
const setupLocked = computed(() => setupSaving.value || !!setupStatus.value?.busy || !!setupStatus.value?.dirty);
const canContinue = computed(() => !setupLocked.value && !!setupStatus.value && !setupStatus.value.message);
// 只从本次已安装且可见的菜单接续，不让停用或已卸载的模块挡住后续步骤。
const setupGuides = computed(() => {
  const guides = new Map<string, AdminSetupStep>();
  for (const module of props.modules) {
    for (const item of module.menu) {
      if (!item.setupGuide || (item.visible && item.visible() !== true)) continue;
      const steps = item.setupGuide();
      if (!Array.isArray(steps)) continue;
      for (const step of steps) guides.set(step.key ? module.name + "." + step.key : module.name, step);
    }
  }
  return guides;
});
// 主动重开只使用当前可见的完整引导，不向宿主补写已完成的步骤。
const replaying = ref(false);
const replaySteps = computed(() => {
  const steps = [...setupGuides.value];
  const group = steps.find(([, step]) => step.flow?.role === "start")?.[1].flow?.group;
  if (!group || !steps.some(([, step]) => step.flow?.group === group && step.flow.role === "finish")) return [];
  return steps.filter(([, step]) => step.flow?.group === group).map(([id]) => id);
});
const setupQueue = computed(() => (replaying.value ? replaySteps.value : setupSteps.value).flatMap(id => {
  const step = setupGuides.value.get(id);
  return step ? [{ ...step, id, key: step.key ?? "default" }] : [];
}));
const stepNumber = computed(() => setupGuides.value.size - setupQueue.value.length + 1);
const welcomeStep = computed(() => route.name === "multiTenantOverview" ? setupQueue.value[0] : undefined);
const activeFlow = computed(() => {
  const group = welcomeStep.value?.flow?.group;
  if (!group) return;
  const items = setupQueue.value.filter(item => item.flow?.group === group);
  const start = items.find(item => item.flow?.role === "start")?.flow;
  const finish = items.find(item => item.flow?.role === "finish")?.flow;
  if (start?.role !== "start" || finish?.role !== "finish") return;
  return { group, items, start, finish };
});
watch(() => welcomeStep.value?.id, () => guideTitle.value?.focus({ preventScroll: true }), { flush: "post" });

let setupRevision = 0;
async function advanceSetup(action: "next" | "skip" | "end" | "flow") {
  if (!welcomeStep.value || setupLocked.value || (action === "next" && !canContinue.value)) return;
  setupSaving.value = true;
  setupError.value = "";
  try {
    if (replaying.value) {
      replaying.value = false;
      await loadState();
      return;
    }
    const remaining = (action === "end" ? [] : action === "flow"
      ? setupQueue.value.filter(item => item.flow?.group !== activeFlow.value?.group)
      : setupQueue.value.slice(1)).map(item => item.id);
    const result = await props.request<{ setupSteps: string[] }>({
      method: "POST", url: "/api/multiTenant/host/setup", data: { remaining }, signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    setupRevision++;
    setupSteps.value = result.setupSteps;
  } catch (cause) {
    if (controller.signal.aborted) return;
    const status = (cause as { status?: number } | null)?.status;
    if (status === 401) sessionExpired();
    else if (status === 409) await loadState();
    else setupError.value = cause instanceof Error ? cause.message : translate("引导进度保存失败，请重试");
  } finally { setupSaving.value = false; }
}

let stateRevision = 0;
async function loadState() {
  const revision = ++stateRevision;
  const progress = setupRevision;
  try {
    const result = await props.request<{ enabled: boolean; setupSteps?: string[] } & Record<string, unknown>>({ method: "GET", url: "/api/multiTenant/state", signal: controller.signal });
    if (revision !== stateRevision || controller.signal.aborted) return;
    authenticated.value = true;
    enabled.value = result.enabled;
    if (progress === setupRevision) setupSteps.value = result.setupSteps ?? [];
    for (const module of props.modules) {
      try { module.setup?.(result); }
      catch (error) { console.error("[multiTenant] 后台模块初始化失败", module.name, error); }
    }
  } catch (cause) {
    if (!controller.signal.aborted && revision === stateRevision) {
      const unauthorized = (cause as { status?: number } | null)?.status === 401;
      if (unauthorized) authenticated.value = false;
      if (!unauthorized || loggingIn.value) requestError.value = cause instanceof Error ? cause.message : translate("读取多租户状态失败");
    }
  } finally { if (revision === stateRevision) loading.value = false; }
}

async function login() {
  if (loggingIn.value) return;
  const name = userName.value.trim();
  if (!name || name.length > 64) {
    userNameError.value = translate("账号长度应为 1 到 64 个字符");
    userNameInput.value?.focus();
    return;
  }
  if (/[\s\u0000-\u001f\u007f]/.test(name)) {
    userNameError.value = translate("账号不能包含空白或控制字符");
    userNameInput.value?.focus();
    return;
  }
  if (password.value.length < 8 || password.value.length > 128) {
    passwordError.value = translate("密码长度应为 8 到 128 个字符");
    passwordInput.value?.focus();
    return;
  }
  const captcha = captchaInput.value?.read();
  if (!captcha) return;
  loggingIn.value = true;
  requestError.value = "";
  try {
    // 管理员与成员使用同一个登录接口；登录后由宿主重新读取账号身份。
    await props.request({
      method: "POST", url: "/api/multiTenant/login", data: { userName: name, password: password.value, captcha }, signal: controller.signal,
    });
    password.value = "";
    emit("authenticated");
  } catch (cause) {
    if (controller.signal.aborted) return;
    requestError.value = cause instanceof Error ? cause.message : translate("登录失败");
    captchaInput.value?.refresh();
  } finally { loggingIn.value = false; }
}

async function handleAccount(command: string) {
  closeDrawer();
  if (command === "guide") {
    if (route.name !== "multiTenantOverview") await router.push({ name: "multiTenantOverview" });
    if (route.name === "multiTenantOverview") {
      setupError.value = "";
      replaying.value = true;
    }
    return;
  }
  if (command === "preferences") { void router.push({ name: "multiTenantPreferences" }); return; }
  if (command === "password") { emit("changePassword"); return; }
  if (command !== "logout" || loggingOut.value) return;
  loggingOut.value = true;
  requestError.value = "";
  try {
    await props.request({ method: "POST", url: "/api/multiTenant/logout", signal: controller.signal });
    emit("loggedOut");
  } catch (cause) {
    if (!controller.signal.aborted) requestError.value = cause instanceof Error ? cause.message : translate("退出登录失败，请重试");
  } finally { loggingOut.value = false; }
}

onMounted(() => {
  layoutObserver.observe(adminWeb.value!);
  return loadState();
});
watch(() => props.modules, loadState);
onBeforeUnmount(() => {
  layoutObserver.disconnect();
  controller.abort();
  authenticated.value = false;
  userName.value = "";
  password.value = "";
});
</script>

<style lang="scss" scoped>
// 收起后每组只留一个带短标题的入口，窄屏也按组展开。
@mixin compactSidebar {
  .sidebar {
    padding-inline: 8px;

    .sidebarHeader {
      justify-content: center;
      padding: 0;
      .sidebarBrand { display: none; }
      .sidebarToggle { position: static; }
    }
    .sidebarNav {
      .sidebarItem {
        justify-content: center;
        flex-direction: column;
        padding: 6px 1px;
        gap: 3px;
        font-size: 12px;
        line-height: 1.35;
        min-height: 50px;
        text-align: center;

        > span { max-width: 100%; }
      }
      .category.current { background: var(--el-color-primary-light-9); }
      .groupList .menuGroup { padding-block: 1px; }
    }
    .sidebarFooter .accountTrigger { justify-content: center; padding-inline: 0; .accountInfo, .accountChevron { display: none; } }
  }
}

.adminWeb {
  --sidebarWidth: 240px;
  // 浏览器和桌面端上方还有标题栏，整页高度扣掉它，不然整页多出标题栏那么高的滚动。
  min-height: calc(100svh / var(--uiZoom, 1) - var(--titleBarHeight, 0px));
  background: var(--el-bg-color);
  color: var(--el-text-color-primary);
  font-size: 14px;
  line-height: 1.6;

  .authMain {
    display: grid;
    place-items: center;
    min-height: inherit;
    padding: 48px 24px;
    box-sizing: border-box;

    .loginPanel {
      width: min(100%, 400px);
      padding: 32px;
      border: 1px solid var(--el-border-color-lighter);
      border-radius: 12px;
      background: var(--el-bg-color-overlay);
      box-sizing: border-box;

      .brand {
        display: flex;
        align-items: center;
        gap: 9px;
        margin-bottom: 24px;

        .brandLogo { width: 30px; height: 30px; object-fit: contain; .dark &:not(.customLogo) { filter: invert(1); } }
        .brandName { font-size: 20px; font-weight: 600; letter-spacing: -0.5px; overflow-wrap: anywhere; }
      }
      h1 { margin: 0; font-size: 18px; font-weight: 600; line-height: 1.5; }
      .description { margin: 6px 0 24px; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.6; }
      .loginForm {
        .formError { margin-bottom: 16px; }
        .loginButton { width: 100%; margin: 4px 0 0; }
      }
    }
  }

  &.authenticated {
    position: relative;
    display: grid;
    grid-template-columns: var(--sidebarWidth) minmax(0, 1fr);
    height: calc(100dvh / var(--uiZoom, 1) - var(--titleBarHeight, 0px));
    overflow: hidden;
    transition: grid-template-columns 220ms ease;

    @media (prefers-reduced-motion: reduce) { transition: none; }
  }

  .sidebarBackdrop {
    position: absolute;
    inset: 0;
    z-index: 1;
    background: var(--el-overlay-color-lighter);
  }

  // 站点标识、总览和账号固定在侧栏，只有中间的功能分组滚动。
  .sidebar {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    padding: 16px 12px 12px;
    overflow: hidden;
    background: var(--el-bg-color);
    border-inline-end: 1px solid var(--el-border-color-lighter);
    box-sizing: border-box;

    .sidebarHeader {
      position: relative;
      display: flex;
      align-items: center;
      flex-shrink: 0;
      height: 36px;
      margin-bottom: 14px;
      // 收起按钮照首页侧栏叠在右侧、不占位，右边只留按钮的宽度：7 个字左右的站点名能完整显示，更长的显示省略号，悬停看全名。
      padding-inline: 8px 36px;

      .sidebarBrand {
        display: flex;
        align-items: center;
        gap: 9px;
        min-width: 0;
        overflow: hidden;

        .sidebarLogo { flex-shrink: 0; width: 30px; height: 30px; object-fit: contain; .dark &:not(.customLogo) { filter: invert(1); } }
        .brandName { overflow: hidden; font-size: 20px; font-weight: 600; letter-spacing: -0.5px; text-overflow: ellipsis; white-space: nowrap; }
      }

      .sidebarToggle {
        position: absolute;
        top: 0;
        inset-inline-end: 0;
        display: grid;
        place-items: center;
        flex-shrink: 0;
        width: 36px;
        height: 36px;
        padding: 0;
        border: 0;
        border-radius: var(--el-border-radius-base);
        background: transparent;
        color: var(--el-text-color-secondary);
        cursor: pointer;

        &:hover { background: var(--el-fill-color); color: var(--el-text-color-primary); }
        &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
        &:dir(rtl) svg { transform: scaleX(-1); }
      }
    }

    .sidebarNav {
      display: flex;
      flex: 1;
      flex-direction: column;
      min-height: 0;

      .menuSearch {
        flex: none;
        margin-bottom: 12px;

        :deep(.el-input__wrapper) {
          min-height: 34px;
          border-radius: 8px;
          background: var(--el-fill-color-lighter);
          &:not(:hover, .is-focus) { box-shadow: inset 0 0 0 1px var(--el-border-color-lighter); }
        }
      }

      .sidebarItem {
        display: flex;
        align-items: center;
        width: 100%;
        min-height: 40px;
        gap: 10px;
        padding: 8px 12px;
        border: 0;
        border-radius: 7px;
        box-sizing: border-box;
        background: transparent;
        color: var(--el-text-color-regular);
        font: inherit;
        line-height: 1.5;
        text-align: start;
        overflow-wrap: anywhere;
        text-decoration: none;
        cursor: pointer;

        > svg { flex-shrink: 0; }
        > span { min-width: 0; }
        &:hover { background: var(--el-fill-color-light); color: var(--el-text-color-primary); }
        &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
        &[aria-current="page"] {
          color: var(--el-color-primary);
          background: var(--el-color-primary-light-9);
          font-weight: 600;
        }
      }
      .searchTrigger, .overviewLink { flex-shrink: 0; }
      .overviewLink { margin-bottom: 4px; }
      .groupList {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        overscroll-behavior: contain;
        scrollbar-width: thin;
        scrollbar-color: var(--el-border-color) transparent;
        scroll-padding-block: 6px;

        .searchResult {
          min-height: 52px;
          small { display: block; margin-top: 3px; color: var(--el-text-color-secondary); font-size: 12px; font-weight: 400; }
        }
        .emptySearch { margin: 16px 8px; font-size: 13px; color: var(--el-text-color-secondary); }
        .menuGroup {
          padding-block: 2px;

          .category {
            font-weight: 500;
            .chevron, small { margin-inline-start: auto; color: var(--el-text-color-secondary); }
            small { font-size: 12px; font-weight: 400; }
            &[aria-expanded="false"] .chevron { transform: rotate(-90deg); }
            &:dir(rtl)[aria-expanded="false"] .chevron { transform: rotate(90deg); }
            &.current { color: var(--el-color-primary); font-weight: 600; }
          }
          .groupItems {
            display: grid;
            gap: 2px;
            margin: 2px 0 6px;
            margin-inline-start: 20px;
            padding-inline-start: 10px;
            border-inline-start: 1px solid var(--el-border-color-light);

            .sidebarItem { min-height: 35px; padding-block: 6px; font-size: 13px; }
          }
        }
      }
    }

    .sidebarFooter {
      flex-shrink: 0;
      padding-top: 8px;
      border-top: 1px solid var(--el-border-color-lighter);

      .accountDropdown { display: block; width: 100%; }
      .accountTrigger {
        display: flex;
        align-items: center;
        gap: 8px;
        width: 100%;
        min-height: 48px;
        padding: 8px;
        border: 0;
        border-radius: var(--el-border-radius-base);
        background: transparent;
        color: var(--el-text-color-primary);
        font: inherit;
        text-align: start;
        cursor: pointer;

        .accountAvatar {
          display: grid;
          place-items: center;
          flex-shrink: 0;
          width: 32px;
          height: 32px;
          border-radius: 50%;
          background: var(--el-color-primary-light-9);
          color: var(--el-color-primary);
          font-weight: 600;
          line-height: 1;
        }
        .accountInfo {
          display: grid;
          flex: 1;
          gap: 2px;
          min-width: 0;

          .accountName { overflow: hidden; font-size: 14px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
          .accountRole { color: var(--el-text-color-secondary); font-size: 12px; }
        }
        .accountChevron { flex-shrink: 0; color: var(--el-text-color-secondary); }
        &:hover { background: var(--el-fill-color-light); }
        &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
      }
    }
  }

  .pageContent {
    container: adminContent / inline-size;
    min-width: 0;
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
    background: var(--el-bg-color-page);

    .contentInner {
      position: relative;
      max-width: 1040px;
      margin: 0 auto;
      padding: 32px 40px 64px;
      box-sizing: border-box;

      .panelTitle {
        margin: 0 0 20px;
        font-size: 18px;
        font-weight: 600;
        line-height: 1.5;
        .parentLabel {
          color: var(--el-text-color-secondary);
          font-size: 14px;
          font-weight: 400;
          span { padding-inline: 6px; color: var(--el-text-color-placeholder); }
          @container adminContent (max-width: 760px) { display: none; }
        }
      }
      .requestError { margin-bottom: 16px; }

      // 各页共用的版式，照单机设置面板：分组标题 14px、说明 12px，内容放进卡片；卡片里一行一个设置项，列表的工具栏和分页贴着卡片上下边。
      :deep(.adminPage) {
        display: flex;
        flex-direction: column;
        gap: 22px;
        min-width: 0;

        .adminTabs {
          display: flex;
          align-items: stretch;
          gap: clamp(12px, 3vw, 24px);
          overflow-x: auto;
          scrollbar-width: thin;
          border-block-end: 1px solid var(--el-border-color-lighter);

          > button {
            display: inline-flex;
            align-items: center;
            gap: 5px;
            padding: 6px 0 12px;
            border: 0;
            border-block-end: 2px solid transparent;
            background: transparent;
            color: var(--el-text-color-regular);
            font: inherit;
            font-size: 14px;
            white-space: nowrap;
            cursor: pointer;
            &:hover { color: var(--el-color-primary); }
            &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
            &[aria-pressed="true"] { color: var(--el-color-primary); font-weight: 600; border-color: currentColor; }
          }
        }
        .pageActions {
          position: absolute;
          top: 32px;
          inset-inline-end: 40px;
          display: flex;
          align-items: center;
          gap: 8px;
          height: 27px;

          .el-button { margin: 0; }
        }
        .pageDescription { margin: -16px 0 0; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.6; }
        .settingSection {
          display: flex;
          flex-direction: column;
          gap: 12px;
          min-width: 0;

          > .settingHeader { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 16px; }
          > .settingHeader > .settingInfo { flex: 1 1 210px; }
          .settingInfo { min-width: 0; }
          h3 { margin: 0; color: var(--el-text-color-primary); font-size: 14px; font-weight: 600; line-height: 1.5; }
          .description { margin: 4px 0 0; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.6; }
          .settingActions { display: flex; flex-wrap: wrap; align-items: center; max-width: 100%; gap: 8px; .el-button { margin: 0; } }
        }
        .settingCard {
          min-width: 0;
          border: 1px solid var(--el-border-color-lighter);
          border-radius: 8px;
          background: var(--el-bg-color-overlay);
          overflow: hidden;

          > .toolbar { margin: 0; padding: 12px 16px; border-bottom: 1px solid var(--el-border-color-lighter); }
          > .tableFooter { margin: 0; padding: 10px 16px; border-top: 1px solid var(--el-border-color-lighter); }
          > .el-alert { margin: 12px 16px 0; width: auto; }
          .el-table {
            --el-table-bg-color: transparent;
            // 固定操作列继承行背景，横向滚动时要遮住底下的文字。
            --el-table-tr-bg-color: var(--el-bg-color-overlay);
            --el-table-header-bg-color: var(--el-fill-color-light);
            border-radius: 0;
          }
        }
        // 卡片里的一行设置：左边标题与说明，右边控件；相邻两行之间一条分隔线。
        .settingRow {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 24px;
          min-width: 0;
          padding: 14px 16px;

          & + .settingRow { border-top: 1px solid var(--el-border-color-lighter); }
          // 控件比较宽（多行输入）时放到标题下面整行显示。
          &.stackedRow { flex-direction: column; align-items: stretch; gap: 10px; }
          .rowTitle { margin: 0; color: var(--el-text-color-primary); font-size: 14px; font-weight: 500; line-height: 1.5; }
          .description { margin: 4px 0 0; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.6; }
          .rowControl { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; flex-shrink: 0; gap: 8px; .el-button { margin: 0; } }
        }
        .toolbar {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 8px;
          margin-bottom: 12px;

          .el-input { width: 200px; max-width: 100%; }
          .el-select { width: 120px; max-width: 100%; }
          .el-button { margin: 0; }
          .toolbarEnd { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-inline-start: auto; }
        }
        .tableFooter {
          display: flex;
          justify-content: flex-end;
          flex-wrap: wrap;
          row-gap: 8px;
          margin-top: 12px;
          overflow-x: auto;
          .el-pagination__sizes { margin-inline-end: 8px; }
        }
        .infoCard {
          min-width: 0;
          padding: 14px 16px;
          border: 1px solid var(--el-border-color-lighter);
          border-radius: 8px;
          background: var(--el-bg-color-overlay);
          box-sizing: border-box;
        }
        .el-table {
          --el-table-header-text-color: var(--el-text-color-regular);
          font-size: 13px;

          th.el-table__cell { font-size: 12px; font-weight: 500; }
          .el-table__empty-text { width: 100%; padding: 18px 16px; box-sizing: border-box; line-height: 1.65; }
        }
      }
    }
  }

  .pageContent.guideContent {
    // Hello 外层负责整页滚动，内层沿用后台的滚动隔离会截住卡片上的滚轮。
    overflow: visible;
    overscroll-behavior: auto;
    background: transparent;
    .contentInner {
      padding: 2px;
      .guideHeading {
        text-align: center;
        margin-bottom: 24px;
        overflow-wrap: anywhere;
        .guideProgress { margin-bottom: 10px; font-size: 13px; color: var(--el-text-color-secondary); }
        h1 { margin: 0; font-size: clamp(26px, 3vw, 36px); font-weight: 650; line-height: 1.35; outline: none; }
        p { margin: 10px 0 0; color: var(--el-text-color-regular); line-height: 1.8; text-wrap: balance; }
      }
      :deep(.adminPage) {
        .pageActions { position: static; flex-wrap: wrap; height: auto; margin: 0; }
        .pageDescription { margin: 0; }
      }
      .guideSupport { container-type: inline-size; margin-top: 24px; }
    }
  }
  .guideFooter {
    padding-inline: 2px;
    p { margin: 0 0 14px; color: var(--el-text-color-regular); font-size: 13px; overflow-wrap: anywhere; }
    .guideError { color: var(--el-color-danger); }
    nav {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      .el-button { min-height: 40px; height: auto; margin: 0; white-space: normal; line-height: 1.4; }
      .skipStep { margin-inline-start: auto; }
      @container (max-width: 400px) {
        .el-button--primary { order: -1; width: 100%; }
      }
    }
  }

  &.sidebarCollapsed {
    --sidebarWidth: 72px;
    @include compactSidebar;
  }

  // 窄窗口和带展开侧栏的小尺寸平板都需要给操作区留出换行空间。
  @container adminContent (max-width: 760px) {
    .pageContent .contentInner {
      padding: 16px 16px 32px;

      :deep(.adminPage) {
        gap: 18px;
        .pageActions { position: static; flex-wrap: wrap; justify-content: flex-start; height: auto; margin: -6px 0 0; }
        .pageDescription { margin-top: -8px; }
        .settingRow {
          flex-direction: column;
          align-items: stretch;
          gap: 12px;
          .rowControl { justify-content: flex-start; }
        }
        .toolbar {
          > .el-input { flex: 1 1 128px; }
          &:has(> .el-select) > .el-input { flex-basis: 100%; }
          > .el-select { flex: 1 1 92px; }
          > .el-button { min-height: 32px; }
        }
        .el-table:has(.el-table__empty-block) .el-table__header-wrapper { display: none; }
        .tableFooter { justify-content: center; }
        .adminTabs > button { min-height: 40px; }
      }
    }
  }
  &.authenticated.narrow {
    --sidebarWidth: 60px;
    transition: none;

    .sidebar {
      padding-block: 10px 8px;
      .sidebarHeader { margin-bottom: 8px; }
      .sidebarNav {
        .sidebarItem { min-height: 42px; }
        .groupList .groupItems .sidebarItem { min-height: 42px; }
      }
    }
    &.drawerOpen {
      .sidebar { z-index: 2; width: min(272px, calc(100vw / var(--uiZoom, 1) - 40px)); box-shadow: var(--el-box-shadow); }
      .pageContent { z-index: 0; }
    }
  }
  @container adminContent (min-width: 340px) and (max-width: 760px) {
    &.authenticated .pageContent .contentInner :deep(.adminPage .pageActions.inlineActions) {
      position: absolute;
      top: 16px;
      inset-inline-end: 16px;
      margin: 0;
    }
  }
}
</style>
