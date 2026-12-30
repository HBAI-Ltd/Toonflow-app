<template>
  <titleBar ref="bar" :platform="platform" @menu="openMenu">
    <img class="appLogo" :class="{ customLogo }" :src="brandLogo" alt="" />
    <span class="appTitle">{{ brandName }}</span>
    <nav v-if="titleTabs.length" ref="tabsElement" class="projectTabs" aria-label="已打开的项目">
      <button type="button" class="actionButton iconButton homeButton" :class="{ active: homeActive }" :aria-current="homeActive ? 'page' : undefined" aria-label="首页" title="首页" @click="openHome">
        <icon-home :size="16" aria-hidden="true" />
      </button>
      <div v-for="tab in titleTabs" :key="tab.key" class="projectTab"
        :class="{ active: tab.key === activeKey, overflowed: overflowKeys.has(tab.key), menuOpen: menuVisible && tab.project && menuProject?.directory === tab.project.directory }"
        @mousedown.middle.stop.prevent="closeTab(tab)" @auxclick.middle.stop.prevent
        @contextmenu.stop="tab.project && renaming?.directory !== tab.project.directory && openMenu($event, tab.project)">
        <label v-if="tab.project && renaming?.directory === tab.project.directory" class="tabOpen" @mousedown.middle.stop @auxclick.middle.stop>
          <component :is="tab.icon" class="tabIcon" aria-hidden="true" />
          <span class="tabName renameField" :data-name="renaming.name">
            <input ref="renameInput" v-model="renaming.name" aria-label="项目名称" @keydown.stop @keydown.enter="saveRename" @keydown.esc.prevent="renaming = undefined" @blur="saveRename" />
          </span>
        </label>
        <button v-else type="button" class="tabOpen" :aria-current="tab.key === activeKey ? 'page' : undefined" :title="tab.name" @click="openTab(tab)">
          <span v-if="tab.project?.shared" class="sharedLabel" title="团队共享，修改将保存到原项目">共享</span>
          <component v-else :is="tab.icon" class="tabIcon" aria-hidden="true" />
          <span class="tabName">{{ tab.name }}</span>
        </button>
        <button v-if="tab.project && !tab.project.shared && renaming?.directory !== tab.project.directory" type="button" class="tabMenu" :aria-label="`更多 ${tab.name}`" title="更多" aria-haspopup="menu" @click="openMenu($event, tab.project)">
          <icon-dots :size="14" aria-hidden="true" />
        </button>
        <button type="button" class="tabClose" :aria-label="`关闭 ${tab.name}`" :title="`关闭 ${tab.name}`" @click="closeTab(tab)">
          <icon-x :size="12" aria-hidden="true" />
        </button>
      </div>
      <el-dropdown v-if="overflowTabs.length" class="tabMore" placement="bottom-end" @command="openTab">
        <button type="button" class="actionButton iconButton" aria-label="其余已打开的项目">
          <icon-dots :size="16" aria-hidden="true" />
        </button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item v-for="tab in overflowTabs" :key="tab.key" :command="tab" :icon="tab.icon">
              <span class="moreName" :title="tab.name">{{ tab.name }}</span>
            </el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
    </nav>
    <template #actions>
      <el-popover v-if="!publicWeb" trigger="click" placement="bottom-end" title="微信扫码加群或洽谈商务合作" :width="236">
        <template #reference>
          <button type="button" class="actionButton">加入交流群</button>
        </template>
        <q-r-code :value="communityUrl" :size="208" type="svg" color="#000000" bgColor="#ffffff" borderless role="img" aria-label="Toonflow 微信交流群与商务合作二维码" />
      </el-popover>
      <providerBalances />
      <button type="button" class="actionButton iconButton" aria-label="按键指南" title="按键指南" aria-haspopup="dialog" @click="guideVisible = true">
        <icon-keyboard :size="18" aria-hidden="true" />
      </button>
      <shortcutGuide v-model="guideVisible" />
      <button v-if="settingsOpener" type="button" class="actionButton iconButton" :aria-label="hasDesktopUpdate ? '设置，有新版本可用' : '设置'" title="设置" @click="settingsOpener?.()">
        <el-badge isDot :hidden="!hasDesktopUpdate">
          <icon-settings :size="18" aria-hidden="true" />
        </el-badge>
      </button>
      <el-dropdown ref="titleMenu" class="titleMenu" trigger="contextmenu" virtualTriggering :virtualRef="menuAnchor" placement="bottom-start" :showArrow="false" @command="handleMenuCommand" @visibleChange="(visible: boolean) => menuVisible = visible">
        <template #dropdown>
          <el-dropdown-menu>
            <template v-if="menuProject">
              <el-dropdown-item command="rename">重命名</el-dropdown-item>
              <el-dropdown-item v-if="canRevealWorkspaceFiles" command="reveal">打开项目文件夹</el-dropdown-item>
            </template>
            <el-dropdown-item v-else command="toggleMaximize">{{ bar?.state.maximized ? "向下还原" : "最大化" }}</el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
    </template>
  </titleBar>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch, type Component } from "vue";
import { useRoute, useRouter } from "vue-router";
import axios from "axios";
import { ElMessage, type DropdownInstance } from "element-plus";
import { QRCode } from "tdesign-vue-next";
import { IconDots, IconHome, IconKeyboard, IconPuzzle, IconSettings, IconUsers, IconVector, IconX } from "@tabler/icons-vue";
import titleBar from "@toonflow/title-bar/titleBar";
import { brandLogo, brandName, customLogo, publicWeb } from "@/stores/multiTenant";
import { hasDesktopUpdate } from "@/stores/desktopUpdate";
import { settingsOpener } from "@/stores/settings";
import shortcutGuide from "@/components/shortcutGuide.vue";
import providerBalances from "@/components/providerBalances.vue";
import { useWorkspaceStore, type Project } from "@/stores/workspace";
import { panelTabs, usePanelTabs, type PanelTab } from "@/stores/panelWorkspaces";
import { titleBarHeight } from "@/lib/platform";
import useWorkspaceFiles, { canRevealWorkspaceFiles } from "@/lib/workspaceFiles";

defineProps<{ platform: "windows" | "mac" | "browser" }>();

// 交流群是 Toonflow 官方的；多租户站点有自己的名称与标识，标题栏不显示这个入口。
const communityUrl = "https://work.weixin.qq.com/u/vc66e4c7f8432af0d8?v=5.0.13.84802&bb=c03c3ad130";
const workspaceStore = useWorkspaceStore();
const route = useRoute();
const router = useRouter();
const guideVisible = ref(false);
type TitleTab = { key: string; name: string; icon: Component } & ({ project: Project; panel?: never } | { project?: never; panel: PanelTab });
const { activePanelTab, showPanelTab, closePanelTab } = usePanelTabs();
const titleTabs = computed<TitleTab[]>(() => [
  ...workspaceStore.openedProjects.map(project => ({ key: "project:" + project.directory, name: project.name, icon: project.shared ? IconUsers : IconVector, project })),
  ...panelTabs.value.map(panel => ({ key: panel.key, name: panel.title, icon: panel.icon ?? IconPuzzle, panel })),
]);
const homeActive = computed(() => route.path === "/home" && !activePanelTab.value);
const activeDirectory = computed(() => route.path === "/workspace" ? workspaceStore.project?.directory : undefined);
const activeKey = computed(() => activeDirectory.value ? "project:" + activeDirectory.value : activePanelTab.value?.key);
let closing = false;

// 标签放不下时，只显示放得下的前几个和当前项目，其余收进末尾的“…”菜单。
const tabsElement = ref<HTMLElement>();
const overflowKeys = ref(new Set<string>());
const overflowTabs = computed(() => titleTabs.value.filter(tab => overflowKeys.value.has(tab.key)));

function layoutTabs() {
  const nav = tabsElement.value;
  const leading = nav?.parentElement;
  const items = titleTabs.value;
  const home = nav?.querySelector(".homeButton");
  const tabs = Array.from(nav?.querySelectorAll<HTMLElement>(".projectTab") ?? []);
  // 列表刚变、标签还没渲染出来时先不算，渲染后会再算一次。
  if (!nav || !leading || !home || tabs.length !== items.length) return;
  const gap = parseFloat(getComputedStyle(nav).columnGap) || 0;
  const widths = tabs.map(tab => tab.getBoundingClientRect().width);
  // 标签排在首页按钮后面，可用宽度从它右边算到标题栏左半区的右边界；收起的标签不占位，不能用标签栏自己的宽度。
  const available = leading.getBoundingClientRect().right - home.getBoundingClientRect().right - gap;
  const hidden = new Set<string>();
  if (widths.reduce((sum, width) => sum + width, 0) + gap * (widths.length - 1) > available) {
    // “…”按钮宽 28px，和标签之间还有一个间距。
    const limit = available - 28 - gap;
    const activeIndex = items.findIndex(tab => tab.key === activeKey.value);
    let used = activeIndex < 0 ? -gap : widths[activeIndex]!;
    let full = false;
    items.forEach((tab, index) => {
      if (index === activeIndex) return;
      if (!full && used + gap + widths[index]! <= limit) used += gap + widths[index]!;
      else {
        // 从第一个放不下的开始全部收起，保持标签顺序，不挑后面更短的来填空。
        full = true;
        hidden.add(tab.key);
      }
    });
  }
  const current = overflowKeys.value;
  if (hidden.size !== current.size || [...hidden].some(key => !current.has(key))) overflowKeys.value = hidden;
}

// 窗口或右侧按钮区变宽变窄时，左半区的宽度跟着变。
const tabsObserver = new ResizeObserver(layoutTabs);
watch(tabsElement, element => {
  tabsObserver.disconnect();
  if (element?.parentElement) tabsObserver.observe(element.parentElement);
});
watch([titleTabs, activeKey, brandName], layoutTabs, { flush: "post" });
onBeforeUnmount(() => tabsObserver.disconnect());

// 打开的项目都常驻在后台，切换只换显示的工作区，不重新加载，也不需要先保存。
async function openTab(tab: TitleTab) {
  if (tab.panel) return showPanelTab(tab.panel);
  workspaceStore.project = tab.project;
  await router.push("/workspace");
}

async function closeTab(tab: TitleTab) {
  if (tab.panel) return closePanelTab(tab.panel);
  if (closing) return;
  // 先保存该项目，再卸载它的工作区；不删除项目文件，也不移出首页的项目列表。
  const { project } = tab;
  closing = true;
  try {
    const leave = workspaceStore.leaveChecks.get(project.directory);
    if (leave && !await leave()) return;
    if (project.directory === workspaceStore.project?.directory) {
      // 关闭当前项目：切到右侧标签，没有则左侧；都没有时在工作区里回首页。
      const index = workspaceStore.openedProjects.findIndex(item => item.directory === project.directory);
      const next = workspaceStore.openedProjects[index + 1] ?? workspaceStore.openedProjects[index - 1];
      if (next) workspaceStore.project = next;
      else if (activeDirectory.value && await router.push("/home")) return;
      // 先把切过去的页面画出来再卸载：节点多的画布卸载要几十上百毫秒，和切换挤在同一帧会卡一下。这一帧里又点回了它就不关了。
      if (!document.hidden) await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve)));
      if (activeDirectory.value === project.directory) return;
    }
    workspaceStore.closeProject(project.directory);
  } finally {
    closing = false;
  }
}

// 回首页不关闭项目：工作区的路由守卫先保存，已打开的项目继续常驻，标签保留。
// 和关闭标签共用一个进行中标记，两者都会触发离开前的保存，不能同时进行。
async function openHome() {
  if (closing) return;
  closing = true;
  try {
    await router.push("/home");
  } finally {
    closing = false;
  }
}

// 标签菜单里的“重命名”就地改项目名：回车或点到别处保存，Esc 取消。
const renaming = ref<{ directory: string; name: string }>();
const renameInput = ref<HTMLInputElement[]>();

async function startRename(project: Project) {
  renaming.value = { directory: project.directory, name: project.name };
  await nextTick();
  renameInput.value?.[0]?.focus();
  renameInput.value?.[0]?.select();
}

function saveRename(event: Event) {
  // 输入法选字时按的回车不算保存。
  if (event instanceof KeyboardEvent && event.isComposing) return;
  const target = renaming.value;
  if (!target) return;
  renaming.value = undefined;
  workspaceStore.renameProject(target.directory, target.name);
}

// 标题栏的菜单：在项目标签上右键或点标签悬浮时出现的“…”，是这个项目的菜单；右键空白处是窗口菜单。
const bar = ref<InstanceType<typeof titleBar>>();
const titleMenu = ref<DropdownInstance>();
const menuAnchor = shallowRef({ getBoundingClientRect: () => new DOMRect() });
const menuProject = ref<Project>();
const menuVisible = ref(false);

function openMenu(event: MouseEvent, project?: Project) {
  event.preventDefault();
  titleMenu.value?.handleClose();
  if (project?.shared) return;
  menuProject.value = project;
  // 标题栏盖在所有弹层之上：右键时菜单横向跟着鼠标、纵向从标题栏下沿弹出，才不会被标题栏挡住；点按钮时从按钮下方弹出。
  const rect = event.type === "contextmenu" ? new DOMRect(event.clientX, event.clientY, 0, titleBarHeight() - event.clientY)
    : (event.currentTarget as HTMLElement).getBoundingClientRect();
  menuAnchor.value = { getBoundingClientRect: () => rect };
  void nextTick(() => titleMenu.value?.handleOpen());
}

function handleMenuCommand(command: "rename" | "reveal" | "toggleMaximize") {
  titleMenu.value?.handleClose();
  const project = menuProject.value;
  if (command === "toggleMaximize") bar.value?.send(command);
  else if (!project) return;
  else if (command === "rename") void startRename(project);
  else useWorkspaceFiles(project.directory).reveal("", true).catch((error: unknown) => {
    ElMessage.error(axios.isAxiosError<{ message?: string }>(error) && error.response?.data?.message || (error as Error).message);
  });
}
</script>

<style scoped lang="scss">
.appLogo {
  flex: none;
  width: 20px;
  height: 20px;
  object-fit: contain;

  .dark &:not(.customLogo) { filter: invert(1); }
}

.appTitle {
  flex: none;
  max-width: 160px;
  overflow: hidden;
  font-size: 14px;
  font-weight: 600;
  color: var(--el-text-color-primary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.projectTabs {
  position: relative;
  display: flex;
  align-items: center;
  min-width: 0;
  // 分隔线两侧留白相等：左侧加上父级 8px 的间距是 12px，右侧到首页按钮也是 12px。
  margin-left: 4px;
  padding-left: 12px;
  gap: 4px;
  overflow: hidden;
  border-left: 1px solid var(--el-border-color-lighter);

  // 弹窗开着时不能回首页，也不能切换或关闭标签：工作区常驻后，挂到 body 的弹窗不随后台项目隐藏，切走会留在别的项目上。
  // ACT: 借 Element Plus 打开模态弹窗时给 body 加的锁定滚动类名判断；关掉 lockScroll 的弹窗拦不住，届时改为按弹窗状态判断。
  .el-popup-parent--hidden & { pointer-events: none; }

  .projectTab {
    display: flex;
    flex: none;
    align-items: center;
    max-width: 200px;
    height: 28px;
    padding-right: 4px;
    color: var(--el-text-color-regular);
    border-radius: var(--el-border-radius-base);
    -webkit-app-region: no-drag;

    &:hover { background: var(--el-fill-color-light); }

    &.active {
      color: var(--el-text-color-primary);
      background: var(--el-fill-color);
    }

    // 放不下的标签移出排版，但保留在页面里：窗口变宽时要量它的宽度，才知道能不能放回来。
    // 宽度固定按内容算，不随标签栏变窄而缩小，量出来的才是它放回去后的真实宽度。
    &.overflowed {
      position: absolute;
      top: 0;
      left: 0;
      width: max-content;
      visibility: hidden;
      pointer-events: none;
    }

    button {
      display: flex;
      align-items: center;
      padding: 0;
      color: inherit;
      background: transparent;
      border: none;
      cursor: pointer;
    }

    .tabOpen {
      // 改名时这里是 label，没有上面按钮的排版，所以自己写。
      display: flex;
      align-items: center;
      min-width: 0;
      height: 100%;
      padding: 0 6px 0 10px;
      gap: 6px;
      // 按钮默认用系统字体，改名的输入框用页面字体；统一成页面字体，进出改名时文字不跳。
      font-family: inherit;
      font-size: 13px;

      .tabIcon {
        flex: none;
        width: 14px;
        height: 14px;
      }

      .sharedLabel {
        flex: none;
        padding-inline: 4px;
        border-radius: var(--el-border-radius-small);
        color: var(--el-color-primary);
        background: var(--el-color-primary-light-9);
        font-size: 11px;
        line-height: 18px;
      }

      .tabName {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      // 改名的输入框盖在名字的位置上：用同样的文字撑出宽度，标签跟着输入变宽变窄。
      .renameField {
        position: relative;
        min-width: 2em;
        border-radius: 2px;
        outline: 1px solid var(--el-color-primary);
        outline-offset: 2px;

        // 末尾的零宽空格保证名字删空时仍有一行的高度。
        &::after {
          content: attr(data-name) "\200b";
          white-space: pre;
          visibility: hidden;
        }

        input {
          position: absolute;
          inset: 0;
          width: 100%;
          padding: 0;
          color: inherit;
          font: inherit;
          background: transparent;
          border: none;
          outline: none;
        }
      }
    }

    .tabMenu,
    .tabClose {
      flex: none;
      justify-content: center;
      width: 18px;
      height: 18px;
      color: var(--el-text-color-secondary);
      border-radius: var(--el-border-radius-small);

      &:hover {
        color: var(--el-text-color-primary);
        background: var(--el-fill-color-dark);
      }
    }

    // “…”平时隐藏但占着位置，悬浮、键盘聚焦或它的菜单开着时出现，标签宽度不跟着变；没有悬浮的设备一直显示。
    .tabMenu {
      margin-right: 2px;
      opacity: 0;

      @media (hover: none) { opacity: 1; }
    }

    &:hover,
    &:focus-within,
    &.menuOpen {
      .tabMenu { opacity: 1; }
    }
  }

  .tabMore {
    flex: none;
  }
}

// 菜单挂到 body，不在标签栏里面，所以单独写。
.moreName {
  display: block;
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.actionButton {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 28px;
  padding: 0 10px;
  color: var(--el-text-color-regular);
  font-size: 13px;
  background: transparent;
  border: none;
  border-radius: var(--el-border-radius-base);
  cursor: pointer;

  &:hover {
    color: var(--el-text-color-primary);
    background: var(--el-fill-color-light);
  }

  &.iconButton {
    width: 28px;
    padding: 0;

    // 徽标默认是行内块，图标下方会留出文字基线的空隙，导致图标比旁边的按钮高。
    .el-badge { display: flex; }
  }
}

// 回首页的按钮排在项目标签前面，平时就带底色；在首页时和当前项目的标签一样高亮。
.homeButton {
  flex: none;
  background: var(--el-fill-color-light);

  &:hover,
  &.active {
    color: var(--el-text-color-primary);
    background: var(--el-fill-color);
  }
}

// 菜单按鼠标或按钮的位置弹出，自身不占标题栏的位置。
.titleMenu {
  position: absolute;
}
</style>
