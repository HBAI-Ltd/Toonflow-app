<template>
  <div ref="workspaceTarget" v-show="activePanelTab" :class="{ hasPanelExit: !titleBarPlatform }">
    <el-button v-if="!titleBarPlatform && activePanelTab && activePanelTab.panelId !== 'trumanMap'" class="panelExit" size="large" circle
      :icon="IconArrowLeft" aria-label="返回" @click="closePanelTab(activePanelTab)" />
  </div>
  <div v-show="!activePanelTab" class="home" data-theme-part="home" :class="{ sidebarCollapsed, mobile: isMobile }" :inert="creating || opening || workspaceStore.projectLoadingVisible">
    <bg class="pageBackground" :scrollTop="backgroundScrollTop" :paused="settingsVisible" />
    <homeAdvertisementCarousel class="topPromotion" :advertisements="advertisements.banners" placement="banner" :mode="advertisements.bannerMode" :interval="advertisements.bannerInterval" @activate="activateAdvertisement" />
    <aside id="homeSidebar" class="homeSidebar" data-theme-part="sidebar" aria-label="首页侧栏">
      <div class="sidebarHeader">
        <div class="sidebarBrand">
          <img class="sidebarLogo" :class="{ customLogo }" :src="brandLogo" :alt="brandName" />
          <span class="brandName" :title="brandName">{{ brandName }}</span>
        </div>
        <button class="sidebarToggle" type="button" :aria-label="sidebarCollapsed ? '展开侧栏' : '收起侧栏'" :title="sidebarCollapsed ? '展开侧栏' : '收起侧栏'" :aria-expanded="!sidebarCollapsed" aria-controls="homeSidebar" @click="sidebarCollapsed = !sidebarCollapsed">
          <icon-layout-sidebar-left-expand v-if="sidebarCollapsed" :size="18" aria-hidden="true" />
          <icon-layout-sidebar-left-collapse v-else :size="18" aria-hidden="true" />
        </button>
      </div>
      <nav class="sidebarNav" :class="{ switchingSection }" aria-label="首页导航" @animationend="switchingSection = false">
        <button v-for="section in homeSections" :key="section.id" class="sidebarItem" :class="{ active: activeSection === section.id }" type="button" :aria-current="activeSection === section.id ? 'page' : undefined" :aria-label="translate(section.label)" :title="translate(section.label)" @click="showSection(section.id)">
          <component :is="section.icon" :size="18" aria-hidden="true" />
          <span class="sidebarText">{{ translate(section.label) }}</span>
        </button>
        <button class="sidebarItem" :class="{ active: activeSection === 'assets' }" type="button" :aria-current="activeSection === 'assets' ? 'page' : undefined" aria-label="素材库" title="素材库" @click="showSection('assets')">
          <icon-library-photo :size="18" aria-hidden="true" />
          <span class="sidebarText">素材库</span>
        </button>
        <button v-if="trumanAvailable" class="sidebarItem" :class="{ active: activeSection === 'trumanMap' }" type="button" :aria-current="activeSection === 'trumanMap' ? 'page' : undefined" aria-label="白模预演 TrumanMap" title="白模预演 TrumanMap" @click="showSection('trumanMap')">
          <icon-cube :size="18" aria-hidden="true" />
          <span class="sidebarText">白模预演</span>
        </button>
        <button v-if="!publicWeb" class="sidebarItem" :class="{ active: activeSection === 'pluginMarket' }" type="button" :aria-current="activeSection === 'pluginMarket' ? 'page' : undefined" aria-label="插件市场" title="插件市场" @click="showSection('pluginMarket')">
          <icon-building-store :size="18" aria-hidden="true" />
          <span class="sidebarText">插件市场</span>
        </button>
        <template v-if="publicWeb">
          <template v-for="item in tenantMenu" :key="item.key">
            <div v-if="item.component" class="menuExtension" :inert="item.disabled" :title="item.label">
              <component :is="item.component" />
            </div>
            <button v-else class="sidebarItem" type="button" :disabled="item.disabled" :title="item.label" :aria-label="item.label" @click="item.run()">
              <icon-puzzle :size="18" aria-hidden="true" />
              <span class="sidebarText">{{ item.label }}</span>
            </button>
          </template>
        </template>
        <template v-if="homePanels.length">
          <button id="homePluginsTitle" class="sidebarItem sidebarGroupTitle" type="button" title="拓展"
            :aria-expanded="pluginsExpanded" aria-controls="homePlugins" @click="pluginsExpanded = !pluginsExpanded">
            <span class="sidebarText">拓展</span>
            <icon-chevron-down class="groupChevron" :size="15" aria-hidden="true" />
          </button>
          <div v-show="pluginsExpanded" id="homePlugins" class="sidebarGroup" role="group" aria-labelledby="homePluginsTitle">
            <button v-for="panel in homePanels" :key="panel.id" class="sidebarItem" :class="{ active: activeSection === panel.id }" type="button" :aria-current="activeSection === panel.id ? 'page' : undefined" :aria-label="panel.displayName" :title="panel.displayName" @click="showSection(panel.id)">
              <component :is="panelIcons.get(panel.name) ?? IconPuzzle" :size="18" aria-hidden="true" />
              <span class="sidebarText">{{ panel.displayName }}</span>
            </button>
          </div>
        </template>
      </nav>
      <div class="sidebarFooter">
        <homeAdvertisementCarousel class="sidebarPromotion" :advertisements="advertisements.sidebar" @activate="activateAdvertisement" />
        <homeAccount :collapsed="sidebarCollapsed" @openSettings="settingsVisible = true" @openAccount="settingsDialog?.openPanel('account')" @openUpdate="settingsDialog?.openPanel('about')" @openDeviceLink="mobileConnectVisible = true" />
      </div>
    </aside>
    <el-scrollbar v-show="activeSection !== 'assets'" ref="pageScroll" class="pageScroll" @scroll="backgroundScrollTop = $event.scrollTop">
      <div class="pageBody">
        <el-main class="pageContent">
          <homePage v-show="activeSection === 'home'" :disabled="creating || opening" :loading="creating" @create="createProject" @open="openProject" @showSection="showSection" />
          <projectsPage v-show="activeSection === 'projects'" :disabled="creating || opening" :loading="creating || !!relocationPicker?.selecting" :showScenes="trumanAvailable" @create="createProject()" @open="openProject" @openScene="openScene" />
          <component v-if="pageActive && tenantPage" :is="tenantPage.component" :key="tenantPage.key" :inert="tenantPage.disabled"
            @openProject="openProject({ directory: $event, name: '' })">
            <template #projectCover="{ id }">
              <projectCover v-if="typeof id === 'string' && /^[a-f0-9-]{36}$/i.test(id)" :directory="id" />
            </template>
          </component>
          <explorePage v-if="communityAvailable && exploreVisited" v-show="activeSection === 'explore'" :scrollElement="pageScroll?.wrapRef" />
          <panelPage v-for="panel in mountedPanels" :key="panel.id + panel.revision" :panel="panel"
            :active="pageActive && activeSection === panel.id" :workspaceTarget="workspaceTarget"
            @back="activeSection !== panel.id && showSection(panel.id)" @close="activeSection === panel.id && showSection('home')" />
          <section v-if="!publicWeb && activeSection === 'pluginMarket'" class="marketPage" aria-labelledby="marketTitle">
            <h2 id="marketTitle">插件市场</h2>
            <pluginMarket />
          </section>
          <component v-if="sceneNode && sceneComponent" :is="sceneComponent" ref="scenePage" :key="sceneNode.name + sceneNode.revision"
            :nodeName="sceneNode.name" :active="sceneActive" :workspaceTarget="workspaceTarget" v-show="activeSection === 'trumanMap'"
            @back="activeSection !== 'trumanMap' && showSection('trumanMap')" />
        </el-main>
      </div>
    </el-scrollbar>
    <!-- 素材库自带内部滚动，需要确定高度，所以与滚动区占同一格，而不放进滚动区。 -->
    <assetsPage v-if="assetsVisited" v-show="activeSection === 'assets'" :active="pageActive && !activePanelTab && activeSection === 'assets'" />
    <settings ref="settingsDialog" v-model="settingsVisible" />
    <mobileConnect v-if="!publicWeb" v-model="mobileConnectVisible" />
    <workspacePicker ref="relocationPicker" hideTrigger />
  </div>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import axios from "axios";
import { computed, defineAsyncComponent, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, provide, ref, shallowRef, watch } from "vue";
import { useSceneNode } from "./pages/trumanMap/sceneNode";
import { useTenantFeature, useTenantItems } from "@/pages/multiTenant/tenantUi";
import { useRouter } from "vue-router";
import { ElMessage, ElMessageBox, type ScrollbarInstance } from "element-plus";
import { IconArrowLeft, IconHome, IconCompass, IconFolder, IconMovie, IconPuzzle, IconShoppingBag } from "@tabler/icons-vue";
import { findNodeModel } from "@toonflow/nodes-scaffold/nodeAi";
import type { HomeAdvertisement, HomeAdvertisements } from "@toonflow/contracts/channel";
import { useWorkspaceStore, type Project } from "@/stores/workspace";
import { panelTabs, usePanelTabs } from "@/stores/panelWorkspaces";
import { brandLogo, brandName, currentUser, customLogo, publicWeb, site } from "@/stores/multiTenant";
import { missingModelHint, modelChoices, refreshModelChoices, settingsOpener } from "@/stores/settings";
import useWorkspaceFiles, { createProject as createServerProject } from "@/lib/workspaceFiles";
import http from "@/lib/http";
import { waitForProjectLoading } from "./projectLoading";
import { isMobile, titleBarPlatform } from "@/lib/platform";
import settings from "@/components/settings/index.vue";
import bg from "./bg.vue";
import workspacePicker from "./workspacePicker.vue";
import homeAdvertisementCarousel from "./homeAdvertisementCarousel.vue";
import homeAccount from "./homeAccount.vue";
import homePage from "./pages/home/index.vue";
import projectsPage from "./pages/projects/index.vue";
import projectCover from "./pages/projects/projectCover.vue";
import type trumanMapPage from "./pages/trumanMap/index.vue";
import { useHomePanels } from "./panels";

// App 用 KeepAlive 按此名称保留首页，离开时不卸载，回首页不重新建。
defineOptions({ name: "home" });

const settingsVisible = ref(false);
const settingsDialog = ref<InstanceType<typeof settings>>();
provide("openSettingsPanel", (id: string, section?: string) => settingsDialog.value?.openPanel(id, section));
const openSettings = () => { settingsVisible.value = true; };
// 首页常驻：显示时才登记标题栏的设置按钮、素材库才保持打开。
const pageActive = ref(false);
const advertisements = ref<HomeAdvertisements>({ banner: null, banners: [], bannerMode: "carousel", bannerInterval: 5, sidebar: [] });
const mobileConnectVisible = ref(false);
const sidebarCollapsed = ref(false);
const pluginsExpanded = ref(true);
const pageScroll = ref<ScrollbarInstance>();
const backgroundScrollTop = ref(0);
const activeSection = ref("home");
// 首次进入才加载完整列表和素材库，切换栏目时保留已挂载的页面。
const explorePage = defineAsyncComponent(() => import("./pages/explore/index.vue"));
const assetsPage = defineAsyncComponent(() => import("./pages/assets/index.vue"));
const exploreVisited = ref(false);
const assetsVisited = ref(false);
const switchingSection = ref(false);
const panelPage = defineAsyncComponent(() => import("./panelPage.vue"));
const workspaceTarget = ref<HTMLElement>();
const { activePanelTab, closePanelTab } = usePanelTabs();
const panelIcons = new Map([
  ["ecommerceStudio", IconShoppingBag],
  ["shortDramaStudio", IconMovie],
]);
const homePanels = useHomePanels(computed(() => pageActive.value || panelTabs.value.length > 0));
const activePanel = computed(() => homePanels.value.find(panel => panel.id === activeSection.value));
// 列表和全屏页共用同一个插件实例，最后一个标签关闭后再释放后台插件。
const mountedPanels = computed(() => homePanels.value.filter(panel =>
  (pageActive.value && activeSection.value === panel.id) || panelTabs.value.some(tab => tab.panelId === panel.id)));
watch(activePanel, (panel, previous) => {
  if (previous && !panel && activeSection.value === previous.id) showSection("home");
});
const tenantMenu = useTenantItems("home.menu");
const tenantPages = useTenantItems("home.page");
const tenantPage = computed(() => tenantPages.value.find(page => page.key === activeSection.value));
watch(tenantPage, (page, previous) => {
  if (previous && !page && activeSection.value === previous.key) showSection("home");
});
const tenantCommunity = useTenantFeature("home.community");
const communityAvailable = computed(() => !publicWeb.value || tenantCommunity.value);
const sceneComponent = shallowRef<typeof trumanMapPage>();
const scenePage = ref<InstanceType<typeof trumanMapPage>>();
const sceneNode = useSceneNode(() => scenePage.value?.saveBeforeChange());
const trumanAvailable = computed(() => !!sceneNode.value);
const sceneActive = computed(() => pageActive.value && !activePanelTab.value && activeSection.value === "trumanMap" && trumanAvailable.value);
const pendingScene = ref("");
const sceneLoading = computed(() => pageActive.value && ((sceneActive.value && !!pendingScene.value) || !!scenePage.value?.opening));
watch(trumanAvailable, available => {
  if (!available && activeSection.value === "trumanMap") showSection("home");
});
watch(() => site.value.announcement, () => { if (publicWeb.value) void loadAdvertisements(); });
watch(communityAvailable, available => {
  if (available) return;
  exploreVisited.value = false;
  if (activeSection.value === "explore") showSection("home");
});
const homeSections = computed(() => [
  { id: "home", label: "首页", icon: IconHome },
  { id: "projects", label: "项目", icon: IconFolder },
  ...tenantPages.value.map(page => ({ id: page.key, label: page.label, icon: page.icon ?? IconPuzzle })),
  ...communityAvailable.value ? [{ id: "explore", label: "探索", icon: IconCompass }] : [],
]);
const mobileConnect = defineAsyncComponent(() => import("@/components/mobileConnect.vue"));
const pluginMarket = defineAsyncComponent(() => import("@/components/settings/panels/pluginMarket/index.vue"));
const router = useRouter();
// 刷新窗口、停用或更新插件后，历史记录里的临时标签可能已失效。
watch([() => router.currentRoute.value, activePanelTab], ([route, tab]) => {
  if (route.path === "/home" && route.query.panelTab !== undefined && !tab) void router.replace("/home");
}, { immediate: true });
// 插件市场只在单机首页；多租户的插件由超管在管理后台安装。
const pageLifetime = new AbortController();
const creating = ref(false);
const opening = ref(false);
const relocationPicker = ref<InstanceType<typeof workspacePicker>>();
const workspaceStore = useWorkspaceStore();

// 在其他窗口变更项目后，回到列表时重新核对本人项目。
function refreshRecentProjects() {
  if (pageActive.value && !document.hidden) void workspaceStore.refreshRecentProjects();
}
watch([pageActive, activeSection, settingsVisible], ([active, section, settings]) => {
  if (active && !settings && ["home", "projects", "trumanMap"].includes(section)) refreshRecentProjects();
});
onMounted(() => {
  void loadAdvertisements();
  if (!publicWeb.value) return;
  const options = { signal: pageLifetime.signal };
  window.addEventListener("focus", refreshRecentProjects, options);
  window.addEventListener("toonflow:projects-changed", refreshRecentProjects, options);
  document.addEventListener("visibilitychange", refreshRecentProjects, options);
});

onActivated(() => {
  pageActive.value = true;
  settingsOpener.value = openSettings;
});

onDeactivated(() => {
  pageActive.value = false;
  if (settingsOpener.value === openSettings) settingsOpener.value = undefined;
  if (router.currentRoute.value.path !== "/workspace") workspaceStore.projectLoading = false;
});

onUnmounted(() => pageLifetime.abort());
watch(() => creating.value || opening.value || sceneLoading.value, loading => {
  if (loading) {
    // 从项目列表直达场景时，页面和编辑器连续加载，沿用已经绘制的 Logo。
    if (!workspaceStore.projectLoadingVisible) workspaceStore.projectLoadingDrawn = false;
    workspaceStore.projectLoading = true;
  } else if (router.currentRoute.value.path !== "/workspace") {
    workspaceStore.projectLoading = false;
  }
}, { flush: "sync" });
async function loadAdvertisements() {
  // ACT: 默认读取后台配置；开发环境显式指定预览模式时才使用临时预览。
  const preview = router.currentRoute.value.query.advertisementPreview;
  if (import.meta.env.DEV && typeof preview === "string" && ["text", "image", "web", "carousel", "stack"].includes(preview)) {
    const now = Date.now();
    const previewSlides: { title: string; subtitle: string; color: string; actionType: HomeAdvertisement["actionType"]; actionTarget: string }[] = [
      { title: "探索创作灵感", subtitle: "从一个想法，开始你的下一个作品", color: "#273442", actionType: preview === "web" ? "web" : "path", actionTarget: preview === "web" ? "https://github.com/HBAI-Ltd/Toonflow-app" : "/home?section=explore" },
      { title: "搭建你的工作流", subtitle: "前往插件市场，发现更多创作工具", color: "#2c303b", actionType: "settings", actionTarget: "pluginMarket" },
      { title: "一起创造更多", subtitle: "在 GitHub 了解 Toonflow 的新进展", color: "#243734", actionType: "web", actionTarget: "https://github.com/HBAI-Ltd/Toonflow-app" },
    ];
    const sidebar = previewSlides.map((slide, index): HomeAdvertisement => ({
      title: slide.title,
      content: "",
      imageUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`
      <svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
        <defs><linearGradient id="background" x2="1" y2="1"><stop stop-color="${slide.color}"/><stop offset="1" stop-color="#13202f"/></linearGradient></defs>
        <rect width="640" height="360" fill="url(#background)"/>
        <circle cx="562" cy="60" r="150" fill="#409eff" opacity=".15"/>
        <path d="M330 235H400V160H485" fill="none" stroke="#6db5ff" stroke-width="4"/>
        <rect x="280" y="205" width="100" height="64" rx="12" fill="#337ecc"/>
        <rect x="450" y="125" width="110" height="70" rx="12" fill="#409eff"/>
        <circle cx="330" cy="237" r="12" fill="#fff" opacity=".85"/>
        <path d="m495 146 25 14-25 14z" fill="#fff"/>
        <g fill="#fff" font-family="Arial, Microsoft YaHei, sans-serif">
          <text x="40" y="58" font-size="17" letter-spacing="3" opacity=".7">TOONFLOW · PREVIEW</text>
          <text x="40" y="136" font-size="38" font-weight="bold">${slide.title}</text>
          <text x="40" y="177" font-size="19" opacity=".7">${slide.subtitle}</text>
          <text x="40" y="303" font-size="16" opacity=".6">侧栏轮播预览 · ${index + 1} / 3</text>
        </g>
      </svg>`)}`,
      buttonText: "",
      actionType: slide.actionType,
      actionTarget: slide.actionTarget,
      endsAt: null,
      updatedAt: now,
    }));
    const bannerImage = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`
      <svg xmlns="http://www.w3.org/2000/svg" width="1000" height="40" viewBox="0 0 1000 40">
        <rect width="1000" height="40" rx="4" fill="#23262b"/>
        <g fill="#d8dce3" font-family="Arial, Microsoft YaHei, sans-serif">
          <text x="12" y="25" font-size="14" font-weight="500">创作灵感，从这里开始</text>
          <text x="178" y="25" font-size="12" opacity=".65">探索更多工具，开始你的下一个作品</text>
        </g>
      </svg>`)}`;
    const banner: HomeAdvertisement = {
      title: "创作灵感，从这里开始",
      content: "探索 **节点与技能**，开始你的下一个作品。\n[创作灵感](/home?section=explore) · [插件市场](settings:pluginMarket) · [项目主页](https://github.com/HBAI-Ltd/Toonflow-app)",
      imageUrl: preview === "image" ? bannerImage : "",
      buttonText: "发现工具",
      actionType: "settings",
      actionTarget: "pluginMarket",
      endsAt: now + 2 * 86400000 + 3 * 3600000,
      updatedAt: now,
      appearance: { mode: preview === "image" ? "image" : "text", backgroundColor: "", backgroundEndColor: "", textColor: "", buttonColor: "", buttonTextColor: "" },
    };
    const banners = preview === "carousel" || preview === "stack"
      ? previewSlides.map((slide, index): HomeAdvertisement => ({ ...banner, title: slide.title, content: index === 0 ? banner.content : slide.subtitle, buttonText: "立即查看", actionType: slide.actionType, actionTarget: slide.actionTarget }))
      : [banner];
    advertisements.value = {
      banner: banners[0] ?? null,
      banners,
      bannerMode: preview === "stack" ? "stack" : "carousel",
      bannerInterval: 5,
      sidebar,
    };
    return;
  }
  // 多租户站点不展示 Toonflow 云端的活动内容，顶部横幅只用来显示管理员发布的公告。
  if (publicWeb.value) {
    const announcement = site.value.announcement;
    const banners: HomeAdvertisement[] = announcement ? [{
      title: translate("公告"), content: announcement, imageUrl: "", buttonText: "", actionType: "path", actionTarget: "", endsAt: null, updatedAt: 0,
    }] : [];
    advertisements.value = { banner: banners[0] ?? null, banners, bannerMode: "carousel", bannerInterval: 5, sidebar: [] };
    return;
  }
  try {
    const result = await http<HomeAdvertisements>({ method: "GET", url: "/api/channel/community/getAdvertisements", signal: pageLifetime.signal });
    if (!pageLifetime.signal.aborted) advertisements.value = result;
  } catch (error) {
    if (!pageLifetime.signal.aborted) console.warn("加载首页广告失败", error);
  }
}

async function activateAdvertisement(advertisement: HomeAdvertisement) {
  if (advertisement.actionType === "settings") {
    if (!settingsDialog.value?.openPanel(advertisement.actionTarget)) ElMessage.warning("当前设备不支持该设置项");
    return;
  }
  if (advertisement.actionType !== "path") return;
  const target = advertisement.actionTarget;
  if (!target.startsWith("/") || target.startsWith("//") || /[\\\u0000-\u0020]/.test(target)) return;
  const resolved = router.resolve(target);
  if (!resolved.matched.length) {
    ElMessage.warning("当前版本不支持该页面");
    return;
  }
  if (resolved.matched.some(route => ["/workspace", "/canvas"].includes(route.path)) && !workspaceStore.project?.directory) {
    ElMessage.info("请先打开一个项目");
    return;
  }
  try {
    await router.push(target);
    if (resolved.matched.some(route => route.path === "/home")) {
      const section = typeof resolved.query.section === "string" ? resolved.query.section : resolved.hash.slice(1);
      showSection(homeSections.value.some(item => item.id === section) ? section : "home");
    }
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "无法打开页面");
  }
}

function showSection(section: string) {
  const next = section === "explore" && !communityAvailable.value ? "home" : section;
  if (next === "explore") exploreVisited.value = true;
  if (next === "assets") assetsVisited.value = true;
  switchingSection.value = next !== activeSection.value;
  activeSection.value = next;
  pageScroll.value?.setScrollTop(0);
}

function openScene(directory: string) {
  if (!sceneNode.value) return;
  pendingScene.value = directory;
  showSection("trumanMap");
}

// 侧栏只按需加载列表。从项目列表直达具体场景时，等页面挂载后再交给编辑器打开。
watch([sceneActive, sceneNode], async ([active], _, onCleanup) => {
  if (!active) {
    pendingScene.value = "";
    return;
  }
  let cancelled = false;
  onCleanup(() => { cancelled = true; });
  if (!sceneComponent.value) {
    try {
      const page = await import("./pages/trumanMap/index.vue");
      if (cancelled) return;
      sceneComponent.value = page.default;
    } catch {
      if (cancelled) return;
      ElMessage.error("白模预演加载失败，请重试");
      showSection("home");
      return;
    }
  }
  if (pendingScene.value) {
    await nextTick();
    if (cancelled) return;
    scenePage.value?.openScene(pendingScene.value);
    pendingScene.value = "";
  }
});

async function enterWorkspace() {
  await waitForProjectLoading(pageLifetime.signal).catch(error => {
    if (!pageLifetime.signal.aborted) throw error;
  });
  if (pageLifetime.signal.aborted) return;
  await router.push("/workspace");
}

async function openProject(project: Pick<Project, "directory" | "name">) {
  if (creating.value || opening.value) return;
  opening.value = true;
  try {
    const directory = project.directory;
    try { await workspaceStore.openProject(directory); }
    catch (err) {
      if (!axios.isAxiosError(err) || err.response?.status !== 404) throw err;
      if (publicWeb.value) {
        refreshRecentProjects();
        ElMessage.warning("项目不存在或已无权访问，请刷新列表后重试。");
        return;
      }
      const reselect = await ElMessageBox.confirm(`项目“${project.name}”的文件夹不存在，是否重新选择文件夹？`, "工作目录不存在", {
        confirmButtonText: "重新选择", cancelButtonText: "取消", type: "warning",
      }).then(() => true, () => false);
      if (!reselect) return;
      const directory = await relocationPicker.value?.chooseDirectory();
      if (!directory) return;
      await workspaceStore.openProject(directory, project.directory);
    }
    await enterWorkspace();
  } catch (err) {
    ElMessage.error(axios.isAxiosError<{ message?: string }>(err)
      ? err.response?.data.message || "无法打开项目，请重试"
      : err instanceof Error ? err.message : "无法打开项目，请重试");
  } finally { opening.value = false; }
}

// 首页面板传入创作请求；项目面板不传，改为选择文件夹新建或打开。
// 多租户下不选文件夹：服务端在本人目录下建一个“未命名项目”（被占用时自动加编号），建好直接打开，之后在画布里改名。
async function createProject(request?: NonNullable<typeof workspaceStore.pendingAgentMessage>) {
  if (creating.value || opening.value) return;
  const path = publicWeb.value ? "" : request ? request.directory : await relocationPicker.value?.chooseDirectory() ?? "";
  if ((!publicWeb.value && !path) || creating.value || opening.value || pageLifetime.signal.aborted) return;
  creating.value = true;
  try {
    // 模型可能在输入期间被下架。先复核原选择，避免发送失败仍留下空项目。
    if (publicWeb.value && request) {
      const memberId = currentUser.value?.id;
      await refreshModelChoices(pageLifetime.signal);
      if (!pageActive.value || !memberId || memberId !== currentUser.value?.id) return;
      if (!findNodeModel(modelChoices.value, request.model)) return ElMessage.warning(missingModelHint.value);
    }
    const { directory, empty } = await useWorkspaceFiles(publicWeb.value ? (await createServerProject(translate("未命名项目"))).id : path).list();
    if (request && !empty) return ElMessage.warning("该文件夹不为空，请重新选择空文件夹；已有项目请使用“新建项目”入口或点击项目列表打开。");
    if (empty) await useWorkspaceFiles(directory).writeJson("画布1.json", { toonflowCanvas: true, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } }, true);
    await workspaceStore.openProject(directory);
    if (request && (request.prompt.trim() || request.attachments?.length)) {
      workspaceStore.pendingAgentMessage = { ...request, directory: workspaceStore.project!.directory };
    }
    await enterWorkspace();
  } catch (err) {
    ElMessage.error(axios.isAxiosError<{ message?: string }>(err)
      ? err.response?.data.message || "无法打开或创建项目，请重试"
      : err instanceof Error ? err.message : "无法打开或创建项目，请重试");
  } finally {
    creating.value = false;
  }
}
</script>

<style lang="scss" scoped>
.hasPanelExit {
  --panelBackDisplay: none;
  --panelBackInset: calc(66px * var(--controlZoom) / var(--uiZoom));
}

.panelExit {
  position: absolute;
  top: 15px;
  inset-inline-start: 15px;
  z-index: 5;
  zoom: calc(var(--controlZoom) / var(--uiZoom));
}

.home {
  --sidebarWidth: 240px;
  --sidebarZoom: 1;
  --sidebarMotion: 220ms;
  --sidebarFade: 140ms;
  position: relative;
  container: home / inline-size;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
  height: var(--appContentHeight);
  overflow: hidden;
  color: var(--themeHomeText, var(--el-text-color-primary));
  background: var(--themeHomeBackground, color-mix(in srgb, var(--el-bg-color) 96%, var(--el-text-color-primary)));

  // 手机首页的设置入口在侧栏底部。
  &.mobile { --sidebarZoom: calc(var(--controlZoom) / var(--uiZoom)); }

  .topPromotion { grid-column: 1 / -1; grid-row: 1; z-index: 1; }

  .pageBackground {
    position: absolute;
    inset: 0;
  }

  &.sidebarCollapsed {
    --sidebarWidth: 72px;

    .homeSidebar {
      .sidebarPromotion { display: none; }
      .sidebarHeader {
        .sidebarBrand {
          gap: 0;

          .brandName { max-width: 0; opacity: 0; }
        }

        .sidebarToggle { inset-inline-start: 9px; opacity: 0; }

        @container home (width > 900px) {
          &:hover, &:has(.sidebarToggle:focus-visible) {
            .sidebarLogo { opacity: 0; }
            .sidebarToggle { opacity: 1; }
          }

          // 触屏没有悬停，收起后直接显示展开按钮。
          @media (any-pointer: coarse) {
            .sidebarLogo { opacity: 0; }
            .sidebarToggle { opacity: 1; }
          }
        }
      }

      .sidebarItem {
        gap: 0;
        padding-inline: 14px;

        .sidebarText { max-width: 0; opacity: 0; }
      }
    }
  }

  .homeSidebar {
    --sidebarBlur: var(--themeSidebarBlur, calc(var(--sidebarWidth) * 0.05));
    zoom: var(--sidebarZoom);
    position: relative;
    grid-column: 1;
    grid-row: 2;
    min-height: 0;
    display: flex;
    flex: 0 0 var(--sidebarWidth);
    flex-direction: column;
    width: var(--sidebarWidth);
    padding: 20px 12px 16px;
    overflow-x: hidden;
    overflow-y: auto;
    border-inline-end: 1px solid var(--el-border-color-lighter);
    border-radius: var(--themeSidebarRadius, 0);
    background: var(--themeSidebarBackground, color-mix(in srgb, var(--el-bg-color-overlay) 54%, transparent));
    color: var(--themeSidebarText, inherit);
    -webkit-backdrop-filter: blur(var(--sidebarBlur));
    backdrop-filter: blur(var(--sidebarBlur));
    transition: flex-basis var(--sidebarMotion) ease, width var(--sidebarMotion) ease;

    .sidebarHeader {
      position: relative;
      display: flex;
      align-items: center;
      flex-shrink: 0;
      height: 30px;
      gap: 8px;
      margin-bottom: 24px;
      padding: 0 8px;

      .sidebarBrand {
        display: flex;
        align-items: center;
        min-width: 0;
        gap: 9px;
        overflow: hidden;
        transition: gap var(--sidebarMotion) ease;

        .sidebarLogo {
          flex-shrink: 0;
          width: 30px;
          height: 30px;
          object-fit: contain;
          transition: opacity var(--sidebarFade) ease;

          .dark &:not(.customLogo) { filter: invert(1); }
        }

        .brandName {
          max-width: 150px;
          overflow: hidden;
          text-overflow: ellipsis;
          font-size: 20px;
          font-weight: 600;
          letter-spacing: -0.5px;
          white-space: nowrap;
          transition: max-width var(--sidebarMotion) ease, opacity var(--sidebarFade) ease;
        }
      }

      .sidebarToggle {
        position: absolute;
        top: 1px;
        inset-inline-start: calc(100% - 32px);
        display: grid;
        flex-shrink: 0;
        place-items: center;
        width: 28px;
        height: 28px;
        padding: 0;
        border: 0;
        border-radius: var(--themeSidebarRadius, var(--ui-radius));
        background: transparent;
        color: var(--themeSidebarText, var(--el-text-color-secondary));
        cursor: pointer;
        transition: inset-inline-start var(--sidebarMotion) ease, opacity var(--sidebarFade) ease;

        &:hover { background: var(--themeSidebarHover, var(--el-fill-color)); color: var(--themeSidebarText, var(--el-text-color-primary)); }
        &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
        &:dir(rtl) svg { transform: scaleX(-1); }
      }
    }

    .sidebarItem {
      display: flex;
      align-items: center;
      flex-shrink: 0;
      min-height: 42px;
      width: 100%;
      gap: 10px;
      padding: 10px 12px;
      border: 0;
      border-radius: var(--themeSidebarRadius, var(--ui-radius));
      background: transparent;
      color: var(--themeSidebarText, var(--el-text-color-regular));
      font: inherit;
      font-size: 14px;
      line-height: 1.5;
      text-align: start;
      text-decoration: none;
      cursor: pointer;
      transition: gap var(--sidebarMotion) ease, padding var(--sidebarMotion) ease;

      > svg { flex-shrink: 0; }
      .sidebarText {
        min-width: 0;
        max-width: 180px;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        transition: max-width var(--sidebarMotion) ease, opacity var(--sidebarFade) ease;
      }

      &:hover:not(:disabled) { background: var(--themeSidebarHover, var(--el-fill-color)); color: var(--themeSidebarText, var(--el-text-color-primary)); }
      &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
      &:disabled { cursor: wait; opacity: 0.6; }
      &.active {
        background: var(--themeSidebarActive, var(--el-fill-color-darker));
        color: var(--themeSidebarActiveText, var(--themeSidebarText, var(--el-text-color-primary)));
        font-weight: 500;
      }
    }

    .sidebarNav, .sidebarGroup, .sidebarFooter { display: flex; flex-direction: column; gap: 4px; }
    .sidebarNav {
      @media (prefers-reduced-motion: no-preference) {
        &.switchingSection .sidebarItem.active > svg { animation: iconPop 180ms ease-out; }
      }

      .sidebarGroupTitle {
        justify-content: center;
        margin-block-start: 12px;
        min-height: 30px;
        padding: 6px 10px;
        color: var(--themeSidebarText, var(--el-text-color-secondary));
        font-size: 12px;
        font-weight: 500;

        .sidebarText { flex: 1; }
        .groupChevron { transition: transform var(--sidebarFade) ease; }
        &[aria-expanded="false"] .groupChevron { transform: rotate(-90deg); }
        &:dir(rtl)[aria-expanded="false"] .groupChevron { transform: rotate(90deg); }

        @media (any-pointer: coarse) { min-height: 44px; }
      }
      .menuExtension {
        min-width: 0;
        overflow-wrap: anywhere;
        &[inert] { opacity: 0.6; }
      }
    }
    .sidebarFooter {
      margin-top: auto;
      padding-top: 24px;

      :deep(.accountTrigger) {
        color: var(--themeSidebarText, var(--el-text-color-primary));
        border-radius: var(--themeSidebarRadius, var(--ui-radius));
        &:hover { background: var(--themeSidebarHover, var(--el-fill-color-light)); }
      }
    }

    @media (prefers-reduced-motion: reduce) {
      --sidebarMotion: 0ms;
      --sidebarFade: 0ms;
    }
  }

  .pageScroll {
    grid-column: 2;
    grid-row: 2;
    position: relative;
    flex: 1;
    min-width: 0;
    height: 100%;

    :deep(.el-scrollbar__view) { min-height: 100%; }

    .pageBody {
      position: relative;
      min-height: 100%;

      .pageContent {
        padding: 24px clamp(20px, 4cqw, 56px) 56px;

        .marketPage {
          max-width: 1280px;
          margin-inline: auto;

          h2 { margin: 0 0 16px; font-size: 22px; font-weight: 600; line-height: 1.5; }
          :deep(.marketToolbar) { position: static; background: transparent; }
          :deep(.ffmpegPanel .advancedSettings) {
            --el-collapse-header-bg-color: transparent;
            --el-collapse-content-bg-color: transparent;
          }
        }
      }
    }
  }

  .assetsPanel {
    position: relative;
    grid-column: 2;
    grid-row: 2;
    padding: 24px clamp(20px, 4cqw, 56px);
  }

  @container home (max-width: 900px) {
    .homeSidebar {
      --sidebarWidth: 72px;
      .sidebarPromotion { display: none; }
      .sidebarHeader {
        .sidebarBrand {
          gap: 0;

          .brandName { max-width: 0; opacity: 0; }
        }

        .sidebarToggle { display: none; }
      }

      .sidebarItem {
        gap: 0;
        padding-inline: 14px;

        .sidebarText { max-width: 0; opacity: 0; }
      }
    }
  }

  @container home (max-width: 560px) {
    .pageScroll .pageBody .pageContent { padding: 24px 16px 40px; }
    .assetsPanel { padding: 16px; }
    .homeSidebar .sidebarItem { min-height: 44px; }
  }
}
</style>
