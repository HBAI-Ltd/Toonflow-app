import type { WatchStopHandle } from "vue";
import { watch } from "vue";
import { useWorldStateStore } from "@/stores/worldState";
import { syncTrumanMapScene, detachScene, type SceneDocumentLite } from "@toonflow/world-state";

// ACT: TrumanMap 场景变化 → World State 空间层自动同步。
// 解耦设计：这个 composable 不要求 TrumanMap 节点改代码，调用方只需
// 把 document ref 和 TrumanMap 节点的 sceneId 传进来。
// 返回 stop() 以便调用方卸载时清理 watch。

export interface SyncOptions {
  sceneId: string;
  sceneName: string;
  sceneFile?: string;
}

export interface SyncResult {
  /** 调用 stop() 清理 watch */
  stop: WatchStopHandle;
}

export function syncTrumanMapDocument(
  documentRef: { value: SceneDocumentLite | undefined | null },
  options: SyncOptions,
): SyncResult {
  const worldState = useWorldStateStore();

  const stop = watch(
    () => documentRef.value,
    (doc) => {
      if (!doc || !worldState.hasState) return;
      // ACT: 当前版本每次 document 变化都全量 upsert；TrumanMap scene 对象数一般 <50 个，开销可接受。
      // 后续如果场景超大可以加 diff 优化。
      syncTrumanMapScene(
        worldState.state!,
        options.sceneId,
        options.sceneName,
        options.sceneFile,
        doc,
      );
      worldState.scheduleSave();
      worldState.runConsistency();
    },
    { immediate: true, deep: true },
  );

  return { stop };
}

/** TrumanMap 节点被删除/重命名时调用，断引场景 */
export function unlinkTrumanMapScene(sceneId: string) {
  const worldState = useWorldStateStore();
  if (!worldState.hasState) return;
  detachScene(worldState.state!, sceneId);
  worldState.scheduleSave();
}
