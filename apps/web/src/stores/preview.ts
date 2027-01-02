import { defineStore } from "pinia";
import { shallowRef } from "vue";

/** 预演镜头表条目（来自插件 editorState.film.shots） */
export interface PreviewShot {
  shot: number;
  camera: string;
  start: number;
  end: number;
  line?: string;
}

type NodeCall = (nodeId: string, name: string, args: Record<string, unknown>) => Promise<unknown>;
type NodeFinder = (target: { sceneId?: string; sceneName?: string }) => string | undefined;
export interface PreviewSceneRef {
  sceneId: string;
  sceneName: string;
}

/** 推送时间轴时使用的专用机位前缀，避免覆盖用户自己的机位镜头 */
const aiCameraName = "AI分镜";
// ACT: 插件把同一机位相邻镜头段合并成一个成片镜，一镜一机位才能让时间轴与成片镜头表一一对应。
const aiCameraPattern = /^AI分镜(?: \d+)?$/;

/**
 * 预演桥接：世界状态在宿主（web），插件不能反向 import 宿主，
 * 因此由画布面板注册节点函数调用能力，流水线面板通过本 store 双向同步时间轴。
 */
export const usePreviewStore = defineStore("preview", () => {
  const callRef = shallowRef<NodeCall>();
  const findRef = shallowRef<NodeFinder>();

  function register(hooks: { call: NodeCall; find: NodeFinder }) {
    callRef.value = hooks.call;
    findRef.value = hooks.find;
    return () => {
      if (callRef.value !== hooks.call) return;
      callRef.value = undefined;
      findRef.value = undefined;
    };
  }

  function nodeIdOf(target: PreviewSceneRef) {
    if (!findRef.value) throw new Error("请先打开包含白模预演节点的画布");
    const nodeId = findRef.value({ sceneId: target.sceneId, sceneName: target.sceneName });
    if (!nodeId) throw new Error(`画布上没有匹配「${target.sceneName}」的白模预演节点`);
    return nodeId;
  }

  async function call(nodeId: string, name: string, args: Record<string, unknown> = {}) {
    if (!callRef.value) throw new Error("预演编辑器未就绪");
    return callRef.value(nodeId, name, args);
  }

  async function readEditor(nodeId: string) {
    const state = (await call(nodeId, "editorState", {})) as
      | { cameras?: { name: string }[]; film?: { shots?: PreviewShot[] } }
      | null;
    return { cameras: state?.cameras ?? [], shots: state?.film?.shots ?? [] };
  }

  /** 从预演编辑器读取成片镜头起始秒 */
  async function pullShots(target: PreviewSceneRef) {
    const nodeId = nodeIdOf(target);
    // ACT: 编辑器关闭时 editorState 只返回场景摘要、不含镜头表，先打开编辑器再读。
    await call(nodeId, "editorOpen", {});
    const { shots } = await readEditor(nodeId);
    return shots.map(item => item.start);
  }

  /** 清空某台机位的全部镜头段：程序镜号会随删除重排，删一个就重读一次 */
  async function clearCameraShots(nodeId: string, cameraName: string) {
    for (let guard = 0; guard < 200; guard++) {
      const { shots } = await readEditor(nodeId);
      const mine = shots.filter(item => item.camera === cameraName).map(item => item.shot).sort((a, b) => b - a);
      if (!mine.length) return;
      await call(nodeId, "editorCameras", { action: "removeShot", shot: mine[0]! });
    }
  }

  /** 把镜头起始秒写进预演编辑器：每个分镜一台机位，先清旧推送再逐镜创建，最后定位到第 1 镜 */
  async function pushShots(target: PreviewSceneRef, starts: number[]) {
    const nodeId = nodeIdOf(target);
    const ordered = [...starts].sort((a, b) => a - b);
    if (!ordered.length) throw new Error("没有可推送的镜头");
    // ACT: 编辑器关闭时 editorState 只返回场景摘要、不含镜头表，先打开编辑器再清理和校验。
    await call(nodeId, "editorOpen", {});
    const { cameras } = await readEditor(nodeId);
    for (const camera of cameras) {
      if (aiCameraPattern.test(camera.name)) await call(nodeId, "editorCameras", { action: "remove", camera: camera.name });
    }
    // ACT: 插件限制最多 24 台机位，超出时会由插件报错，这里不重复拦截。
    for (let index = 0; index < ordered.length; index++) {
      const start = ordered[index]!;
      const next = ordered[index + 1];
      const end = next !== undefined ? next : start + 3;
      const name = `${aiCameraName} ${index + 1}`;
      await call(nodeId, "editorCameras", { action: "add", name });
      // 新建机位自带一段覆盖成片的默认镜头，先删掉再建本镜的镜头段，否则插件校验时间重叠。
      await clearCameraShots(nodeId, name);
      await call(nodeId, "editorCameras", { action: "createShot", camera: name, start, end: Math.max(start + 1, end) });
    }
    await call(nodeId, "editorPlayback", { action: "seek", shot: 1 });
    return ordered.length;
  }

  return { register, pullShots, pushShots };
});
