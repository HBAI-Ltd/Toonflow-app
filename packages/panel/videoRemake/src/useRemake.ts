import { computed, onMounted, onScopeDispose, ref, shallowRef } from "vue";
import { ElMessageBox } from "element-plus";
import { usePanel, type PanelModelChoice } from "@toonflow/panel-scaffold/runtime";
import { generateShot, isShotSettled, resumeShot, reversePrompt } from "./generation";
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
  const remaining = computed(() => project.value?.shots.filter(item => !item.prompt.trim()).length ?? 0);
  const error = ref("");
  const saveError = ref("");
  const saving = ref(0);
  const job = shallowRef<AbortController>();
  const progress = ref("");
  const percent = ref(0);
  const workingShot = ref("");
  const phase = ref<"upload" | "analyze" | "reverse" | "generate" | "download">();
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

  function editPrompt(value: string) {
    if (!shot.value || value === shot.value.prompt) return;
    shot.value.prompt = value;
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
        const extension = file.name.split(".").pop()?.toLowerCase();
        if (!extension || !["mp4", "m4v", "mov", "webm", "mkv", "avi", "ts"].includes(extension) || !file.size) {
          throw new Error("请选择有效的 MP4、MOV、M4V、WebM、MKV、AVI 或 TS 视频");
        }
        if (media?.maxSourceBytes && file.size > media.maxSourceBytes) throw new Error(`原视频不能超过 ${media.maxSourceBytes / 1024 / 1024} MB`);
        progress.value = "正在导入原视频";
        const source = "assets/source/" + crypto.randomUUID() + "." + extension;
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
      await save();
    });
  }

  function reverse(allMissing = false) {
    const current = shot.value;
    if (!current) return;
    return run("reverse", async signal => {
      const { textModel, shots } = project.value!;
      if (!textModel) throw new Error("请选择支持图片理解的反推模型");
      const targets = allMissing ? shots.filter(item => !item.prompt.trim()) : [current];
      if (!targets.length) return;
      if (allMissing && !await confirmAction("反推未填写的镜头", `将按顺序向所选模型发送 ${targets.length} 个镜头的采样图片，每镜请求一次。已填写的提示词会保留，费用由模型供应商收取。`, "开始反推")) return;
      if (!allMissing && targets[0].prompt.trim() && !await confirmAction("重新反推", "模型返回有效结果后，将替换当前镜头的提示词。", "替换")) return;
      for (const [index, item] of targets.entries()) {
        signal.throwIfAborted();
        workingShot.value = item.id;
        progress.value = `正在反推镜头 ${item.index} · ${index + 1}/${targets.length}`;
        try {
          const prompt = await reversePrompt(ai, directory, textModel, item, signal);
          signal.throwIfAborted();
          item.prompt = prompt;
          await save();
        } catch (cause) {
          throw new Error(`镜头 ${item.index} 反推失败，${message(cause)}`, { cause });
        }
      }
    });
  }

  function generate(item: Shot) {
    return run("generate", async signal => {
      const model = project.value!.videoModel;
      workingShot.value = item.id;
      progress.value = `镜头 ${item.index} · ${item.pending ? "正在查询原任务" : "正在生成视频"}`;
      if (!item.pending && !model) throw new Error("请选择视频模型");
      try {
        const versions = item.pending
          ? await resumeShot(ai, directory, item.pending, signal)
          : await generateShot(ai, directory, model!, item, signal, async task => {
            item.pending = task;
            try { await save(); }
            catch (cause) { item.pending = undefined; throw cause; }
          });
        if (!versions) return;
        item.versions.push(...versions);
        item.selectedPath = versions[0].path;
        item.pending = undefined;
        await save();
      } catch (cause) {
        if (item.pending && isShotSettled(cause)) {
          item.pending = undefined;
          await save();
        }
        throw new Error(`镜头 ${item.index}，${message(cause)}`, { cause });
      }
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

  return { project, shot, selected, remaining, phase, workingShot, progress, percent, error, saveError, saving,
    open, analyze, chooseModel, editPrompt, flush, beforeClose, persist, reverse, generate, stop, selectVersion, detach, download };
}
