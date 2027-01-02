import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { ElMessage } from "element-plus";
import { useWorkspaceStore } from "./workspace";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { type WorldState, type Vector3, assertAssetOwnership, isSafeAssetPath, type AssetRecord, evaluateShotContinuity, evaluateEpisodeQuality } from "@toonflow/world-state";
import { checkWorldState, summarize, type ConsistencyIssue } from "@toonflow/world-state/consistency";
import { initWorldState, writeWorldState } from "@/lib/worldStateFile";
import { inheritCameraPose, setSceneTimeline } from "@toonflow/world-state";
import { evaluateAssetGate } from "@/lib/assetGate";

// ACT: World State store 持有三层状态的响应式副本，项目切换时自动从文件加载。
// 所有 mutation 先改内存 → debounce 写文件。用户刷新后 state 不丢。
// 当前版本只做持久化骨架 + 基本 mutation，不接 TrumanMap 同步。

const saveDebounceMs = 500;

export const useWorldStateStore = defineStore("worldState", () => {
  const workspaceStore = useWorkspaceStore();
  const state = ref<WorldState | null>(null);
  const loading = ref(false);
  const saving = ref(false);
  const loadError = ref("");
  const lastSavedAt = ref<number | null>(null);
  const issues = ref<ConsistencyIssue[]>([]);

  let stateDirectory: string | null = null;
  let loadSequence = 0;
  let loadPromise: Promise<WorldState | null> | null = null;
  let loadingDirectory: string | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let lastSaveErrorAt = 0;

  const hasState = computed(() => state.value !== null);
  const spaceLayer = computed(() => state.value?.space);
  const visualLayer = computed(() => state.value?.visual);
  const narrativeLayer = computed(() => state.value?.narrative);

  /** 镜头清单的唯一推导入口：时长优先取镜头卡，缺失时用同场景相邻镜头间隔，避免用固定值伪造。 */
  const timelineShotEntries = computed(() => {
    const current = state.value;
    if (!current) return [] as { shotId: string; sceneId: string; shotIndex: number; durationMs?: number; estimated: boolean }[];
    const grouped = new Map<string, { sceneId: string; shotIndex: number; atMs: number }[]>();
    for (const point of current.space.timeline) {
      const list = grouped.get(point.sceneId) ?? [];
      list.push(point);
      grouped.set(point.sceneId, list);
    }
    // ACT: timeline 镜号按 1 开始编号，镜头卡按 0 开始；这里按场景识别基准并映射到镜头卡，
    // 兼容旧数据中镜头卡与 timeline 同基准的情况。
    const cardIds = new Set(Object.keys(current.space.shotCards));
    const sceneOrder = new Map(Object.keys(current.space.scenes).map((id, index) => [id, index]));
    const orderedScenes = [...grouped.keys()].sort((left, right) =>
      (sceneOrder.get(left) ?? Number.MAX_SAFE_INTEGER) - (sceneOrder.get(right) ?? Number.MAX_SAFE_INTEGER));
    const entries: { shotId: string; sceneId: string; shotIndex: number; durationMs?: number; estimated: boolean }[] = [];
    for (const sceneId of orderedScenes) {
      const list = grouped.get(sceneId)!;
      list.sort((left, right) => left.shotIndex - right.shotIndex);
      const minIndex = Math.min(...list.map(point => point.shotIndex));
      const shift = minIndex === 1 && cardIds.has(`${sceneId}#0`) ? 1 : 0;
      for (let index = 0; index < list.length; index += 1) {
        const shotId = `${sceneId}#${list[index].shotIndex - shift}`;
        const cardSeconds = current.space.shotCards[shotId]?.durationSeconds;
        const next = list[index + 1];
        const deltaMs = next ? next.atMs - list[index].atMs : undefined;
        const cardMs = typeof cardSeconds === "number" && cardSeconds > 0 ? Math.round(cardSeconds * 1000) : undefined;
        const durationMs = cardMs ?? (deltaMs !== undefined && deltaMs > 0 ? deltaMs : undefined);
        entries.push({
          shotId,
          sceneId,
          shotIndex: list[index].shotIndex,
          ...(durationMs !== undefined ? { durationMs } : {}),
          estimated: cardMs === undefined,
        });
      }
    }
    return entries;
  });

  /** 镜头连贯性只读判定；由 World State 推导，不写文件、不阻断流程。 */
  const continuityIssues = computed(() => {
    const current = state.value;
    if (!current) return [];
    return evaluateShotContinuity({
      shots: Object.values(current.space.shotCards),
      episodeDurationSeconds: current.narrative.storyBible.episodeDurationSeconds,
    });
  });

  /** 剧集品质只读判定；仅基于既有 EpisodePlan/ShotCard 字段，不调用模型。 */
  const episodeQualityIssues = computed(() => {
    const current = state.value;
    if (!current) return [];
    return evaluateEpisodeQuality(current.narrative.episodes, Object.values(current.space.shotCards));
  });

  /**
   * 旧版本把 timeline 的 1 起镜号直接写成镜头视频 ID；修复后按镜头卡的 0 起编号。
   * 两种编号在 #1 等键上会重叠，无法逐条区分，因此一次性把相关镜头标为 stale，
   * 由用户重新生成；不删除任何已有文件。
   */
  function migrateShotVideoIndexBase(state: WorldState) {
    if (state.migrations?.shotVideoIndexBaseV2) return false;
    const cardIds = new Set(Object.keys(state.space.shotCards));
    const indexesByScene = new Map<string, number[]>();
    for (const point of state.space.timeline) {
      const list = indexesByScene.get(point.sceneId) ?? [];
      list.push(point.shotIndex);
      indexesByScene.set(point.sceneId, list);
    }
    const ambiguousScenes = new Set<string>();
    for (const [sceneId, indexes] of indexesByScene) {
      if (Math.min(...indexes) !== 1 || !cardIds.has(`${sceneId}#0`)) continue;
      ambiguousScenes.add(sceneId);
    }
    if (ambiguousScenes.size) {
      const now = Date.now();
      for (const record of Object.values(state.visual.shotVideos)) {
        const sceneId = record.sceneId ?? record.shotId.split("#")[0];
        if (!ambiguousScenes.has(sceneId) || record.status === "stale") continue;
        record.status = "stale";
        record.updatedAt = now;
      }
    }
    state.migrations = { ...(state.migrations ?? {}), shotVideoIndexBaseV2: true };
    return true;
  }

  /** 切换项目或首次进入时加载；旧目录的响应不能覆盖当前状态。 */
  async function load() {
    const project = workspaceStore.project;
    if (!project) {
      loadSequence++;
      loadPromise = null;
      loadingDirectory = null;
      if (saveTimer) clearTimeout(saveTimer);
      state.value = null;
      stateDirectory = null;
      issues.value = [];
      loadError.value = "";
      loading.value = false;
      return null;
    }
    const directory = project.directory;
    if (loadPromise && loadingDirectory === directory) return loadPromise;
    const sequence = ++loadSequence;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    if (state.value && stateDirectory && stateDirectory !== directory) {
      void saveNow().catch(error => {
        ElMessage.error(`原项目 World State 保存失败，请返回原项目检查：${error instanceof Error ? error.message : String(error)}`);
      });
    }
    state.value = null;
    stateDirectory = null;
    issues.value = [];
    loadError.value = "";
    loading.value = true;
    loadingDirectory = directory;
    loadPromise = (async () => {
      try {
        const files = useWorkspaceFiles(directory);
        // ACT: initWorldState 内部已处理“文件存在则返回、不存在则创建”的逻辑。
        const nextState = await initWorldState(files, project.name);
        if (sequence !== loadSequence || workspaceStore.project?.directory !== directory) return null;
        state.value = nextState;
        stateDirectory = directory;
        if (migrateShotVideoIndexBase(nextState)) {
          try {
            await saveNow();
          } catch (error) {
            ElMessage.warning(`World State 迁移标记保存失败：${error instanceof Error ? error.message : String(error)}`);
          }
        }
        runConsistency();
        return state.value;
      } catch (error) {
        if (sequence === loadSequence && workspaceStore.project?.directory === directory) {
          loadError.value = error instanceof Error ? error.message : String(error);
        }
        throw error;
      } finally {
        if (sequence === loadSequence) {
          loading.value = false;
          loadPromise = null;
          loadingDirectory = null;
        }
      }
    })();
    return loadPromise;
  }

  /** 保存到这份状态所属目录，不能使用保存瞬间可能已切换的当前项目。 */
  async function saveNow() {
    if (!state.value) return;
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (!stateDirectory) throw new Error("World State 尚未绑定工作目录");
    const directory = stateDirectory;
    const snapshot = state.value;
    saving.value = true;
    try {
      const files = useWorkspaceFiles(directory);
      const savedAt = await writeWorldState(files, snapshot);
      if (stateDirectory === directory && state.value === snapshot) {
        snapshot.updatedAt = savedAt;
        lastSavedAt.value = savedAt;
      }
    } finally {
      saving.value = false;
    }
  }

  /** debounce 保存 —— 频繁 mutation 时不刷屏 */
  function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void saveNow().catch(error => {
        // 自动保存失败不能静默吞掉；短时间内的重复失败只提示一次。
        const now = Date.now();
        if (now - lastSaveErrorAt < 10000) return;
        lastSaveErrorAt = now;
        ElMessage.error(`World State 保存失败：${error instanceof Error ? error.message : String(error)}`);
      });
    }, saveDebounceMs);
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
    const previousSceneIds = space.characters[id]?.sceneIds ?? [];
    const sceneIds = previousSceneIds.includes(firstSceneId) ? previousSceneIds : [...previousSceneIds, firstSceneId];
    space.characters[id] = { id, name, position, rotation: { x: 0, y: 0, z: 0 }, firstSceneId, sceneIds, lastSnapshotAt: Date.now() };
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

  /** 编辑单个镜头字段：只允许已知镜头卡字段，时长统一夹到 0.2-30 秒。 */
  function updateShotCardField(shotId: string, field: string, value: string) {
    const space = ensureSpace();
    const card = space.shotCards[shotId];
    if (!card) throw new Error(`未找到镜头 ${shotId}`);
    if (field === "durationSeconds") {
      const seconds = Number(value);
      if (!Number.isFinite(seconds) || seconds <= 0) throw new Error("时长必须为正数");
      card.durationSeconds = Math.min(30, Math.max(0.2, seconds));
    } else {
      (card as Record<string, unknown>)[field] = value;
    }
    runConsistency();
    scheduleSave();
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

  // ========== 资产前置 mutation ==========
  type AssetKind = AssetRecord["kind"];

  interface RegisterAssetInput {
    kind: AssetKind;
    ownerId: string;
    path: string;
    semantic?: string;
    status?: AssetRecord["status"];
  }

  /** 唯一资产登记入口：校验归属与路径，写 assets + lineage，不删除旧路径 */
  function registerAsset(input: RegisterAssetInput) {
    const visual = ensureVisual();
    if (!input.kind || !input.ownerId || !input.path) {
      throw Object.assign(new Error("ASSET_REGISTER_INCOMPLETE：资产类型、归属与路径均为必填"), {
        code: "ASSET_REGISTER_INCOMPLETE",
      });
    }
    if (!isSafeAssetPath(input.path)) {
      throw Object.assign(new Error("ASSET_PATH_INVALID：资产路径必须位于工作区内"), { code: "ASSET_PATH_INVALID" });
    }
    const ownerType = input.kind === "sceneImage" ? "scene" : input.kind === "shotVideo" ? "shot" : "character";
    const ownershipError = assertAssetOwnership({ kind: input.kind, ownerType });
    if (ownershipError) throw new Error(ownershipError);
    if (ownerType === "character" && !visual.characters[input.ownerId]) {
      throw new Error(`视觉层找不到角色 ${input.ownerId}`);
    }
    if (ownerType === "scene" && !state.value?.space.scenes[input.ownerId]) {
      throw new Error(`空间层找不到场景 ${input.ownerId}`);
    }
    const id = `${input.kind}:${input.ownerId}:${input.semantic ?? "default"}`;
    const now = Date.now();
    const previous = visual.assets[id];
    const record: AssetRecord = {
      id,
      kind: input.kind,
      ownerId: input.ownerId,
      ownerType,
      path: input.path,
      ...(input.semantic ? { semantic: input.semantic } : {}),
      status: input.status ?? "registered",
      registeredAt: now,
      history: previous
        ? [...previous.history, { path: previous.path, status: previous.status, at: previous.registeredAt ?? now }]
        : [],
    };
    visual.assets[id] = record;
    visual.lineage.push({
      id: crypto.randomUUID(), assetId: id,
      fromVersion: previous ? 1 : 0, toVersion: 1, change: "registered", at: now,
    });
    if (input.kind === "characterBase") registerCharacterLook(input.ownerId, [input.path]);
    scheduleSave();
    return record;
  }

  /** 先经服务端门控，通过后只写 pending，等待用户确认 */
  async function requestLock(id: string) {
    const project = workspaceStore.project;
    if (!project?.directory) throw new Error("请先选择工作目录");
    ensureVisual();
    const gate = await evaluateAssetGate({ directory: project.directory, mode: "lock", characterId: id });
    if (workspaceStore.project?.directory !== project.directory) throw new Error("项目已切换，请重新发起资产判定");
    if (gate.decision === "block") return { decision: "block" as const, gate };
    const char = ensureVisual().characters[id];
    if (!char) throw new Error(`角色 ${id} 不存在`);
    // 已锁定角色只做校验，不回退为待确认，避免打开弹窗或取消操作丢掉锁定信息。
    if (char.assetLock?.state === "locked") return { decision: "allow" as const, gate };
    char.assetLock = { state: "pending", version: char.assetLock?.version ?? 0, confirmed: false };
    scheduleSave();
    return { decision: "allow" as const, gate };
  }

  function confirmLock(id: string, lockedBy?: string) {
    const visual = ensureVisual();
    const char = visual.characters[id];
    if (!char) throw new Error(`角色 ${id} 不存在`);
    const current = char.assetLock;
    if (!current || current.state !== "pending") throw new Error("LOCK_NOT_PENDING：请先通过资产判定");
    const version = current.version + 1;
    const now = Date.now();
    char.assetLock = {
      state: "locked", version, confirmed: true, lockedAt: now,
      ...(lockedBy ? { lockedBy } : {}),
    };
    visual.lineage.push({
      id: crypto.randomUUID(), assetId: `characterLock:${id}`,
      fromVersion: version - 1, toVersion: version, change: "relocked", at: now,
    });
    scheduleSave();
    return char.assetLock;
  }

  function unlockCharacter(id: string, reason: string) {
    if (!reason.trim()) throw new Error("UNLOCK_REASON_REQUIRED：解锁必须填写原因");
    const visual = ensureVisual();
    const char = visual.characters[id];
    if (!char) throw new Error(`角色 ${id} 不存在`);
    const version = char.assetLock?.version ?? 0;
    char.assetLock = { state: "unlocked", version, confirmed: false, note: reason.trim() };
    visual.lineage.push({
      id: crypto.randomUUID(), assetId: `characterLock:${id}`,
      fromVersion: version, toVersion: version, change: "reviewed", note: reason.trim(), at: Date.now(),
    });
    scheduleSave();
  }

  function setCharacterScenes(id: string, sceneIds: string[]) {
    if (!state.value) throw new Error("World State 未加载");
    const character = state.value.space.characters[id];
    if (!character) throw new Error(`角色 ${id} 不存在`);
    const known = new Set(Object.keys(state.value.space.scenes));
    const next = Array.from(new Set(sceneIds.filter(sceneId => known.has(sceneId))));
    // 首次出场场景始终保留，避免门控漏检
    if (character.firstSceneId && !next.includes(character.firstSceneId)) next.unshift(character.firstSceneId);
    character.sceneIds = next;
    scheduleSave();
  }

  /** 镜头引用的角色/场景参考素材：只取已登记或已生成的资产，避免把缺失资产算进引用。 */
  function shotInputAssets(shotId: string) {
    const space = ensureSpace();
    const visual = ensureVisual();
    const card = space.shotCards[shotId];
    const owners = new Set<string>(card?.referencedAssets ?? []);
    if (card?.sceneId) owners.add(card.sceneId);
    return Object.values(visual.assets)
      .filter(asset => owners.has(asset.ownerId) && (asset.status === "generated" || asset.status === "registered"))
      .map(asset => asset.id);
  }

  function createShotVideoTasks(entries: { shotId?: string; sceneId: string; shotIndex: number; durationMs?: number }[]) {
    const visual = ensureVisual();
    const now = Date.now();
    let created = 0;
    for (const entry of entries) {
      const shotId = entry.shotId ?? `${entry.sceneId}#${entry.shotIndex}`;
      const card = ensureSpace().shotCards[shotId];
      const existing = visual.shotVideos[shotId];
      if (existing) {
        // 失败或已过期的任务允许重新排队；其余状态保持原样，避免重复建单。
        if (existing.status !== "failed" && existing.status !== "stale") continue;
        existing.status = "pending";
        delete existing.error;
        delete existing.path;
        existing.inputAssets = shotInputAssets(shotId);
        existing.durationEstimated = entry.durationMs === undefined;
        if (entry.durationMs !== undefined) existing.durationMs = entry.durationMs;
        else delete existing.durationMs;
        if (card?.firstFrameRef) existing.firstFrameRef = card.firstFrameRef;
        else delete existing.firstFrameRef;
        if (card?.lastFrameRef) existing.lastFrameRef = card.lastFrameRef;
        else delete existing.lastFrameRef;
        existing.updatedAt = now;
        created += 1;
        continue;
      }
      visual.shotVideos[shotId] = {
        id: crypto.randomUUID(),
        shotId,
        sceneId: entry.sceneId,
        inputAssets: shotInputAssets(shotId),
        status: "pending",
        ...(card?.firstFrameRef ? { firstFrameRef: card.firstFrameRef } : {}),
        ...(card?.lastFrameRef ? { lastFrameRef: card.lastFrameRef } : {}),
        ...(entry.durationMs !== undefined ? { durationMs: entry.durationMs } : {}),
        durationEstimated: entry.durationMs === undefined,
        createdAt: now,
        updatedAt: now,
        history: [],
      };
      created += 1;
    }
    if (created) scheduleSave();
    return created;
  }

  interface ShotVideoReadback {
    shotId: string;
    path?: string;
    error?: string;
  }

  /** 画布候选产物与镜头任务的唯一匹配入口；长 shotId 优先，且只接受工作区内的视频文件。 */
  function matchShotVideoCandidates(candidates: { label: string; path: string }[]) {
    const visual = ensureVisual();
    const videoExtensions = [".mp4", ".webm", ".mov", ".m4v", ".mkv", ".avi"];
    const isVideo = (path: string) => {
      const clean = path.split(/[?#]/)[0].toLowerCase();
      return videoExtensions.some(extension => clean.endsWith(extension));
    };
    // 只接受工作区相对路径：远程 URL / blob / data 无法被导出接口读取，不能标成已生成。
    const isWorkspacePath = (path: string) => !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(path) && isSafeAssetPath(path);
    // 镜头号以数字结尾，命中后紧跟数字说明是更长镜号（如 #1 撞上 #10），不算匹配。
    const includesShotId = (label: string, id: string) => {
      let from = 0;
      while (true) {
        const index = label.indexOf(id, from);
        if (index < 0) return false;
        const next = label[index + id.length];
        if (next === undefined || !/[0-9]/.test(next)) return true;
        from = index + 1;
      }
    };
    const knownShotIds = Object.keys(visual.shotVideos).sort((left, right) => right.length - left.length);
    const matchedByShot = new Map<string, string>();
    for (const candidate of candidates) {
      if (!isVideo(candidate.path) || !isWorkspacePath(candidate.path)) continue;
      const label = candidate.label.trim();
      const shotId = knownShotIds.find(id => includesShotId(label, id));
      if (shotId && !matchedByShot.has(shotId)) matchedByShot.set(shotId, candidate.path);
    }
    return [...matchedByShot].map(([shotId, path]) => ({ shotId, path }));
  }

  /** 回读镜头产物：只有真实 path 才标 generated；无产物不得判成功 */
  function applyShotVideoReadback(entries: ShotVideoReadback[]) {
    const visual = ensureVisual();
    const now = Date.now();
    let generated = 0;
    let failed = 0;
    for (const entry of entries) {
      const record = visual.shotVideos[entry.shotId];
      if (!record) continue;
      const path = typeof entry.path === "string" && entry.path.trim() ? entry.path.trim() : undefined;
      if (path) {
        record.status = "generated";
        record.path = path;
        record.error = undefined;
        record.updatedAt = now;
        record.history.push({ path, status: "generated", at: now });
        generated += 1;
        continue;
      }
      // 无产物：只有曾进入生成中的镜头才判失败，pending 保持待生成
      if (record.status === "generating") {
        record.status = "failed";
        record.error = entry.error ?? "NO_OUTPUT";
        record.updatedAt = now;
        failed += 1;
      }
    }
    if (generated || failed) scheduleSave();
    return { generated, failed };
  }

  function markAssetStale(assetId: string) {
    const asset = ensureVisual().assets[assetId];
    if (!asset) throw new Error(`资产 ${assetId} 不存在`);
    asset.history.push({ path: asset.path, status: asset.status, at: Date.now() });
    asset.status = "stale";
    scheduleSave();
  }

  function resolveAssetStale(assetId: string) {
    const asset = ensureVisual().assets[assetId];
    if (!asset) throw new Error(`资产 ${assetId} 不存在`);
    asset.status = "registered";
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
    state, loading, saving, loadError, lastSavedAt, issues,
    hasState, spaceLayer, visualLayer, narrativeLayer, timelineShotEntries, continuityIssues, episodeQualityIssues,
    // lifecycle
    load, saveNow, scheduleSave, runConsistency, summary,
    // 空间层
    addScene, upsertCharacter, syncSceneTimeline, inheritShotPose, updateShotCardField,
    // 视觉层
    registerCharacterLook, freezeCharacter, unfreezeCharacter,
    registerAsset, requestLock, confirmLock, unlockCharacter, markAssetStale, resolveAssetStale, setCharacterScenes, createShotVideoTasks, applyShotVideoReadback, matchShotVideoCandidates,
    // 叙事层
    addForeshadowing, addStoryRule,
  };
});
