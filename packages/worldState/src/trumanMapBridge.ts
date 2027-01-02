import type { WorldState, SpaceLayer, VisualLayer } from "./types";

// ACT: TrumanMap 场景文档 → World State 三层状态的桥接层。
// 输入 SceneDocument（TrumanMap 节点导出的完整场景），
// 输出 WorldState 的空间层+视觉层增量变化（upsert）。
// 不修改 WorldState 本体，由调用方负责 commit。

// 人物 shape 集合（和 exportRender.ts 的 isPerson 保持一致）
const personShapes = new Set(["person", "riggedPerson", "seatedPerson", "kneelingPerson"]);
export function isPerson(shape?: string) {
  return !!shape && personShapes.has(shape);
}

// TrumanMap 场景对象的轻量结构（避免依赖完整 SceneDocument 类型）
export type SceneObjectLite = {
  id: string;
  name: string;
  position: { x: number; y: number; z: number };
  rotation?: { x: number; y: number; z: number };
  asset: { shape?: string; itemType?: string };
  visible: boolean;
};

export type SceneDocumentLite = {
  objects: SceneObjectLite[];
  view: { position: { x: number; y: number; z: number } };
};

export interface BridgeResult {
  // 新增/更新的场景和角色数
  scenesUpserted: number;
  charactersUpserted: number;
  // 视觉层是否发现新人物（需要用户定妆）
  newVisualCandidates: { characterId: string; characterName: string; sceneId: string }[];
}

/**
 * 把 TrumanMap SceneDocument 映射到 World State。
 * 设计选择：每个 TrumanMap 节点 = 一个 SpaceScene；
 * 场景内的人物对象 = SpaceCharacter + VisualCharacter。
 */
export function syncTrumanMapScene(
  state: WorldState,
  sceneId: string,
  sceneName: string,
  sceneFile: string | undefined,
  document: SceneDocumentLite,
): BridgeResult {
  let scenesUpserted = 0;
  let charactersUpserted = 0;
  const newVisualCandidates: BridgeResult["newVisualCandidates"] = [];

  // 1) 空间层场景 upsert
  if (!state.space.scenes[sceneId]) {
    state.space.scenes[sceneId] = {
      id: sceneId,
      name: sceneName,
      origin: { ...document.view.position },
      bounds: { min: { x: -30, y: 0, z: -30 }, max: { x: 30, y: 15, z: 30 } },
      sceneFile,
      createdAt: Date.now(),
    };
    scenesUpserted++;
  } else {
    // 已有场景只更新 sceneFile 引用（TrumanMap 文件路径可能变）
    if (sceneFile && state.space.scenes[sceneId].sceneFile !== sceneFile) {
      state.space.scenes[sceneId].sceneFile = sceneFile;
    }
  }

  // 2) 空间层人物 upsert —— 只处理可见的人物对象
  const personObjects = document.objects.filter(o => o.visible && isPerson(o.asset.shape));
  for (const obj of personObjects) {
    const charId = obj.id;
    const existed = !!state.space.characters[charId];
    const previousSceneIds = state.space.characters[charId]?.sceneIds ?? [];
    const sceneIds = previousSceneIds.includes(sceneId) ? previousSceneIds : [...previousSceneIds, sceneId];
    state.space.characters[charId] = {
      id: charId,
      name: obj.name,
      position: { ...obj.position },
      rotation: obj.rotation ? { ...obj.rotation } : { x: 0, y: 0, z: 0 },
      firstSceneId: sceneId,
      sceneIds,
      lastSnapshotAt: Date.now(),
    };
    charactersUpserted++;

    // 3) 视觉层同步 —— 新增人物提示用户定妆
    if (!state.visual.characters[charId]) {
      state.visual.characters[charId] = {
        id: charId,
        name: obj.name,
        referenceImages: [],
        anchorAssets: [],
        frozen: false,
      };
      newVisualCandidates.push({ characterId: charId, characterName: obj.name, sceneId });
    }
  }

  state.updatedAt = Date.now();
  return { scenesUpserted, charactersUpserted, newVisualCandidates };
}

/**
 * 反向：从 World State 空间层删除一个场景引用（TrumanMap 节点被删或改名时）。
 * 只断引，不真正删除数据——角色可能还在视觉层被冻结过。
 */
export function detachScene(state: WorldState, sceneId: string): void {
  const scene = state.space.scenes[sceneId];
  if (!scene) return;
  delete state.space.scenes[sceneId];
  // 角色的 firstSceneId 指向这个场景时清掉
  for (const char of Object.values(state.space.characters)) {
    if (char.firstSceneId === sceneId) char.firstSceneId = "";
  }
  // 该场景的 timeline 条目一并清掉
  state.space.timeline = state.space.timeline.filter(t => t.sceneId !== sceneId);
  state.updatedAt = Date.now();
}

// TrumanMap 机位的轻量结构（只取镜头段时间轴，避免依赖完整 SceneCamera 类型）
export type CameraShotLite = {
  id: string;
  /** 成片时间（秒），0 是演绎开始那一刻 */
  start: number;
  end: number;
};

export type SceneCameraLite = {
  id: string;
  name: string;
  enabled?: boolean;
  shots?: CameraShotLite[];
};

/**
 * 按镜头起始秒数直接写 timeline（幂等，全量替换该场景的条目）。
 * AI 分镜脚本（pipeline Step 3）走这个入口，输出按时间排序、重新编号。
 * 返回写入的镜头条数。
 */
export function setSceneTimeline(state: WorldState, sceneId: string, shotStartSeconds: number[]): number {
  if (!state.space.scenes[sceneId]) return 0;
  const starts = shotStartSeconds
    .map(start => Math.max(0, Number.isFinite(start) ? start : 0))
    .sort((a, b) => a - b);
  // 替换该场景的条目，保留其他场景的
  const others = state.space.timeline.filter(t => t.sceneId !== sceneId);
  const mine = starts.map((start, index) => ({
    sceneId,
    shotIndex: index + 1,
    atMs: Math.round(start * 1000),
  }));
  state.space.timeline = [...others, ...mine].sort((a, b) => a.atMs - b.atMs);
  state.updatedAt = Date.now();
  return mine.length;
}

/**
 * 把 TrumanMap 机位的镜头段时间轴同步到 World State timeline（幂等，全量替换该场景的条目）。
 * AI 分镜脚本（pipeline Step 3）和 TrumanMap 机位操作共用 setSceneTimeline 这份真数据，
 * 两侧写入互不冲突。返回写入的镜头条数。
 */
export function syncSceneShots(state: WorldState, sceneId: string, cameras: SceneCameraLite[]): number {
  // 收集所有启用机位的镜头段，按 start 排序后交给 setSceneTimeline 统一编号
  const starts = cameras
    .filter(c => c.enabled !== false)
    .flatMap(c => c.shots ?? [])
    .map(shot => Math.max(0, shot.start));
  return setSceneTimeline(state, sceneId, starts);
}
