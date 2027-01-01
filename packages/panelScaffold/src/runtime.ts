import { inject, shallowRef, type Component, type ComputedRef, type InjectionKey } from "vue";
import type { NodeAiRequest, NodeMediaModel, NodeMediaPrice, NodeMediaPriceRequest, useNodeAi } from "@toonflow/nodes-scaffold/nodeAi";
import type { WorkspaceFiles } from "@toonflow/nodes-scaffold/workspaceFiles";
import type { PluginDB } from "@toonflow/plugin-server/pluginDB";

export type PanelFiles = Pick<WorkspaceFiles,
  "list" | "read" | "readText" | "readJson" | "readTextSnapshot" | "writeJson" | "writeTextSnapshot" | "mkdir"
  | "remove"
> & {
  write(path: string, content: string | Blob | ArrayBuffer, exclusive?: boolean, signal?: AbortSignal): Promise<void>;
  acquireUrl(path: string): { url: Promise<string>; release(): void };
  /** 保存工作区原文件。取消系统保存对话框时返回 false。 */
  saveAs(path: string, fileName: string, signal?: AbortSignal): Promise<boolean>;
  /** 按顺序导出原文件，name 为包内单层文件名，整个 ZIP 不超过 512 MB。 */
  saveZip(entries: readonly { path: string; name: string }[], fileName: string, signal?: AbortSignal): Promise<boolean>;
  /** 从起点截取指定采样帧，写入新 WAV 文件，不覆盖已有文件。 */
  writeWav(path: string, audio: AudioBuffer, frameCount: number): Promise<void>;
};

export type PanelAi = ReturnType<typeof useNodeAi> & {
  getVideoRatios(mappings: NodeMediaModel["durationResolutionMap"], duration?: number, resolution?: string): string[];
  /** 同一供应商、同一计价单位的可确定总价。缺项、区间或纯费率不计为零。 */
  getMediaPriceTotal(prices: readonly (NodeMediaPrice | null)[]): string | undefined;
  /** 同一模型可整批确认。传入用户核对过的报价时，重新询价如有变化则中止。 */
  confirmMediaCost(input: NodeMediaPriceRequest | NodeMediaPriceRequest[], signal: AbortSignal,
    reviewed?: readonly (NodeMediaPrice | null)[]): Promise<boolean>;
};
export interface PanelModelChoice {
  providerId: string;
  modelId: string;
  thinkingLevel?: NodeAiRequest["thinkingLevel"];
  size?: string;
  ratio?: string;
}
export type PanelPromptPart = string | { referenceId: string };
export interface PanelPromptReference {
  id: string;
  name: string;
  /** 同名分类合并，按候选中首次出现的顺序排列。 */
  category?: string;
  dataType: "IMAGE" | "AUDIO" | "VIDEO" | "STRING";
  avatar?: string;
  /** 已在正文中的引用仍可显示，但不能再次插入。 */
  unavailable?: boolean;
}
export interface PanelPromptInputProps {
  modelValue: PanelPromptPart[];
  references: PanelPromptReference[];
  disabled?: boolean;
  placeholder?: string;
  ariaLabel: string;
  "onUpdate:modelValue"?: (parts: PanelPromptPart[]) => void;
  onBlur?: () => void;
}
export interface PanelModelPickerProps {
  kind: "text" | "image" | "video";
  label: string;
  modelValue?: PanelModelChoice;
  resetSizeOnModelChange?: boolean;
  disabled?: boolean;
  onChange?: (choice: PanelModelChoice) => void;
}
export interface PanelReplyImage {
  name: string;
  path: string;
  mimeType: string;
}
export interface PanelToolProps {
  callId: string;
  prompt: string;
  images: PanelReplyImage[];
  /** 用户确认后、提交任务前调用。只有成功取得本次调用的执行权后才能提交。 */
  claim: () => Promise<void>;
  /** 回复本次工具调用。领取任务后可保留此回调，在任务结束时回传结果。 */
  answer: (answer: string) => Promise<void>;
}
export interface PanelConversationTool {
  name: string;
  title: string;
  description: string;
  component: Component<PanelToolProps>;
}
export interface PanelConversationPreset {
  id: string;
  title: string;
  instructions: string;
  category?: string;
  description?: string;
  icon?: Component;
  tool?: PanelConversationTool;
}
export interface PanelConversationPresets {
  picker: Component<{ disabled: boolean; onSelect?: (id: string) => void }>;
  options: PanelConversationPreset[];
}
export type PanelConversation = Component<{
  modelValue?: boolean;
  embedded?: boolean;
  panelTool?: PanelConversationTool;
  /** 选择预设后再创建对话。指引随对话保存，工具由当前面板按预设提供。 */
  panelPresets?: PanelConversationPresets;
  "onUpdate:modelValue"?: (visible: boolean) => void;
}>;
/** 嵌入对话的组件引用。只追加草稿，不发送；当前会话无法输入时返回 false。 */
export interface PanelConversationInput {
  readonly presetId?: string;
  appendPrompt(prompt: string): Promise<boolean>;
}
export interface PanelVideoPlayer {
  pause(): void;
  getCurrentTime(): number | undefined;
  getVideoElement(): HTMLVideoElement | undefined;
}

/** 时间均为相对于首个视频帧的秒数，样本路径相对于绑定的工作目录。 */
export interface PanelVideoAnalysis {
  duration: number;
  width: number;
  height: number;
  /** 首个视频帧在原文件中的时间。定位原视频时与镜头时间相加。 */
  sourceVideoOffset: number;
  scenes: {
    index: number;
    start: number;
    end: number;
    image: string;
    samples: { path: string; time: number }[];
  }[];
}

export interface PanelDirectory {
  readonly directory: string;
  readonly directoryLabel: string;
  readonly files: PanelFiles;
}

export interface PanelProjectCardProps {
  project: { directory: string; directoryLabel: string; name: string };
  disabled?: boolean;
  icon?: Component;
  beforeExport?: () => Promise<void>;
  onSelect?: (trigger: HTMLElement) => void;
  onRemove?: () => void;
}

export interface PanelWorkspace {
  /** 同一面板内唯一，重复打开时激活已有标签。 */
  id: string;
  title: string;
  /** 绑定本面板通过 files.bindDirectory 取得的目录，省略时沿用面板当前选择。 */
  workspace?: PanelDirectory;
  /** 顶栏及溢出菜单使用的图标组件，省略时显示面板默认图标。 */
  icon?: Component;
  /** 宿主传入 active，组件发出 back 时关闭标签并返回面板。 */
  component: Component;
  props?: Record<string, unknown>;
  /** 返回时恢复焦点的入口。 */
  trigger?: HTMLElement;
}

export interface PanelContext {
  readonly db: PluginDB;
  openWorkspace(workspace: PanelWorkspace): void;
  /** 仅关闭当前面板中对应的标签，不修改项目列表或项目文件。 */
  closeWorkspace(id: string): Promise<void>;
  files: {
    readonly directory: ComputedRef<string | undefined>;
    readonly directoryLabel: ComputedRef<string | undefined>;
    /** 在用户操作中调用。取消选择保留之前的目录。 */
    chooseDirectory(onCreate?: () => void): Promise<string | null>;
    /** 宿主管理项目时可用。未传名称时宿主先询问，确认后返回实际登记的编号和名称。 */
    createDirectory?(name?: string): Promise<{ directory: string; directoryLabel: string }>;
    /** 校验目录并取得固定的文件接口，不改变当前选择。 */
    bindDirectory(directory: string): Promise<PanelDirectory>;
    /** 固定到调用时的工作目录，切换项目不会改变已取得的文件接口。 */
    getWorkspaceFiles(): PanelFiles;
  };
  ai: PanelAi;
  media: {
    /** 通过工作区导入的单个原视频大小上限。 */
    readonly maxSourceBytes?: number;
    /** 单次可以合成的生成片段数上限。 */
    readonly maxComposeClips: number;
    /** 按镜头保存 1 至 3 张参考画面，不生成视频片段。 */
    analyzeVideo(input: {
      source: string;
      signal: AbortSignal;
      onProgress?: (percent: number, label: string) => void;
    }): Promise<PanelVideoAnalysis>;
    /** 按原文件时间 [start, end) 截取静音参考视频。分镜时间须加 sourceVideoOffset，不足一秒的镜头放慢到一秒。 */
    clipVideo(input: {
      source: string;
      start: number;
      end: number;
      signal: AbortSignal;
    }): Promise<{ path: string; mimeType: "video/mp4" }>;
    /** 按顺序合成当前项目 assets/videos 中的生成视频，保留片段自然时长，独占写入 assets/exports。 */
    composeVideo(input: {
      clips: readonly { path: string }[];
      signal: AbortSignal;
      onProgress?: (percent: number, label: string) => void;
    }): Promise<{ path: string; mimeType: "video/mp4" }>;
  };
  components: {
    /** 文本模型可选思考强度，图片和视频同时选择分辨率、比例。 */
    modelPicker: Component<PanelModelPickerProps>;
    /** 与生成节点共用的提示词编辑器。引用只按 ID 回传，预览地址不进入正文。 */
    promptInput: Component<PanelPromptInputProps>;
    videoPlayer: Component<{ src: string; label?: string; poster?: string; active?: boolean; autoplay?: boolean; muted?: boolean; loop?: boolean; startTime?: number; onError?: (error: unknown) => void }>;
    projectLaunchCard: Component<{ disabled?: boolean; loading?: boolean; createOnly?: boolean; onCreate?: (trigger: HTMLElement) => void; onChoose?: (trigger: HTMLElement) => void }>;
    /** 导出、打开文件夹由宿主处理，移除仅触发 remove，由面板更新自己的列表。 */
    projectCard: Component<PanelProjectCardProps>;
    /** 未选择目录或宿主不支持项目对话时为 undefined。 */
    readonly conversation: ComputedRef<PanelConversation | undefined>;
  };
}

// 独立 UMD 和宿主分别加载运行时，使用相同的注入键，实际能力只绑定当前面板实例。
export const panelContextKey: InjectionKey<PanelContext> = Symbol.for("toonflow.panelContext");

export function usePanel(): PanelContext {
  const context = inject(panelContextKey);
  if (!context) throw new Error("请在 Home 面板组件的 setup 中调用 usePanel()");
  return context;
}

/** 只有主动选择的目录可以新建。最近项目即使缺少清单也必须走原来的读取和校验。 */
export function useProjectLaunch(projectFile: string) {
  const { files } = usePanel();
  const draft = shallowRef<{ directory?: string; directoryLabel?: string; trigger: HTMLElement }>();

  async function selectProject(trigger: HTMLElement, entry?: { directory: string }, create = false) {
    if (entry) return files.bindDirectory(entry.directory);
    // 入口卡片和项目选择器都先填写名称，取消新建不留下空项目。
    const startDraft = files.createDirectory ? () => { draft.value = { trigger }; } : undefined;
    if (create && startDraft) return startDraft();
    const directory = await files.chooseDirectory(startDraft);
    if (!directory) return;
    const directoryLabel = files.directoryLabel.value || directory;
    const { entries } = await files.getWorkspaceFiles().list();
    if (entries.some(item => item.name.toLowerCase() === projectFile.toLowerCase())) {
      return files.bindDirectory(directory);
    }
    draft.value = { directory, directoryLabel, trigger };
  }

  async function bindDraft(name?: string) {
    const folder = draft.value;
    if (!folder) throw new Error("请先选择项目");
    if (folder.directory) return files.bindDirectory(folder.directory);
    if (!files.createDirectory) throw new Error("请先选择工作目录");
    const created = await files.createDirectory(name);
    // 后续绑定或写入失败时复用同一项目，避免重试再次登记。
    draft.value = { ...created, trigger: folder.trigger };
    return files.bindDirectory(created.directory);
  }

  return { draft, selectProject, bindDraft };
}
