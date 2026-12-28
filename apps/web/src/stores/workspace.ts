import { defineStore } from "pinia";
import { computed, inject, markRaw, provide, ref, shallowRef, toRef, type InjectionKey, type Ref } from "vue";
import axios from "axios";
import { ElMessage } from "element-plus";
import { t, translate } from "@toonflow/i18n/vue";
import { showActionMessage } from "@/lib/actionMessage";
import { singleHtml } from "@toonflow2/webHook/features";
import type { AgentAttachment } from "@/components/agent/types";
import { listProjects, renameProject as renameServerProject } from "@/lib/workspaceProjects";
import { currentUser, publicWeb } from "@/stores/multiTenant";
import { registerStoreMerge, settings, stableText } from "@/stores/settings";

export type Project = {
  directory: string;
  name: string;
  lastOpenedAt: number;
  shared?: boolean;
};

// 两个窗口（或连同一服务的两个客户端）都改过最近列表时三方合并：各自新加的都留下，各自移除的都去掉，两边都有的取最近打开的那条
// （改过名的用改过的名字），按最近打开排序。
function mergeProjects(latest: unknown, local: unknown, synced: unknown) {
  const list = (value: unknown) => Array.isArray(value) ? value as Project[] : [];
  const [latestList, localList, syncedList] = [list(latest), list(local), list(synced)];
  const baseNames = new Map(syncedList.map(item => [item.directory, item.name]));
  const merged = new Map<string, Project>();
  for (const item of [...localList, ...latestList]) {
    const kept = localList.some(other => other.directory === item.directory) && latestList.some(other => other.directory === item.directory);
    if (baseNames.has(item.directory) && !kept) continue;
    const current = merged.get(item.directory);
    if (!current) { merged.set(item.directory, item); continue; }
    const newer = item.lastOpenedAt > current.lastOpenedAt ? item : current;
    const renamed = [current, item].find(entry => entry.name !== baseNames.get(entry.directory));
    merged.set(item.directory, { ...newer, name: renamed?.name ?? newer.name });
  }
  return [...merged.values()].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
}
type SavedWorkspace = { project?: Project | null; projectList?: unknown; sceneList?: unknown };

// 单文件版刷新后目录句柄可能失效，项目和场景只保留在当前页面内。
// 当前打开的项目是各窗口自己的，合并时保留本窗口的。
if (!singleHtml) registerStoreMerge("toonflow.projectList", (latest, local, synced) => {
  const [latestValue, localValue, syncedValue] = [latest, local, synced].map(value => (value ?? {}) as SavedWorkspace);
  return {
    ...latestValue, ...localValue,
    projectList: mergeProjects(latestValue.projectList, localValue.projectList, syncedValue.projectList),
    sceneList: mergeProjects(latestValue.sceneList, localValue.sceneList, syncedValue.sceneList),
  };
});

export const useWorkspaceStore = defineStore("workspace", () => {
  const project = ref<Project | null>(null);
  const projectList = ref<Project[]>([]);
  const projectLoading = ref(false);
  const projectLoadingDrawn = ref(false);
  const projectLoadingVisible = ref(false);
  const pendingAgentMessage = ref<{ directory: string; prompt: string; attachments?: AgentAttachment[]; model: string; reasoningEffort: string } | null>(null);
  // 白模预演打开过的场景文件夹，与普通项目列表分开；最近打开的排在最前。
  const sceneList = ref<Project[]>([]);
  // 本次运行打开的项目，各自常驻一个工作区，标题栏按打开顺序显示为标签；不持久化，重启后从空开始。
  const openedProjects = ref<Project[]>([]);
  // 各项目工作区登记的离开检查（保存未完成的修改），按目录查找，关闭标签前调用。
  const leaveChecks = markRaw(new Map<string, () => Promise<boolean>>());

  // 本人清单只用于展示，不能用一次后台查询覆盖跨设备的偏好或关闭未保存的工作区。
  const owned = shallowRef<{ userId: string; names: Map<string, string> }>();
  function available(list: Project[]) {
    if (!publicWeb.value) return list;
    const owner = owned.value;
    if (!owner || owner.userId !== currentUser.value?.id) return [];
    return list.flatMap(item => {
      const name = owner.names.get(item.directory);
      return name ? [{ ...item, name }] : [];
    });
  }
  const recentProjects = computed(() => [...available(projectList.value)].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt));
  const recentScenes = computed(() => available(sceneList.value));
  let listing: AbortController | undefined;
  async function refreshRecentProjects() {
    const userId = currentUser.value?.id;
    if (!publicWeb.value || !userId) return;
    listing?.abort();
    listing = new AbortController();
    const { signal } = listing;
    try {
      const projects = await listProjects(signal);
      if (signal.aborted || currentUser.value?.id !== userId) return;
      owned.value = { userId, names: new Map(projects.map(item => [item.id, item.name])) };
    } catch (cause) {
      if (!signal.aborted) console.warn("读取本人项目列表失败", cause);
    }
  }

  // 同一账号的别的窗口改过最近项目或场景列表、本窗口读回设置后（stores/settings.ts 的 toonflow:settings-synced）同步列表，
  // 否则本窗口下次打开项目会把旧列表整份写回、挤掉别的窗口新加的项目。当前打开的项目是各窗口自己的，不跟着换。
  if (!singleHtml) window.addEventListener("toonflow:settings-synced", () => {
    const stores = settings.value.stores as Record<string, { projectList?: Project[]; sceneList?: Project[] } | undefined> | undefined;
    const saved = stores?.["toonflow.projectList"];
    if (!saved) return;
    // 复制一份，避免列表项与设置对象共用（改名会就地改列表项）。
    if (Array.isArray(saved.projectList) && stableText(saved.projectList) !== stableText(projectList.value)) projectList.value = JSON.parse(JSON.stringify(saved.projectList));
    if (Array.isArray(saved.sceneList) && stableText(saved.sceneList) !== stableText(sceneList.value)) sceneList.value = JSON.parse(JSON.stringify(saved.sceneList));
  });

  // directory 须为服务端规范化后的目录，避免同一文件夹不同写法重复入列。
  function addScene(directory: string, projectName?: string) {
    const existing = !publicWeb.value ? sceneList.value.find(item => item.directory === directory) : undefined;
    const name = existing?.name || projectName || directory.split(/[\\/]/).filter(Boolean).at(-1) || directory;
    sceneList.value = [{ directory, name, lastOpenedAt: Date.now() }, ...sceneList.value.filter(item => item.directory !== directory)];
    if (publicWeb.value && !owned.value?.names.has(directory)) void refreshRecentProjects();
  }

  function renameScene(path: string, name: string) {
    const target = sceneList.value.find(item => item.directory === path);
    if (target && name.trim()) target.name = name.trim();
  }

  // 只从列表移除，不删除场景文件夹。
  function removeScene(path: string) {
    sceneList.value = sceneList.value.filter(item => item.directory !== path);
  }

  async function checkProject(path: string, signal?: AbortSignal) {
    const { data } = await axios.get<{ code: number; data?: { directory: string; name?: string; shared?: boolean }; message?: string }>("/api/workspaces/check", {
      params: { directory: path }, headers: { "x-toonflow-workspace": "1" }, signal,
    });
    signal?.throwIfAborted();
    if (data.code !== 200 || !data.data?.directory) throw new Error(data.message || "工作目录校验失败");
    return data.data;
  }

  async function addProject(path: string, name?: string, signal?: AbortSignal, previousDirectory = path) {
    const checked = await checkProject(path, signal);
    const checkedDirectory = checked.directory;
    // 共享项目只从独立模块进入，不写入本人的项目列表。
    if (checked.shared) return { directory: checkedDirectory, name: checked.name || checkedDirectory, shared: true, lastOpenedAt: Date.now() };
    const existing = !publicWeb.value ? projectList.value.find(project => project.directory === previousDirectory)
      ?? projectList.value.find(project => project.directory === checkedDirectory) : undefined;
    // 多租户下目录是项目编号，服务端同时返回登记的项目名称。
    const added = { directory: checkedDirectory, name: name?.trim() || existing?.name || checked.name || checkedDirectory.split(/[\\/]/).filter(Boolean).at(-1) || checkedDirectory, lastOpenedAt: Date.now() };
    projectList.value = [
      added,
      ...projectList.value.filter(item => item.directory !== previousDirectory && item.directory !== checkedDirectory),
    ];
    return added;
  }

  async function openProject(path: string, previousDirectory = path, signal?: AbortSignal) {
    const opened = project.value = await addProject(path, undefined, signal, previousDirectory);
    pendingAgentMessage.value = null;
    // 已有标签原位更新，重新选择文件夹时替换旧目录的标签；新项目追加到末尾。
    const index = openedProjects.value.findIndex(item => item.directory === previousDirectory || item.directory === opened.directory);
    const rest = openedProjects.value.filter(item => item.directory !== previousDirectory && item.directory !== opened.directory);
    rest.splice(index < 0 ? rest.length : index, 0, opened);
    openedProjects.value = rest;
  }

  // 多租户下项目名就是服务端的文件夹名：先让服务端改名（连文件夹一起改），成功后才改本地显示；失败时提示原因，名称不变。返回是否改成。
  async function renameProject(path: string, name: string) {
    const value = name.trim();
    const target = projectList.value.find(item => item.directory === path) ?? openedProjects.value.find(item => item.directory === path);
    if (!value || value === (publicWeb.value ? owned.value?.names.get(path) : target?.name)) return false;
    if (publicWeb.value) {
      // 与服务端的规则（projectNameSchema）一致：项目名就是文件夹名。服务端的参数校验只回“参数错误”，所以具体原因在这里先说清。
      if (/[\u0000-\u001f\u007f\\/:*?"<>|]/.test(value) || value.endsWith(".") || value.length > 80) {
        ElMessage.error(translate("项目名称最多 80 个字符，不能包含 \\ / : * ? \" < > |，也不能以点结尾"));
        return false;
      }
      if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(value)) {
        ElMessage.error(translate("项目名称不能使用 CON、NUL、COM1、LPT1 这类系统保留的名称"));
        return false;
      }
      try { await renameServerProject(path, value); }
      catch (error) {
        ElMessage.error(axios.isAxiosError<{ message?: string }>(error) && error.response?.data?.message || translate("重命名失败，请重试"));
        return false;
      }
      renameScene(path, value);
      void refreshRecentProjects();
    }
    if (!target) return true;
    target.name = value;
    if (project.value?.directory === path) project.value = target;
    openedProjects.value = openedProjects.value.map(item => item.directory === path ? target : item);
    return true;
  }

  // 关闭标签会卸载该项目的工作区，不删除项目文件，也不移出项目列表。
  function closeProject(path: string) {
    openedProjects.value = openedProjects.value.filter(item => item.directory !== path);
  }

  // 最近记录和后台标签各自独立。重开或真正删除过的项目不能被过期的撤销覆盖。
  function removeRecentProject(path: string) {
    const removed = projectList.value.find(item => item.directory === path);
    if (!removed) return;
    const userId = currentUser.value?.id;
    projectList.value = projectList.value.filter(item => item !== removed);
    showActionMessage(t`已从最近项目移除“${removed.name}”`, translate("撤销"), () => {
      if (userId !== currentUser.value?.id || projectList.value.some(item => item.directory === path)) return;
      if (!available([removed]).length) return;
      projectList.value.push(openedProjects.value.find(item => item.directory === path) ?? removed);
    });
  }

  function removeProject(path: string) {
    owned.value?.names.delete(path);
    projectList.value = projectList.value.filter(item => item.directory !== path);
    openedProjects.value = openedProjects.value.filter(item => item.directory !== path);
    if (project.value?.directory === path) project.value = null;
  }

  return { project, projectList, sceneList, recentProjects, recentScenes, openedProjects, leaveChecks, projectLoading, projectLoadingDrawn, projectLoadingVisible, pendingAgentMessage, refreshRecentProjects, checkProject, addProject, addScene, renameScene, removeScene, openProject, renameProject, closeProject, removeRecentProject, removeProject };
}, {
  // 当前打开的项目另存一份在本窗口的 sessionStorage，后读的覆盖先读的：刷新时回到本窗口原来的项目，不跟着别的窗口最后保存的走；
  // 新开的窗口里没有这一份，仍打开设置里记的那个。
  persist: singleHtml ? false : [
    { key: "toonflow.projectList", pick: ["project", "projectList", "sceneList"] },
    { key: "toonflow.windowProject", pick: ["project"], storage: sessionStorage },
  ],
});

const workspaceProjectKey: InjectionKey<Readonly<Ref<Project | null>>> = Symbol("workspaceProject");

// 每个常驻的项目工作区注入自己的项目，后台项目的读写和保存不跟随当前选中的标签。
export function provideWorkspaceProject(project: Readonly<Ref<Project | null>>) {
  provide(workspaceProjectKey, project);
}

// 没有注入时（工作区之外）回落到当前项目。
export function useWorkspaceProject() {
  return inject(workspaceProjectKey, () => toRef(useWorkspaceStore(), "project"), true);
}
