import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { useWorkspaceStore } from "./workspace";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { type WorldState, type Vector3 } from "@toonflow/world-state";
import { checkWorldState, summarize, type ConsistencyIssue } from "@toonflow/world-state/consistency";
import { initWorldState, writeWorldState } from "@/lib/worldStateFile";
import { inheritCameraPose, setSceneTimeline } from "@toonflow/world-state";

// ACT: World State store 持有三层状态的响应式副本，项目切换时自动从文件加载。
// 所有 mutation 先改内存 → debounce 写文件。用户刷新后 state 不丢。
// 当前版本只做持久化骨架 + 基本 mutation，不接 TrumanMap 同步。

const saveDebounceMs = 500;

export const useWorldStateStore = defineStore("worldState", () => {
  const workspaceStore = useWorkspaceStore();
  const state = ref<WorldState | null>(null);
  const loading = ref(false);
  const lastSavedAt = ref<number | null>(null);
  const issues = ref<ConsistencyIssue[]>([]);

  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  const hasState = computed(() => state.value !== null);
  const spaceLayer = computed(() => state.value?.space);
  const visualLayer = computed(() => state.value?.visual);
  const narrativeLayer = computed(() => state.value?.narrative);

  /** 切换项目或首次进入时加载 */
  async function load() {
    const project = workspaceStore.project;
    if (!project) { state.value = null; return null; }
    loading.value = true;
    try {
      const files = useWorkspaceFiles();
      // ACT: initWorldState 内部已处理"文件存在则返回、不存在则创建"的逻辑
      state.value = await initWorldState(files, project.name);
      runConsistency();
      return state.value;
    } finally {
      loading.value = false;
    }
  }

  /** 强制保存（不经过 debounce） */
  async function saveNow() {
    if (!state.value) return;
    const project = workspaceStore.project;
    if (!project) throw new Error("请先选择工作目录");
    const files = useWorkspaceFiles(project.directory);
    await writeWorldState(files, state.value);
    lastSavedAt.value = state.value.updatedAt;
  }

  /** debounce 保存 —— 频繁 mutation 时不刷屏 */
  function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { void saveNow(); }, saveDebounceMs);
  }

  function runConsistency(options?: { foreshadowingStaleEpisodes?: number }) {
    if (!state.value) return issues.value = [];
    issues.value = checkWorldState(state.value, options);
  }

  // ========== 空间层 mutation ==========
  function ensureSpace() {
    if (!state.value) throw new Error("World State 未加载");
    return state.value.space;
  }

  function addScene(id: string, name: string, origin: Vector3 = { x: 0, y: 0, z: 0 }, bounds = { min: { x: -20, y: 0, z: -20 }, max: { x: 20, y: 10, z: 20 } }, sceneFile?: string) {
    const space = ensureSpace();
    space.scenes[id] = { id, name, origin, bounds, sceneFile, createdAt: Date.now() };
    scheduleSave();
  }

  function upsertCharacter(id: string, name: string, firstSceneId: string, position: Vector3 = { x: 0, y: 0, z: 0 }) {
    const space = ensureSpace();
    space.characters[id] = { id, name, position, rotation: { x: 0, y: 0, z: 0 }, firstSceneId, lastSnapshotAt: Date.now() };
    // 同时确保视觉层有对应记录
    ensureVisual();
    if (!state.value!.visual.characters[id]) {
      state.value!.visual.characters[id] = { id, name, referenceImages: [], anchorAssets: [], frozen: false };
    }
    scheduleSave();
  }

  /** 同步某场景的镜头时间轴（幂等，全量替换该场景条目）—— AI 分镜与 TrumanMap 机位共用 */
  function syncSceneTimeline(sceneId: string, shotStartSeconds: number[]) {
    if (!state.value) throw new Error("World State 未加载");
    const count = setSceneTimeline(state.value, sceneId, shotStartSeconds);
    if (count > 0) scheduleSave();
    return count;
  }

  /** 反打镜头继承同场景上一镜结束站位并镜像朝向；缺少上一镜时抛错，不做文本推断 */
  function inheritShotPose(sceneId: string, shotIndex: number) {
    if (!state.value) throw new Error("World State 未加载");
    const inherited = inheritCameraPose(state.value, sceneId, shotIndex);
    for (const character of inherited) state.value.space.characters[character.id] = character;
    if (inherited.length > 0) scheduleSave();
    return inherited;
  }

  // ========== 视觉层 mutation ==========
  function ensureVisual() {
    if (!state.value) throw new Error("World State 未加载");
    return state.value.visual;
  }

  function registerCharacterLook(id: string, referenceImages: string[]) {
    const visual = ensureVisual();
    const char = visual.characters[id];
    if (!char) throw new Error(`视觉层找不到角色 ${id}，请先 upsertCharacter`);
    char.referenceImages.push(...referenceImages.filter(p => !char.referenceImages.includes(p)));
    scheduleSave();
  }

  /** 冻结角色 —— LoRA/FaceID/音色锚定后调用，后续 Harness 自动继承 */
  function freezeCharacter(id: string) {
    const visual = ensureVisual();
    const char = visual.characters[id];
    if (!char) throw new Error(`角色 ${id} 不存在`);
    char.frozen = true;
    char.frozenAt = Date.now();
    runConsistency(); // 冻结后立即检查一致性
    scheduleSave();
  }

  /** 解冻角色 —— 开发调试用；正式产线应该很少调用 */
  function unfreezeCharacter(id: string) {
    const visual = ensureVisual();
    const char = visual.characters[id];
    if (!char) throw new Error(`角色 ${id} 不存在`);
    char.frozen = false;
    char.frozenAt = undefined;
    scheduleSave();
  }

  // ========== 叙事层 mutation ==========
  function addForeshadowing(description: string, plantedEpisode: number, plannedPayoffEpisode?: number) {
    if (!state.value) throw new Error("World State 未加载");
    state.value.narrative.foreshadowing.push({
      id: crypto.randomUUID(),
      description,
      plantedEpisode,
      plannedPayoffEpisode,
      status: "planted",
    });
    scheduleSave();
  }

  function addStoryRule(rule: string) {
    if (!state.value) throw new Error("World State 未加载");
    state.value.narrative.storyBible.worldRules.push(rule);
    scheduleSave();
  }

  function summary() {
    return summarize(issues.value);
  }

  return {
    // state
    state, loading, lastSavedAt, issues,
    hasState, spaceLayer, visualLayer, narrativeLayer,
    // lifecycle
    load, saveNow, scheduleSave, runConsistency, summary,
    // 空间层
    addScene, upsertCharacter, syncSceneTimeline, inheritShotPose,
    // 视觉层
    registerCharacterLook, freezeCharacter, unfreezeCharacter,
    // 叙事层
    addForeshadowing, addStoryRule,
  };
});
