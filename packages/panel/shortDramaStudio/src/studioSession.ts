import { onScopeDispose, reactive, shallowReactive } from "vue";
import { notify } from "./notify";
import { usePanel } from "@toonflow/panel-scaffold/runtime";
import { openDocuments, type Documents } from "./documents";
import { promptNames, readStudio } from "./studioData";
import { textModelHint, type Clip, type ClipJob, type Episode, type GenerationReview, type StudioContext } from "./studioTypes";

type PendingReview = GenerationReview & { id: number; finish(confirmed: boolean): void };

export function errorText(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause);
}

export function clipBusy(ctx: StudioContext, clip: Clip, kind?: ClipJob["kind"]) {
  if (ctx.busy || ctx.signal.aborted || ctx.jobs.edit.has(clip)) return true;
  if (ctx.jobs.prompt.has(clip)) return true;
  if ((!kind || kind === "video") && ctx.jobs.video.has(clip)) return true;
  // shallowReactive Map 迭代返回原始键，须用响应式剧集查找模板传入的分镜代理。
  return ctx.running.size > 0 && ctx.episodes.some(episode => ctx.running.has(episode) && episode.clips.includes(clip));
}

export function episodeBusy(ctx: StudioContext, episode: Episode) {
  return ctx.busy || ctx.signal.aborted || ctx.running.has(episode)
    || episode.clips.some(clip => ctx.unsavedPrompts.has(clip) || ctx.jobs.prompt.has(clip) || ctx.jobs.video.has(clip) || ctx.jobs.edit.has(clip));
}

export function useStudioSession() {
  const { ai, files, db } = usePanel();
  const directory = files.directory.value!;
  const workspace = files.getWorkspaceFiles();
  const lifetime = new AbortController();
  let task: AbortController | undefined;
  let edit: AbortController | undefined;
  let images = new AbortController();
  onScopeDispose(() => {
    lifetime.abort();
    task?.abort();
    edit?.abort();
    images.abort();
  });

  async function load() {
    const [docs, settings] = await Promise.all([openDocuments(workspace), db.read().then(readStudio)]);
    lifetime.signal.throwIfAborted();
    let saving: Promise<void> | undefined;
    let commits = Promise.resolve();
    const reviews = shallowReactive<PendingReview[]>([]);
    const textApprovals = new WeakSet<StudioContext>();
    let reviewId = 0;
    function confirm(review: GenerationReview, signal: AbortSignal) {
      signal.throwIfAborted();
      return new Promise<boolean>(resolve => {
        const cancel = () => pending.finish(false);
        const pending: PendingReview = { ...review, id: ++reviewId, finish(confirmed) {
          const index = reviews.indexOf(pending);
          if (index < 0) return;
          reviews.splice(index, 1);
          signal.removeEventListener("abort", cancel);
          resolve(confirmed && !signal.aborted);
        } };
        reviews.push(pending);
        signal.addEventListener("abort", cancel, { once: true });
      });
    }
    const waiting: (() => void)[] = [];
    // 与 fast 生图队列的默认并发数一致。单张、不同分类的批量和恢复查询共用本项目的槽位。
    let slots = 10;
    function commit(action: () => Promise<void>) {
      const work = commits.then(action);
      commits = work.catch(() => {});
      return work;
    }
    async function snapshot(signal: AbortSignal, refresh = true, models = ctx.models) {
      await saving;
      signal.throwIfAborted();
      if (refresh) ctx.prompts = (await readStudio(await db.read())).prompts;
      signal.throwIfAborted();
      // 顶栏总是替换整个选择对象。同一批任务固定使用提交时的模型、参数和提示词。
      return { ...ctx, models, signal };
    }
    const ctx: StudioContext = shallowReactive<StudioContext>({
      directory, files: workspace, ai,
      models: docs.manifest.models, instruction: docs.manifest.instruction,
      pool: reactive(docs.pool), episodes: reactive(docs.episodes),
      busy: false, signal: lifetime.signal,
      prompts: settings.prompts,
      saveEpisode: docs.saveEpisode,
      reloadDocument(episode) {
        return commit(async () => {
          lifetime.signal.throwIfAborted();
          if (ctx.running.size || ctx.imageJobs.size || Object.values(ctx.jobs).some(jobs => jobs.size)) {
            throw new Error("工作室还有任务在运行，请等任务完成后再读取最新版本");
          }
          if (!episode) return docs.reloadPool(ctx.pool);
          const drafts = new Map(episode.clips.map(clip => [clip.id, ctx.unsavedPrompts.get(clip)]));
          await docs.reloadEpisode(episode);
          for (const clip of episode.clips) {
            const draft = drafts.get(clip.id);
            if (draft && draft.prompt !== clip.prompt) ctx.unsavedPrompts.set(clip, draft);
          }
        });
      },
      running: shallowReactive(new Map()),
      unsavedPrompts: shallowReactive(new WeakMap()),
      jobs: {
        prompt: shallowReactive(new Map()),
        video: shallowReactive(new Map()),
        edit: shallowReactive(new Map()),
      },
      // 切换剧集时保留本轮结果，不写入剧集文件。
      batchResults: { prompt: shallowReactive(new WeakMap()), video: shallowReactive(new WeakMap()) },
      imageJobs: shallowReactive(new Map()),
      stop() { task?.abort("stop"); },
      stopEdit() { edit?.abort("stop"); },
      stopImages() { images.abort("stop"); },
      commitClip: commit,
      savePool(change) {
        // 轮到本次提交时才合并最新资产池，写入成功后再发布到界面。
        return commit(async () => {
          const patch = change();
          await docs.savePool({ ...ctx.pool, ...patch });
          Object.assign(ctx.pool, patch);
        });
      },
      async runImages(assets, prepare) {
        if (lifetime.signal.aborted) return;
        if (images.signal.aborted) images = new AbortController();
        const { signal } = images;
        const batch = assets.filter(asset => {
          if (ctx.imageJobs.has(asset.id)) return false;
          ctx.imageJobs.set(asset.id, "queued");
          return true;
        });
        if (!batch.length) return;
        async function inSlot(work: () => Promise<void>) {
          if (slots) slots--;
          else await new Promise<void>(resolve => waiting.push(resolve));
          try {
            signal.throwIfAborted();
            await work();
          } finally {
            const next = waiting.shift();
            if (next) next();
            else slots++;
          }
        }
        try {
          const job = await snapshot(signal, true, this.models);
          const draw = await prepare(job, batch, inSlot);
          if (!draw) {
            for (const asset of batch) ctx.imageJobs.delete(asset.id);
            return;
          }
          const failures = new Map<string, string[]>();
          await Promise.all(batch.map(async asset => {
            try {
              await inSlot(async () => {
                ctx.imageJobs.set(asset.id, asset.imageTaskId ? "checking" : "generating");
                await draw(asset);
              });
            } catch (error) {
              if (!signal.aborted) {
                const reason = errorText(error);
                const names = failures.get(reason) ?? [];
                names.push(asset.name);
                failures.set(reason, names);
              }
            } finally {
              ctx.imageJobs.delete(asset.id);
            }
          }));
          if (failures.size && !signal.aborted) {
            const messages = [...failures].map(([reason, names]) =>
              (names.length > 1 ? names.length + " 张图片生成失败" : names[0]) + "：" + reason);
            notify("error", messages.slice(0, 3).join("。") + (messages.length > 3 ? "。其余错误请查看资产卡片" : ""));
          }
        } catch (error) {
          for (const asset of batch) ctx.imageJobs.delete(asset.id);
          if (!signal.aborted) notify("error", errorText(error));
        }
      },
      async run(action, scope) {
        if (lifetime.signal.aborted) return;
        if (scope === "independent") {
          try { await action({ ...ctx, signal: lifetime.signal }); }
          catch (error) { if (!lifetime.signal.aborted) notify("error", errorText(error)); }
          return;
        }
        // 失焦先于点击触发。等待前一份分镜快照提交后再读取、生成，不在点击前禁用按钮。
        if (scope === "quiet") {
          const save = () => action(ctx);
          const current = saving ? saving.then(save, save) : Promise.resolve().then(save);
          saving = current;
          try { await current; }
          catch (error) {
            if (lifetime.signal.aborted) return;
            notify("error", errorText(error));
          } finally {
            if (saving === current) saving = undefined;
          }
          return;
        }
        if (ctx.signal.aborted || ctx.busy) return;
        if (scope && "clips" in scope && scope.clips.some(clip => clipBusy(ctx, clip, scope.kind))) return;
        if (scope && "episodes" in scope && scope.episodes.some(episode => episodeBusy(ctx, episode))) return;
        // 弹窗里的“停止生成”只取消本次填词，不影响后台的剧集、片段任务。
        const controller = scope ? (task ??= new AbortController()) : (edit = new AbortController());
        if (!scope) ctx.busy = true;
        else {
          ctx.signal = controller.signal;
          if ("clips" in scope) for (const clip of scope.clips) ctx.jobs[scope.kind].set(clip, scope);
          else for (const episode of scope.episodes) ctx.running.set(episode, scope);
        }
        try {
          const job = await snapshot(controller.signal, scope?.kind !== "edit");
          job.signal.throwIfAborted();
          // 点击前触发的失焦保存可能刚刚失败，整集运行和重新拆分也要在等待后复核。
          if (scope && scope.kind !== "edit") {
            const unsaved = (clip: Clip) => ctx.unsavedPrompts.has(clip) && !(scope.kind === "video" && clip.media?.pending);
            const blocked = "clips" in scope ? scope.clips.some(unsaved) : scope.episodes.some(item => item.clips.some(unsaved));
            if (blocked) throw new Error("有提示词尚未保存，请展开对应片段并保存后再操作");
          }
          await action(job);
        } catch (error) {
          if (controller.signal.aborted || lifetime.signal.aborted) return;
          notify("error", errorText(error));
        } finally {
          if (!scope) {
            ctx.busy = false;
            edit = undefined;
          } else if ("clips" in scope) {
            const jobs = ctx.jobs[scope.kind];
            for (const clip of scope.clips) if (jobs.get(clip) === scope) jobs.delete(clip);
          } else {
            for (const episode of scope.episodes) if (ctx.running.get(episode) === scope) ctx.running.delete(episode);
          }
          if (!ctx.running.size && !ctx.jobs.prompt.size && !ctx.jobs.video.size && !ctx.jobs.edit.size) {
            task = undefined;
            ctx.signal = lifetime.signal;
          }
        }
      },
      async confirmText(title, target, warning) {
        if (this === ctx) throw new Error("请重新发起生成任务");
        const selected = this.models.prompt;
        if (!selected) throw new Error(textModelHint);
        const model = (await ai.getModels(this.signal)).find(item => item.providerId === selected.providerId &&
          (item.providerId === "multiTenant" ? item.routeId ?? item.modelId : item.modelId) === selected.modelId);
        if (!model) throw new Error("文本模型不可用，请重新选择");
        if (!await confirm({ title, target, warning, model }, this.signal)) return false;
        // 授权只属于这次操作的快照。多轮工具调用共用一次确认，不授权工作室或下一批任务。
        textApprovals.add(this);
        return true;
      },
      confirmMedia(review) {
        if (!review.items.length) throw new Error("没有可生成的任务");
        return confirm(review, this.signal);
      },
      async generate(key, prompt, tools, variables = {}) {
        if (!textApprovals.has(this)) throw new Error("请先确认文本模型调用费用");
        const { models, prompts, signal } = this;
        signal.throwIfAborted();
        const model = models.prompt;
        if (!model) throw new Error(textModelHint);
        let systemPrompt = prompts[key].replace(/\{([a-zA-Z]+)\}/g, (original, name) =>
          Object.hasOwn(variables, name) ? variables[name] : original);
        if (key === "assetImage") {
          if (models.imageStyle?.trim()) systemPrompt += "\n\n项目画风：\n" + models.imageStyle;
          if (ctx.instruction.trim()) systemPrompt += "\n\n项目附加要求：\n" + ctx.instruction;
        }
        if (key === "extractAssetIds" && variables.assetsBlock) systemPrompt += "\n\n## 本次可用资产库\n" + variables.assetsBlock;
        const result = await ai.generate({
          providerId: model.providerId, modelId: model.modelId, thinkingLevel: model.thinkingLevel,
          systemPrompt, tools, directory, prompt, signal,
        });
        signal.throwIfAborted();
        if (!tools?.length && !result.text.trim()) throw new Error(promptNames[key] + "未返回内容");
        return result.text.trim();
      },
    });
    return { ctx, docs, reviews };
  }

  return { load };
}

export type Session = { ctx: StudioContext; docs: Documents; reviews: PendingReview[] };

export function saveEdit(ctx: StudioContext, episode: Episode, patch: Partial<Episode>) {
  return ctx.commitClip(async () => {
    await ctx.saveEpisode({ ...episode, ...patch });
    Object.assign(episode, patch);
  });
}
