import { inject, onScopeDispose, reactive } from "vue";
import { useNodeId } from "@vue-flow/core";

export type NodeDocumentState = { dirty: boolean; error: string; deleted: boolean };

export type NodePersistenceContext = {
  directory: string;
  canvasPath: string;
  save(signal?: AbortSignal): Promise<void>;
};

export function useNodePersistence() {
  return inject<(() => NodePersistenceContext | undefined) | undefined>("nodePersistence", undefined);
}

/**
 * 节点作为独立项目全屏打开（如白模预演），不在画布里；画布中为 undefined。
 * 支持此模式的节点须在 defineOptions 中声明 `nodeProject: "tab"`，将编辑界面挂到 target，结束或失败时调用 close。
 */
export type NodeProjectContext = {
  /** 独立编辑器的挂载容器，随所属标签显示和隐藏。 */
  readonly target: HTMLElement;
  /** 仅当前标签在前台时为 true，后台应暂停绘制和全局快捷键。 */
  readonly active: boolean;
  /** 退出项目；打开失败时带上原因，由宿主提示。 */
  close(error?: unknown): void;
  /** 让用户在全局素材库里选位置、给导出文件夹命名（默认 defaultName），返回素材库内路径；取消返回 undefined。无素材库权限时为 undefined。 */
  chooseAssetFolder?(defaultName: string): Promise<string | undefined>;
  /** 存进全局素材库的新文件夹（folder 可带上级目录，重名自动编号，不覆盖），files 的 path 相对该文件夹；返回实际文件夹路径。无素材库权限时为 undefined。 */
  saveAssets?(folder: string, files: { path: string; file: Blob }[], signal?: AbortSignal): Promise<string>;
};

export function useNodeProject() {
  return inject<NodeProjectContext | undefined>("nodeProject", undefined);
}

/**
 * 多人协同（谁改谁存）：未协同时为 undefined。`peer()` 是多租户成员编号或单机标识，身份未确定时为空字符串；
 * `send` 把存在画布 JSON 之外的内容（如独立文件里的正文）发给打开同一画布的其他人，须在本人落盘后发送；
 * `on` 接收对方的内容，收到的内容已由对方保存，只更新界面，不再写盘。返回取消监听的函数。
 * `onReconnect` 在断线恢复后通知节点同步独立文件。
 */
export type NodeCollabContext = {
  /** 多租户媒体任务独立于页面，删除节点后仍可通过撤销恢复。 */
  sharedProject?: boolean;
  peer(): string;
  /** 节点由其他页面同步创建，初始附件应由创建方写入。 */
  isRemoteNode?(nodeId: string): boolean;
  /** 当前节点内容来自协作同步，异步读取的预览信息只在本页使用。 */
  isRemoteChange?(nodeId: string): boolean;
  send(nodeId: string, payload: unknown): void;
  on(nodeId: string, listener: (payload: unknown) => void): () => void;
  onReconnect(listener: () => void | Promise<void>): () => void;
};

export function useNodeCollab() {
  return inject<NodeCollabContext | undefined>("nodeCollab", undefined);
}

type DocumentState = { dirty: boolean; error: string; getDraft?: () => string; initializing?: boolean };

export type NodeDocumentContext = {
  targets: Map<string, HTMLElement>;
  mounts: Map<string, (target: HTMLElement) => () => void>;
  states: Map<string, DocumentState>;
};

/** 对端移除节点时，宿主在卸载前取出尚未保存的独立正文。 */
export function useNodeDocumentState(getDraft?: () => string) {
  const context = inject<NodeDocumentContext | undefined>("nodeDocument", undefined);
  const id = useNodeId();
  const state = reactive<DocumentState>({ dirty: false, error: "", getDraft });
  if (id) context?.states?.set(id, state);
  onScopeDispose(() => { if (id && context?.states?.get(id) === state) context.states.delete(id); });
  return state;
}
