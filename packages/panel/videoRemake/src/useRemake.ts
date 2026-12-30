import { computed, onMounted, onScopeDispose, ref, shallowRef } from "vue";
import { ElMessageBox } from "element-plus";
import { usePanel, type PanelModelChoice } from "@toonflow/panel-scaffold/runtime";
import { reversePrompt, isShotSettled, needsReverse, prepareShot, resolveModel, resumeShot, submitShot, type AnalysisCache, type PreparedShot, type VideoVersion } from "./generation";
import { canUseImage, type ShotElement } from "./elements";
import { saveReplacement, sourcePath } from "./replacement";
import { openDocument, type Manifest, type Shot } from "./projects";

function message(cause: unknown) {
  return cause instanceof Error ? cause.message : "操作未完成，请重试";
}

function confirmAction(title: string, text: string, action: string) {
  return ElMessageBox.confirm(text, title, { confirmButtonText: action, cancelButtonText: "取消" })
    .then(() => true, () => false);
}

export function useRemake() {
  const { files, media, ai } = usePanel();
  const workspace = files.getWorkspaceFiles();
  const directory = files.directory.value!;
  const project = ref<Manifest>();
  const selected = ref(0);
  const shot = computed(() => project.value?.shots[selected.value]);
  const remaining = computed(() => project.value?.shots.filter(item => !item.elements?.length && !item.pending) ?? []);
  const error = ref("");
  const saveError = ref("");
  const saving = ref(0);
  const job = shallowRef<AbortController>();
  const progress = ref("");
  const percent = ref(0);
  const workingShot = ref("");
  const queued = ref<string[]>([]);
  const phase = ref<"upload" | "analyze" | "reverse" | "plan" | "replace" | "generate" | "batch" | "compose" | "download">();
  let document: Awaited<ReturnType<typeof openDocument>>;
  let latestSave: Promise<void> | undefined;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function open() {
    error.value = "";
    try {
      document = await openDocument(workspace);
      project.value = document.manifest;
    } catch (cause) { error.value = message(cause); }
  }
  onMounted(open);

  function save() {
    clearTimeout(timer);
    timer = undefined;
    saving.value++;
    latestSave = document.save(project.value!).then(() => {
      saveError.value = "";
    }, cause => {
      saveError.value = message(cause);
      throw cause;
    }).finally(() => { saving.value--; });
    return latestSave;
  }

  function persist() {
    // 事件保存失败时保留编辑内容，界面持续显示错误并允许手动重试。
    void save().catch(() => {});
  }

  function scheduleSave() {
    clearTimeout(timer);
    timer = setTimeout(persist, 500);
  }

  function flush() {
    if (timer !== undefined) persist();
  }

  async function beforeClose() {
    flush();
    if (saving.value) await latestSave?.catch(() => {});
    if (!saveError.value) return true;
    return confirmAction("项目未保存", "关闭后将丢失未保存的修改。可以先返回项目复制提示词或重试保存。", "放弃修改并关闭");
  }

  function chooseModel(field: "textModel" | "videoModel", choice: PanelModelChoice) {
    project.value![field] = choice;
    persist();
  }

  function selectVersion(path: string) {
    if (!shot.value || shot.value.selectedPath === path) return;
    shot.value.selectedPath = path;
    persist();
  }

  async function run(kind: NonNullable<typeof phase.value>, action: (signal: AbortSignal) => Promise<void>) {
    if (job.value || disposed || !project.value || (kind !== "download" && saveError.value)) return;
    const controller = new AbortController();
    job.value = controller;
    phase.value = kind;
    error.value = "";
    try {
      if (kind !== "download") {
        flush();
        if (saving.value) await latestSave;
      }
      controller.signal.throwIfAborted();
      await action(controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted && (!saveError.value || kind === "download")) error.value = message(cause);
    } finally {
      queued.value = [];
      progress.value = workingShot.value = "";
      job.value = phase.value = undefined;
    }
  }

  function stop() {
    job.value?.abort();
  }

  onScopeDispose(() => {
    disposed = true;
    stop();
    flush();
  });

  function analyze(file?: File) {
    return run(file ? "upload" : "analyze", async signal => {
      const data = project.value!;
      if (data.shots.length) return;
      if (file) {
        const source = sourcePath(file, media?.maxSourceBytes);
        progress.value = "正在导入原视频";
        await workspace.write(source, file, true, signal);
        signal.throwIfAborted();
        data.source = source;
        await save();
      }
      signal.throwIfAborted();
      if (!data.source) throw new Error("请先上传视频");
      if (!media?.analyzeVideo) throw new Error("当前宿主未提供视频拆镜能力，请更新 Toonflow 后重试");
      phase.value = "analyze";
      percent.value = 0;
      progress.value = "正在读取视频";
      const result = await media.analyzeVideo({
        source: data.source, signal,
        onProgress: (value, label) => {
          percent.value = Math.round(value);
          progress.value = label + " · " + percent.value + "%";
        },
      });
      signal.throwIfAborted();
      if (!result.scenes.length) throw new Error("没有读取到视频画面");
      data.duration = result.duration;
      data.sourceVideoOffset = result.sourceVideoOffset;
      data.width = result.width;
      data.height = result.height;
      data.shots = result.scenes.map(scene => ({ ...scene, id: crypto.randomUUID(), prompt: "", versions: [] }));
      (data.brief ??= { mode: "edit", images: [], request: "" }).scope = data.shots.map(item => item.id);
      await save();
    });
  }

  function reverse(action: "current" | "missing" | "prompt" = "current") {
    const current = shot.value;
    if (!current || (action === "prompt" && (!current.prompt.trim() || current.elements?.length))) return;
    return run("reverse", async signal => {
      const { textModel } = project.value!;
      if (!textModel) throw new Error("请先选择反推模型");
      const allMissing = action === "missing";
      const targets = allMissing ? remaining.value : [current];
      if (!targets.length) return;
      if (allMissing && !await confirmAction("批量反推", `共 ${targets.length} 个镜头，每镜请求一次，按供应商规则计费。有提示词时只发送原文拆解元素，未填时发送采样图片。已有元素或待查询的镜头会跳过。`, "开始反推")) return;
      if (action === "current" && (current.prompt.trim() || current.elements?.length)
        && !await confirmAction("重新反推", "成功后会覆盖当前镜头的提示词、元素和替换图绑定。已生成的版本、素材文件和补充要求都会保留。", "重新反推")) return;
      for (const [index, item] of targets.entries()) {
        signal.throwIfAborted();
        workingShot.value = item.id;
        const existing = action === "current" ? "" : item.prompt.trim();
        progress.value = `正在${existing ? "拆解" : "反推"}镜头 ${item.index} · ${index + 1}/${targets.length}`;
        try {
          const { prompt, elements } = await reversePrompt(ai, directory, textModel, item, signal, existing);
          signal.throwIfAborted();
          if (!existing) item.prompt = prompt;
          item.elements = elements;
          await save();
        } catch (cause) {
          throw new Error(`镜头 ${item.index} 反推失败，${message(cause)}`, { cause });
        }
      }
    });
  }

  function replaceAsset(item: Shot, file: File, element?: ShotElement) {
    if (item.pending || item !== shot.value) return;
    if (element && (!item.elements?.includes(element) || !canUseImage(element.kind))) return;
    return run("replace", async signal => {
      workingShot.value = item.id;
      progress.value = element ? "正在导入替换图" : "正在导入目标视频";
      const path = await saveReplacement(workspace, file, !element, signal);
      signal.throwIfAborted();
      if (element) {
        if (element.text === element.original) element.text = "";
        element.image = path;
      } else item.targetVideo = path;
      await save();
    });
  }

  async function getClip(item: Shot, signal: AbortSignal) {
    if (item.referenceClip) return item.referenceClip;
    if (!media?.clipVideo) throw new Error("当前宿主不支持截取镜头视频，请更新 Toonflow 后重试");
    const { source, sourceVideoOffset } = project.value!;
    progress.value = `正在截取镜头 ${item.index} 的参考视频`;
    const clip = await media.clipVideo({
      source, start: item.start + sourceVideoOffset, end: item.end + sourceVideoOffset, signal,
    });
    signal.throwIfAborted();
    item.referenceClip = clip.path;
    await save();
    return clip.path;
  }

  async function renderShot(item: Shot, signal: AbortSignal, prepared?: PreparedShot) {
    workingShot.value = item.id;
    try {
      let versions: VideoVersion[];
      if (item.pending) {
        versions = await resumeShot(ai, directory, item.pending, signal);
      } else {
        if (!prepared) throw new Error("缺少已确认的视频请求");
        versions = await submitShot(ai, directory, prepared, signal, async task => {
          item.pending = task;
          try { await save(); }
          catch (cause) { item.pending = undefined; throw cause; }
        });
      }
      item.versions.push(...versions);
      item.selectedPath = versions[0].path;
      item.pending = undefined;
      item.retry = undefined;
      item.regenerate = undefined;
      await save();
    } catch (cause) {
      if (item.pending && isShotSettled(cause)) {
        item.pending = undefined;
        item.retry = true;
        await save();
      }
      throw new Error(`镜头 ${item.index}，${message(cause)}`, { cause });
    }
  }

  function generate(item: Shot) {
    return run("generate", async signal => {
      workingShot.value = item.id;
      if (item.pending) {
        progress.value = `镜头 ${item.index} · 正在查询原任务`;
        return renderShot(item, signal);
      }
      const model = project.value!.videoModel;
      if (!model) throw new Error("请选择视频模型");
      progress.value = `镜头 ${item.index} · 正在准备视频`;
      const selected = await resolveModel(ai, model, signal);
      const prepared = await prepareShot(ai, directory, model, selected, item, signal, () => getClip(item, signal));
      if (!await ai.confirmMediaCost({ ...prepared.request, mediaType: "video" }, signal)) return;
      progress.value = `镜头 ${item.index} · 正在生成视频`;
      await renderShot(item, signal, prepared);
    });
  }

  async function prepareBatch(targets: Shot[], signal: AbortSignal, cached?: AnalysisCache) {
    const { videoModel, textModel } = project.value!;
    if (!videoModel) throw new Error("请选择视频模型");
    const selected = await resolveModel(ai, videoModel, signal);
    const prepared = new Map<string, PreparedShot>();
    for (const [index, item] of targets.entries()) {
      signal.throwIfAborted();
      workingShot.value = item.id;
      try {
        if (needsReverse(item)) {
          progress.value = `正在反推镜头 ${item.index} · ${index + 1}/${targets.length}`;
          let result = cached?.get(item.id);
          if (!result) {
            if (!textModel) throw new Error("请先选择反推模型");
            result = await reversePrompt(ai, directory, textModel, item, signal, "");
          }
          signal.throwIfAborted();
          Object.assign(item, result);
          await save();
        }
        progress.value = `正在准备镜头 ${item.index} · ${index + 1}/${targets.length}`;
        prepared.set(item.id, await prepareShot(ai, directory, videoModel, selected, item, signal, () => getClip(item, signal)));
      } catch (cause) {
        throw new Error(`镜头 ${item.index}，${message(cause)}`, { cause });
      }
    }
    workingShot.value = "";
    const requests = [...prepared.values()].map(({ request }) => ({ ...request, mediaType: "video" as const }));
    const prices = [];
    for (const [index, input] of requests.entries()) {
      signal.throwIfAborted();
      progress.value = `正在询价 · ${index + 1}/${requests.length}`;
      prices.push(selected.supportsPrice ? await ai.getMediaPrice(input, signal, true) : null);
    }
    signal.throwIfAborted();
    const total = ai.getMediaPriceTotal(prices);
    const duration = [...prepared.values()].reduce((sum, item) => sum + item.settings.duration, 0);
    const cost = total ? `预计共 ${total}，实际以供应商结算为准。` : "无法取得完整总价，仍会按供应商实际用量扣费。";
    progress.value = "等待确认生成费用";
    if (!await confirmAction("确认批量生成", `使用 ${selected.label || videoModel.modelId} 依次生成 ${targets.length} 个镜头，共 ${duration} 秒。${cost}生成完成后自动合成。`, "确认生成")) return;
    signal.throwIfAborted();
    progress.value = "正在核对整批报价";
    if (await ai.confirmMediaCost(requests, signal, prices)) return prepared;
  }

  async function compose(data: Manifest, signal: AbortSignal) {
    signal.throwIfAborted();
    if (!media?.composeVideo) throw new Error("当前宿主不支持合成，请更新 Toonflow 后重试");
    // 只按项目中的镜头顺序合成，禁止用原片或旧结果补齐未完成的任务。
    const clips = data.shots.map(item => {
      if (item.pending || !item.selectedPath) throw new Error(`镜头 ${item.index} 尚未就绪`);
      return { path: item.selectedPath };
    });
    workingShot.value = "";
    phase.value = "compose";
    progress.value = `正在合成 ${clips.length} 个镜头`;
    const movie = await media.composeVideo({
      clips, signal,
      onProgress(value, label) { progress.value = `${label} · ${Math.round(value)}%`; },
    });
    signal.throwIfAborted();
    (data.movies ??= []).push({ path: movie.path, clips: clips.map(item => item.path) });
    await save();
  }

  function produce(ids: string[], cached?: AnalysisCache) {
    return run("batch", async signal => {
      const data = project.value!;
      if (!media?.composeVideo) throw new Error("当前宿主不支持合成，请更新 Toonflow 后重试");
      if (!data.shots.length || data.shots.length > media.maxComposeClips) {
        throw new Error(`单次合成支持 1 到 ${media.maxComposeClips} 个镜头`);
      }
      const wanted = new Set(ids);
      const targets = data.shots.filter(item => wanted.has(item.id) && !item.pending);
      if (targets.length !== ids.length || data.shots.some(item => !item.pending && !item.selectedPath && !wanted.has(item.id))) {
        throw new Error("镜头状态已变化，请重新确认生成范围");
      }
      const pending = data.shots.filter(item => item.pending);
      // 先保存本轮逐镜决定。中断时保留尚未提交和明确排除的镜头，已发出的请求只按原编号查询。
      for (const item of data.shots) if (!item.pending && item.selectedPath) item.regenerate = wanted.has(item.id);
      await save();
      signal.throwIfAborted();
      queued.value = [...pending, ...targets].map(item => item.id);
      for (const item of pending) {
        signal.throwIfAborted();
        progress.value = `正在查询镜头 ${item.index} 的原任务`;
        await renderShot(item, signal);
        queued.value.shift();
      }
      if (targets.length) {
        const prepared = await prepareBatch(targets, signal, cached);
        if (!prepared) return;
        for (const [index, item] of targets.entries()) {
          signal.throwIfAborted();
          progress.value = `正在生成镜头 ${item.index} · ${index + 1}/${targets.length}`;
          await renderShot(item, signal, prepared.get(item.id));
          queued.value.shift();
        }
      }
      await compose(data, signal);
    });
  }

  function downloadMovie(index: number) {
    return run("download", async signal => {
      const data = project.value!;
      const movie = data.movies?.[index];
      if (movie) await workspace.saveAs(movie.path, `成片${index + 1}.mp4`, signal);
    });
  }

  function detach(item: Shot) {
    return run("generate", async signal => {
      if (!item.pending || !await confirmAction("解除任务关联", "这不会取消供应商的任务。请先核实原任务结果，解除后重新生成可能重复计费。", "解除关联")) return;
      signal.throwIfAborted();
      item.pending = undefined;
      await save();
    });
  }

  function download(item: Shot) {
    return run("download", async signal => {
      const path = item.selectedPath;
      if (!path) return;
      const version = item.versions.findIndex(video => video.path === path) + 1;
      await workspace.saveAs(path, `镜头${item.index}版本${version}.${path.split(".").pop()}`, signal);
    });
  }

  return { project, shot, selected, remaining, phase, workingShot, progress, percent, error, saveError, saving, run, queued, produce, downloadMovie,
    open, analyze, chooseModel, scheduleSave, flush, beforeClose, persist, reverse, replaceAsset, generate, stop, selectVersion, detach, download };
}
