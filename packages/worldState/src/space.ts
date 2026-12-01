import type { SpaceCharacter, WorldState } from "./types";

export class SpaceNotInitializedError extends Error {
  readonly code = "SPACE_NOT_INITIALIZED";

  constructor(message: string) {
    super(message);
    this.name = "SpaceNotInitializedError";
  }
}

/**
 * 反打镜头继承上一镜结束时的角色站位，只镜像角色朝向，不根据文本重新推断位置。
 * 返回新对象，不修改 World State。
 *
 * ACT: v1 空间层只保存每个角色最近一次站位，没有逐镜历史快照；这里继承该最新快照。
 * 若需严格还原任意历史镜头，后续应升级 schema 保存逐镜空间快照。
 */
export function inheritCameraPose(state: WorldState, sceneId: string, shotIndex: number): SpaceCharacter[] {
  if (!state.space.scenes[sceneId]) {
    throw new SpaceNotInitializedError(`场景 ${sceneId} 尚未建立三维坐标系`);
  }
  if (!Number.isInteger(shotIndex) || shotIndex < 2) {
    throw new SpaceNotInitializedError("反打镜头必须引用同场景的上一镜");
  }
  const previous = state.space.timeline.find(item => item.sceneId === sceneId && item.shotIndex === shotIndex - 1);
  if (!previous) {
    throw new SpaceNotInitializedError(`场景 ${sceneId} 缺少第 ${shotIndex - 1} 镜，无法继承反打站位`);
  }

  return Object.values(state.space.characters)
    .filter(character => character.firstSceneId === sceneId)
    .map(character => ({
      ...character,
      position: { ...character.position },
      rotation: { ...character.rotation, y: (character.rotation.y + Math.PI) % (Math.PI * 2) },
      lastSnapshotAt: previous.atMs,
    }));
}
