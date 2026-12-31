import { episodeAssets, extractAssets } from "./assets";
import { isRecord } from "./projects";
import { errorText, saveEdit } from "./studioSession";
import { textModelHint, modelTool, videoModelHint, type Clip, type Episode, type StudioContext } from "./studioTypes";
import { replaceMentions } from "./mentions";
import { promptLimits, videoModel } from "./videoModel";

export function newClip(content: string, duration: number): Clip {
  return { id: crypto.randomUUID(), content, duration, prompt: "", promptHistory: [] };
}

export async function videoDurations(ctx: StudioContext) {
  const { videoRatio, videoSize } = ctx.models;
  const model = await videoModel(ctx);
  if (!model) return [];
  const choices = model.durationResolutionMap?.filter(row =>
    (!videoSize || row.resolution.includes(videoSize)) && (!videoRatio || ctx.ai.getVideoRatios([row]).includes(videoRatio)));
  if (model.durationResolutionMap?.length && !choices?.length) throw new Error("请在顶栏重新选择视频比例和分辨率");
  return [...new Set(choices?.flatMap(row => row.duration).filter(n => n > 0))].sort((a, b) => a - b);
}

export async function splitEpisode(ctx: StudioContext, episode: Episode) {
  if (episode.clips.some(c => c.media?.pending)) throw new Error("请先等待视频任务完成");
  const times = await videoDurations(ctx);
  const min = times[0] ?? 4;
  const max = times.at(-1) ?? 15;
  const lines = episode.content.replace(/\s*(?=[△【])|(?<=】)\s*|\s+(?=[\u4e00-\u9fa5]{1,6}(?:（[^）]*）)?[：:])/g, "\n")
    .split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const numbered = () => lines.map((line, index) => "[" + index + "] " + line).join("\n");
  let draft: Clip[] | undefined;
  let confirmed: Clip[] = [];
  const integer = { type: "integer", minimum: 0 };
  const segment = {
    type: "object", properties: {
      lines: { type: "array", items: integer, minItems: 1 },
      duration: { type: "number", minimum: min, maximum: max, ...(times.length ? { enum: times } : {}) },
    }, required: ["lines", "duration"], additionalProperties: false,
  };
  // 与 V1 的 splitContent 一样，模型只提交行号和时长，最终文字完全取自本集原文。
  await ctx.generate("splitScript", numbered(), [
    modelTool("splitLine", "按原文切分一行并返回重排后的行号", {
      line: integer, pieces: { type: "array", items: { type: "string" }, minItems: 2 },
    }, ({ line, pieces }) => {
      if (typeof line !== "number" || !Number.isInteger(line) || !lines[line]) return "行号无效";
      if (!Array.isArray(pieces) || pieces.length < 2 || pieces.length > lines[line].length
        || !pieces.every(piece => typeof piece === "string" && piece.trim()) || pieces.join("") !== lines[line]) {
        return "切片拼接后必须和原文完全相同：" + lines[line];
      }
      lines.splice(line, 1, ...pieces.map(piece => piece.trim()));
      draft = undefined;
      confirmed = [];
      return numbered();
    }),
    modelTool("submitSegments", "提交顺序递增的原文行号及每个片段的时长，核对预览和遗漏", {
      segments: { type: "array", items: segment, minItems: 1 },
    }, ({ segments }) => {
      draft = undefined;
      confirmed = [];
      if (!Array.isArray(segments) || !segments.length) return "请提交片段";
      let last = -1;
      const result: Clip[] = [];
      const omitted = new Set(lines.keys());
      for (const item of segments) {
        if (!isRecord(item) || !Array.isArray(item.lines) || !item.lines.length) return "片段缺少行号";
        const seconds = item.duration;
        if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < min || seconds > max
          || times.length && !times.includes(seconds)) return "请使用支持的时长：" + (times.length ? times.join("、") : min + " 至 " + max);
        for (const index of item.lines) {
          if (!Number.isInteger(index) || !lines[index] || index <= last) return "行号不存在、重复或顺序错误：" + index;
          last = index;
          omitted.delete(index);
        }
        result.push(newClip(item.lines.map(index => lines[index]).join("\n"), seconds));
      }
      draft = result;
      return {
        preview: result.map(({ content, duration }) => ({ content, duration })),
        omitted: [...omitted].map(index => lines[index]), next: "核对无误后调用 confirmSegments，有遗漏请重新提交",
      };
    }),
    modelTool("confirmSegments", "确认最近提交的片段", {}, () => {
      if (!draft) return "需要先提交有效的片段预览";
      confirmed = draft;
      return "已确认，拆分完成";
    }),
  ], {
    minTime: String(min), maxTime: String(max),
    durationOptions: times.length ? times.join("、") + " 秒" : "上述范围内的合理秒数",
  });
  ctx.signal.throwIfAborted();
  if (!confirmed.length) throw new Error("模型未确认分镜，请使用支持工具调用的文本模型重试");
  await saveEdit(ctx, episode, { clips: confirmed, error: undefined, runStep: "prompt" });
}

function assetBlock(ctx: StudioContext, episode: Episode, limits: ReturnType<typeof promptLimits>) {
  const items = episodeAssets(ctx.pool, episode);
  const rows: string[] = [];
  // 分镜可以先于出图生成。沿用编辑器的造型编号，出图后无需重写标签。
  if (limits.maxImageCount !== "0") {
    const labels = { outfit: "人物", scene: "场景", prop: "道具" };
    for (const item of items) {
      rows.push(`${labels[item.kind]} A${item.id} ${item.name}${item.path ? "" : "（待补图）"}：${item.description}`);
    }
    for (const shot of ctx.pool.screenshots) rows.push(`截图 S${shot.id} ${shot.name}`);
  }
  if (limits.maxAudioCount !== "0") {
    for (const item of items) {
      if (item.audioPath) rows.push(`音频 T${item.id} ${item.name}：${item.voice ?? ""}`);
    }
  }
  return rows.join("\n") || "无";
}

export function promptPreview(ctx: StudioContext, episode: Episode, text: string) {
  const assets = episodeAssets(ctx.pool, episode);
  return replaceMentions(text, id => {
    const name = id[0] === "S" ? ctx.pool.screenshots.find(item => "S" + item.id === id)?.name
      : assets.find(item => item.id === Number(id.slice(1)))?.name;
    return "@" + (name ?? id) + (id[0] === "T" ? "音色" : "");
  });
}

function validatePrompt(ctx: StudioContext, episode: Episode, value: unknown) {
  if (typeof value !== "string" || !value.trim()) throw new Error("分镜提示词为空");
  const refs = new Set(episodeAssets(ctx.pool, episode).flatMap(a => a.audioPath ? ["A" + a.id, "T" + a.id] : ["A" + a.id]));
  for (const shot of ctx.pool.screenshots) refs.add("S" + shot.id);
  const text = replaceMentions(value, id => {
    if (!refs.has(id)) throw new Error("提示词引用了本集不可用的素材 " + id);
    return "@" + id;
  });
  if (!text.trim()) throw new Error("分镜提示词没有正文");
  return value.trim();
}

export function saveClip(ctx: StudioContext, episode: Episode, clip: Clip, changes: Partial<Clip>) {
  return ctx.commitClip(async () => {
    if (!episode.clips.includes(clip)) throw new Error("该分镜已变更，请重新打开");
    const next = { ...clip, ...changes };
    if (changes.prompt !== undefined) {
      next.error = undefined;
      next.prompt = changes.prompt === "" ? "" : validatePrompt(ctx, episode, changes.prompt);
      if (clip.prompt && next.prompt !== clip.prompt) next.promptHistory = [clip.prompt, ...clip.promptHistory.filter(p => p !== clip.prompt)];
    }
    await ctx.saveEpisode({ ...episode, clips: episode.clips.map(item => item === clip ? next : item) });
    Object.assign(clip, next);
  });
}

export async function refinePrompt(ctx: StudioContext, episode: Episode, clip: Clip, instruction: string) {
  if (!instruction || !clip.prompt) throw new Error("请填写提示词和优化要求");
  const entry = { instruction, before: clip.prompt, createdAt: Date.now() };
  const history = clip.refinements ?? [];
  let result: string;
  try {
    const limits = promptLimits(await videoModel(ctx));
    const response = await ctx.generate("refinePrompt", "分镜原文：\n" + clip.content
      + "\n片段时长：" + clip.duration + " 秒\n本集资产库：\n" + assetBlock(ctx, episode, limits)
      + "\n当前分镜提示词：\n" + clip.prompt + "\n优化要求：\n" + instruction, undefined, limits);
    result = validatePrompt(ctx, episode, response);
  } catch (cause) {
    ctx.signal.throwIfAborted();
    await saveClip(ctx, episode, clip, { refinements: [{ ...entry, error: errorText(cause) }, ...history] });
    throw cause;
  }
  await saveClip(ctx, episode, clip, { refinements: [{ ...entry, result }, ...history] });
}

export async function writePrompt(ctx: StudioContext, episode: Episode, clip: Clip) {
  let prompt: string;
  try {
    const limits = promptLimits(await videoModel(ctx));
    const raw = await ctx.generate("videoPrompt",
      "全集剧本（仅供理解上下文，禁止从中提取情节或台词）：\n" + episode.content
      + "\n分段剧本内容（只演绎这部分）：\n" + clip.content + (ctx.instruction ? "\n附加指令：\n" + ctx.instruction : ""),
      undefined, {
        assetsBlock: assetBlock(ctx, episode, limits), videoTime: String(clip.duration), videoStyle: ctx.models.videoStyle || "写实通用", ...limits,
      });
    let value: unknown;
    try {
      value = JSON.parse(raw.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi, "")).prompt;
    } catch { throw new Error("模型未返回包含 prompt 字段的 JSON"); }
    prompt = validatePrompt(ctx, episode, value);
  } catch (cause) {
    if (!ctx.signal.aborted) {
      await saveClip(ctx, episode, clip, { error: errorText(cause) });
    }
    throw cause;
  }
  await saveClip(ctx, episode, clip, { prompt });
}

type Progress = (episode: Episode, message: string) => void;
async function generatePrompts(ctx: StudioContext, episode: Episode, progress: Progress) {
  const failed: string[] = [];
  for (const [i, clip] of episode.clips.entries()) {
    ctx.signal.throwIfAborted();
    if (clip.prompt) continue;
    progress(episode, "正在生成提示词 " + (i + 1) + "/" + episode.clips.length);
    try { await writePrompt(ctx, episode, clip); }
    catch (error) { ctx.signal.throwIfAborted(); failed.push("分镜 " + (i + 1) + "：" + errorText(error)); }
  }
  if (failed.length) throw new Error(failed.join("，"));
}

export function needsRerun(episode: Episode) {
  return episode.clips.length > 0 && (!episode.runStep || episode.runStep === "prompt" && episode.clips.every(clip => !!clip.prompt));
}

export async function runEpisodes(ctx: StudioContext, episodes: Episode[], progress: Progress) {
  if (!ctx.models.prompt) throw new Error(textModelHint);
  if (!await videoModel(ctx)) throw new Error(videoModelHint);
  const errors: string[] = [];
  for (const episode of [...episodes].sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }))) {
    ctx.signal.throwIfAborted();
    try {
      const restart = needsRerun(episode);
      const reset = !episode.runStep || restart;
      if (reset || episode.runStep === "assets") progress(episode, "正在提取并匹配资产");
      // 完成后再次运行从头开始，失败或中断的任务沿用上次已保存的步骤。
      // 重新拆分成功前保留原分镜，文件或模型请求失败不会清空原片段。
      if (reset) {
        await saveEdit(ctx, episode, { runStep: "assets", assetsReady: false, error: undefined });
      }
      if (episode.runStep === "assets") {
        await extractAssets(ctx, [episode], restart);
        await saveEdit(ctx, episode, { runStep: "split", error: undefined });
      }
      if (episode.runStep === "split") {
        progress(episode, "正在拆分剧本");
        await splitEpisode(ctx, episode);
      }
      await generatePrompts(ctx, episode, progress);
      await saveEdit(ctx, episode, { runStep: undefined, error: undefined });
    } catch (cause) {
      ctx.signal.throwIfAborted();
      const error = errorText(cause);
      await saveEdit(ctx, episode, { error });
      errors.push(episode.name + "：" + error);
    } finally {
      ctx.running.delete(episode);
      progress(episode, "");
    }
  }
  if (errors.length) throw new Error(errors.join("，"));
}
