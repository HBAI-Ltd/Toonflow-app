import { join } from "node:path";
import { mkdir, rm, stat, writeFile } from "@toonflow/file";
import { isSafeAssetPath, type WorldState } from "@toonflow/world-state";
import { collectExportWarnings, type ExportManifestWarning } from "@toonflow/harness/exportRunner";
import { readWorldState } from "@/utils/worldState";
import { prepareWorkspaceFfmpeg } from "@/utils/ffmpeg";
import { synthesizeDialogue, type DialogueTtsOptions } from "@/utils/pipeline/dialogueTts";
import { planComposeTimeline, type SubtitleCue } from "./composeTimeline";

// ACT: 成片合成 = 镜头视频顺序拼接 + 统一编码 + 字幕/AIGC 标识烧录 + 可选 BGM 混音。
// 输入不齐时明确缺镜，不用部分镜头、占位画面或无来源音频冒充成片。

export interface ComposeVideoOptions {
  width?: number;
  height?: number;
  fps?: number;
  /** 工作区相对路径；提供时循环铺满成片并淡出 */
  bgmPath?: string;
  /** BGM 音量 0-1，默认 0.3 */
  bgmVolume?: number;
  /** 对白 TTS 配置；提供时按镜头卡 dialogue 合成并混入 */
  tts?: Omit<DialogueTtsOptions, "signal">;
  /** 旁白 TTS 配置；有旁白的镜头都会合成 */
  narrationTts?: Omit<DialogueTtsOptions, "signal">;
  /** 对白音量 0-1，默认 1 */
  ttsVolume?: number;
  /** 旁白音量 0-1，默认 1 */
  narrationVolume?: number;
  /** 字幕字号缩放 0.6-1.8，默认 1 */
  subtitleScale?: number;
  /** 字幕位置，默认底部 */
  subtitlePosition?: "top" | "middle" | "bottom";
  /** 字幕颜色，默认 #FFFFFF */
  subtitleColor?: string;
  signal?: AbortSignal;
}

export interface ComposeVideoResult {
  videoPath: string;
  durationMs: number;
  width: number;
  height: number;
  fps: number;
  shotCount: number;
  /** 对白/旁白字幕 sidecar；没有文字镜头时不生成 */
  subtitlePath?: string;
  subtitleCount: number;
  aigcLabel: boolean;
  /** 实际混入的 BGM 工作区相对路径 */
  bgmPath?: string;
  /** 实际混入的对白镜头数 */
  ttsCount: number;
  /** 实际混入的旁白镜头数 */
  narrationTtsCount: number;
  warnings: ExportManifestWarning[];
}

interface ShotClip {
  shotId: string;
  path: string;
  /** 对白原文，供 TTS 使用 */
  dialogue: string;
  /** 旁白原文，供无对白镜头 TTS 使用 */
  narration: string;
  /** 字幕文本：对白优先，缺失时用旁白 */
  text: string;
  plannedDurationMs?: number;
}

function even(value: number) {
  return Math.max(2, Math.round(value / 2) * 2);
}

function orderedShotIds(state: WorldState) {
  const seen = new Set<string>();
  const ids: string[] = [];
  const cardIds = new Set(Object.keys(state.space.shotCards));
  const grouped = new Map<string, typeof state.space.timeline>();
  for (const point of state.space.timeline) {
    const list = grouped.get(point.sceneId) ?? [];
    list.push(point);
    grouped.set(point.sceneId, list);
  }
  const sceneOrder = new Map(Object.keys(state.space.scenes).map((id, index) => [id, index]));
  const sceneIds = [...grouped.keys()].sort((left, right) =>
    (sceneOrder.get(left) ?? Number.MAX_SAFE_INTEGER) - (sceneOrder.get(right) ?? Number.MAX_SAFE_INTEGER));
  for (const sceneId of sceneIds) {
    const points = grouped.get(sceneId)!;
    points.sort((left, right) => left.shotIndex - right.shotIndex);
    // timeline 镜号按 1 开始，镜头卡按 0 开始；按场景识别基准，兼容旧数据。
    const minIndex = Math.min(...points.map(point => point.shotIndex));
    const shift = minIndex === 1 && cardIds.has(`${sceneId}#0`) ? 1 : 0;
    for (const point of points) {
      const shotId = `${sceneId}#${point.shotIndex - shift}`;
      if (seen.has(shotId)) continue;
      seen.add(shotId);
      ids.push(shotId);
    }
  }
  if (ids.length) return ids;
  const fallbackOrder = sceneOrder;
  return Object.values(state.space.shotCards)
    .sort((left, right) =>
      (fallbackOrder.get(left.sceneId) ?? Number.MAX_SAFE_INTEGER) - (fallbackOrder.get(right.sceneId) ?? Number.MAX_SAFE_INTEGER)
      || left.shotIndex - right.shotIndex)
    .map(card => card.shotId);
}

async function fileExists(path: string) {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

async function readDurationMs(ffprobe: string, path: string, signal?: AbortSignal) {
  const child = Bun.spawn([ffprobe, "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", path], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    windowsHide: true,
    ...(signal ? { signal } : {}),
  });
  const text = await new Response(child.stdout).text();
  const code = await child.exited;
  const seconds = Number(text.trim());
  return code === 0 && Number.isFinite(seconds) ? Math.round(seconds * 1000) : 0;
}

function assTime(ms: number) {
  const centiseconds = Math.max(0, Math.round(ms / 10));
  const h = Math.floor(centiseconds / 360000);
  const m = Math.floor(centiseconds / 6000) % 60;
  const s = Math.floor(centiseconds / 100) % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(centiseconds % 100).padStart(2, "0")}`;
}

function srtTime(ms: number) {
  const value = Math.max(0, Math.round(ms));
  const h = Math.floor(value / 3600000);
  const m = Math.floor(value / 60000) % 60;
  const s = Math.floor(value / 1000) % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(value % 1000).padStart(3, "0")}`;
}

function escapeAss(text: string) {
  return text.replace(/[{}]/g, "").replace(/\r?\n/g, "\\N").trim();
}

function assColor(hex: string) {
  const normalized = /^#[0-9a-f]{6}$/i.test(hex) ? hex.slice(1) : "FFFFFF";
  const red = normalized.slice(0, 2);
  const green = normalized.slice(2, 4);
  const blue = normalized.slice(4, 6);
  return `&H00${blue}${green}${red}`.toUpperCase();
}

function buildAss(input: {
  width: number;
  height: number;
  cues: SubtitleCue[];
  labelEndMs: number;
  fontScale: number;
  position: "top" | "middle" | "bottom";
  color: string;
}) {
  const fontName = process.platform === "win32" ? "Microsoft YaHei" : process.platform === "darwin" ? "PingFang SC" : "Noto Sans CJK SC";
  const subtitleSize = Math.max(16, Math.round(input.height * 0.045 * input.fontScale));
  const labelSize = Math.max(14, Math.round(input.height * 0.04));
  const marginX = Math.max(12, Math.round(input.width * 0.05));
  const marginV = Math.max(20, Math.round(input.height * 0.06));
  const alignment = input.position === "top" ? 8 : input.position === "middle" ? 5 : 2;
  const primaryColour = assColor(input.color);
  const events = [
    `Dialogue: 1,${assTime(0)},${assTime(input.labelEndMs)},Aigc,,0,0,0,,AI生成 · Toonflow`,
    ...input.cues.map(cue =>
      `Dialogue: 0,${assTime(cue.startMs)},${assTime(cue.endMs)},Default,,0,0,0,,${escapeAss(cue.text)}`),
  ];
  return [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${input.width}`,
    `PlayResY: ${input.height}`,
    "WrapStyle: 2",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Default,${fontName},${subtitleSize},${primaryColour},&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,1,${alignment},${marginX},${marginX},${marginV},1`,
    `Style: Aigc,${fontName},${labelSize},&H00FFFFFF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,2,1,8,${marginX},${marginX},${marginV},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...events,
    "",
  ].join("\n");
}

function buildSrt(cues: SubtitleCue[]) {
  return cues
    .map((cue, index) => `${index + 1}\n${srtTime(cue.startMs)} --> ${srtTime(cue.endMs)}\n${cue.text.trim()}\n`)
    .join("\n");
}

export async function composeEpisodeVideo(directory: string, options: ComposeVideoOptions = {}): Promise<ComposeVideoResult> {
  const info = await stat(directory).catch(() => null);
  if (!info?.isDirectory()) throw Object.assign(new Error("导出目录不存在"), { code: "EXPORT_ASSET_MISSING" });

  const state = await readWorldState(join(directory, "worldState.json")).catch(error => {
    throw Object.assign(new Error(error instanceof Error ? error.message : "worldState.json 不可用"), { code: "EXPORT_ASSET_MISSING" });
  });
  const shotIds = orderedShotIds(state);
  if (!shotIds.length) throw Object.assign(new Error("没有可用镜头，无法合成成片"), { code: "EXPORT_ASSET_MISSING" });

  const clips: ShotClip[] = [];
  const missing: string[] = [];
  for (const shotId of shotIds) {
    const record = state.visual.shotVideos[shotId];
    if (!record?.path || record.status !== "generated" || !isSafeAssetPath(record.path) || !(await fileExists(join(directory, record.path)))) {
      missing.push(shotId);
      continue;
    }
    const card = state.space.shotCards[shotId];
    const dialogue = typeof card?.dialogue === "string" ? card.dialogue.trim() : "";
    const narration = typeof card?.narration === "string" ? card.narration.trim() : "";
    const text = [card?.dialogue, card?.narration]
      .map(value => (typeof value === "string" ? value.trim() : ""))
      .filter(Boolean)
      .join(" / ");
    clips.push({
      shotId,
      path: record.path,
      dialogue,
      narration,
      text,
      ...(card && card.durationSeconds > 0 ? { plannedDurationMs: Math.round(card.durationSeconds * 1000) } : {}),
    });
  }
  if (missing.length) {
    throw Object.assign(new Error(`还有 ${missing.length} 个镜头缺少可用视频`), { code: "EXPORT_VIDEO_MISSING", missingShots: missing });
  }
  const bgmPath = options.bgmPath?.trim() ?? "";
  const bgmVolume = Number.isFinite(options.bgmVolume) ? Math.min(1, Math.max(0, options.bgmVolume!)) : 0.3;
  const ttsVolume = Number.isFinite(options.ttsVolume) ? Math.min(1, Math.max(0, options.ttsVolume!)) : 1;
  const narrationVolume = Number.isFinite(options.narrationVolume) ? Math.min(1, Math.max(0, options.narrationVolume!)) : 1;
  if (bgmPath && (!isSafeAssetPath(bgmPath) || !(await fileExists(join(directory, bgmPath))))) {
    throw Object.assign(new Error(`BGM 文件不存在或路径不合法：${bgmPath}`), { code: "EXPORT_BGM_MISSING" });
  }

  const width = even(options.width ?? 1080);
  const height = even(options.height ?? 1920);
  const fps = Math.max(1, Math.round(options.fps ?? 30));
  const paths = await prepareWorkspaceFfmpeg(options.signal);
  options.signal?.throwIfAborted();

  const videoDurations: number[] = [];
  for (const clip of clips) {
    const measured = await readDurationMs(paths.ffprobe, join(directory, clip.path), options.signal);
    videoDurations.push(measured > 0 ? measured : (clip.plannedDurationMs ?? 0));
  }

  // 对白 TTS：只合成有 dialogue 的镜头，按文本/模型/音色缓存到 assets/tts。
  const ttsClips = options.tts
    ? await synthesizeDialogue(
      directory,
      clips.filter(clip => clip.dialogue).map(clip => ({ shotId: clip.shotId, text: clip.dialogue })),
      { ...options.tts, ...(options.signal ? { signal: options.signal } : {}) },
      "dialogue",
    )
    : [];
  // 旁白 TTS：有旁白的镜头都合成；同镜头有对白时按对白音频时长自动顺延。
  const narrationClips = options.narrationTts
    ? await synthesizeDialogue(
      directory,
      clips.filter(clip => clip.narration).map(clip => ({ shotId: clip.shotId, text: clip.narration })),
      { ...options.narrationTts, ...(options.signal ? { signal: options.signal } : {}) },
      "narration",
    )
    : [];
  const voiceClips = [...ttsClips, ...narrationClips];
  const measureVoiceDurations = async (items: typeof ttsClips) => {
    const durations: Record<string, number> = {};
    for (const clip of items) {
      const measured = await readDurationMs(paths.ffprobe, join(directory, clip.path), options.signal);
      if (measured > 0) durations[clip.shotId] = measured;
    }
    return durations;
  };
  const dialogueDurations = await measureVoiceDurations(ttsClips);
  const narrationDurations = await measureVoiceDurations(narrationClips);
  // 语音播报超出原镜头时长时自动顺延镜头，避免尾部语音被成片时长裁剪。
  const timeline = planComposeTimeline(clips, videoDurations, dialogueDurations, narrationDurations);
  const totalMs = timeline.totalMs;
  const cues = timeline.cues;
  const shotStarts = timeline.shotStartsMs;
  const narrationOffsets = timeline.narrationOffsetsMs;

  const outputDirectory = join(directory, "output");
  await mkdir(outputDirectory, { recursive: true });
  const stamp = Date.now();
  const videoPath = `output/成片-${stamp}.mp4`;
  const outputPath = join(directory, videoPath);
  const assRelative = `output/subtitles-${stamp}.ass`;
  const assPath = join(directory, assRelative);
  const srtRelative = cues.length ? `output/subtitles-${stamp}.srt` : "";
  const labelEndMs = totalMs > 0 ? Math.min(totalMs, Math.max(3000, Math.min(5000, totalMs))) : 5000;

  const subtitleScale = Number.isFinite(options.subtitleScale) ? Math.min(1.8, Math.max(0.6, options.subtitleScale!)) : 1;
  const subtitlePosition = options.subtitlePosition ?? "bottom";
  const subtitleColor = /^#[0-9a-f]{6}$/i.test(options.subtitleColor ?? "") ? options.subtitleColor! : "#FFFFFF";
  await writeFile(assPath, buildAss({ width, height, cues, labelEndMs, fontScale: subtitleScale, position: subtitlePosition, color: subtitleColor }), "utf8");
  if (srtRelative) await writeFile(join(directory, srtRelative), buildSrt(cues), "utf8");

  const fontsDir = process.platform === "win32" ? "C\\:/Windows/Fonts" : process.platform === "darwin" ? "/System/Library/Fonts" : "/usr/share/fonts";
  const totalSeconds = Math.max(0.1, totalMs / 1000);
  const filters = clips.map((_, index) => {
    const extraMs = timeline.extraDurationsMs[index] ?? 0;
    const extend = extraMs > 0 ? `,tpad=stop_mode=clone:stop_duration=${(extraMs / 1000).toFixed(3)}` : "";
    return `[${index}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,`
      + `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${fps},setpts=PTS-STARTPTS${extend}[v${index}]`;
  });
  filters.push(`${clips.map((_, index) => `[v${index}]`).join("")}concat=n=${clips.length}:v=1:a=0[outv]`);
  filters.push(`[outv]subtitles=${assRelative}:fontsdir='${fontsDir}'[finalv]`);

  const inputArgs = clips.flatMap(clip => ["-i", clip.path]);
  const audioLabels: string[] = [];
  if (bgmPath) {
    const bgmIndex = clips.length;
    inputArgs.push("-stream_loop", "-1", "-i", bgmPath);
    // 先循环输入，再按成片总时长裁剪，避免 -shortest 失效时无限写入。
    const fadeStart = Math.max(0, totalSeconds - 2);
    filters.push(
      `[${bgmIndex}:a]atrim=duration=${totalSeconds.toFixed(2)},asetpts=PTS-STARTPTS,`
      + `volume=${bgmVolume.toFixed(2)},afade=t=out:st=${fadeStart.toFixed(2)}:d=2[bgm]`,
    );
    audioLabels.push("bgm");
  }
  const ttsInputStart = clips.length + (bgmPath ? 1 : 0);
  voiceClips.forEach((clip, index) => {
    inputArgs.push("-i", clip.path);
    const isNarration = index >= ttsClips.length;
    const delay = (shotStarts.get(clip.shotId) ?? 0) + (isNarration ? (narrationOffsets.get(clip.shotId) ?? 0) : 0);
    const volume = isNarration ? narrationVolume : ttsVolume;
    filters.push(`[${ttsInputStart + index}:a]adelay=${delay}|${delay},volume=${volume.toFixed(2)}[tts${index}]`);
    audioLabels.push(`tts${index}`);
  });
  if (audioLabels.length) {
    const labels = audioLabels.map(label => `[${label}]`).join("");
    if (audioLabels.length > 1) {
      filters.push(`${labels}amix=inputs=${audioLabels.length}:duration=longest:dropout_transition=0:normalize=0,volume=0.75,apad,atrim=duration=${totalSeconds.toFixed(2)}[aout]`);
    } else {
      filters.push(`${labels}apad,atrim=duration=${totalSeconds.toFixed(2)}[aout]`);
    }
  }

  const child = await (async () => {
    try {
      return Bun.spawn([
        paths.ffmpeg, "-hide_banner", "-v", "error", "-nostdin", "-y",
        ...inputArgs,
        "-filter_complex", filters.join(";"),
        "-map", "[finalv]",
        ...(audioLabels.length ? ["-map", "[aout]", "-c:a", "aac", "-b:a", "192k"] : ["-an"]),
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
        "-movflags", "+faststart", videoPath,
      ], {
        cwd: directory,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "pipe",
        windowsHide: true,
        ...(options.signal ? { signal: options.signal } : {}),
      });
    } catch (cause) {
      // 启动前被中止或 FFmpeg 不可执行：清理本次临时字幕，避免残留文件。
      await rm(outputPath, { force: true }).catch(() => undefined);
      await rm(assPath, { force: true }).catch(() => undefined);
      if (srtRelative) await rm(join(directory, srtRelative), { force: true }).catch(() => undefined);
      throw Object.assign(new Error(`成片合成启动失败：${cause instanceof Error ? cause.message : String(cause)}`), {
        code: "EXPORT_VIDEO_FAILED",
      });
    }
  })();

  const readErrors = async () => {
    const decoder = new TextDecoder();
    let details = "";
    for await (const chunk of child.stderr) details = (details + decoder.decode(chunk, { stream: true })).slice(-2000);
    return details + decoder.decode();
  };
  const [details, code] = await Promise.all([readErrors(), child.exited]).finally(() => child.exited);
  if (code !== 0) {
    await rm(outputPath, { force: true }).catch(() => undefined);
    await rm(assPath, { force: true }).catch(() => undefined);
    if (srtRelative) await rm(join(directory, srtRelative), { force: true }).catch(() => undefined);
    throw Object.assign(new Error(`成片合成失败：${details.trim() || `FFmpeg 退出码 ${code}`}`), { code: "EXPORT_VIDEO_FAILED" });
  }
  const outputInfo = await stat(outputPath).catch(() => null);
  if (!outputInfo?.isFile() || outputInfo.size === 0) {
    await rm(outputPath, { force: true }).catch(() => undefined);
    await rm(assPath, { force: true }).catch(() => undefined);
    if (srtRelative) await rm(join(directory, srtRelative), { force: true }).catch(() => undefined);
    throw Object.assign(new Error("成片合成未产生有效文件"), { code: "EXPORT_VIDEO_FAILED" });
  }
  // ASS 只用于本次烧录，成功后清理；SRT 保留为平台可用的 sidecar。
  await rm(assPath, { force: true }).catch(() => undefined);

  return {
    videoPath,
    durationMs: await readDurationMs(paths.ffprobe, outputPath, options.signal),
    width,
    height,
    fps,
    shotCount: clips.length,
    ...(srtRelative ? { subtitlePath: srtRelative } : {}),
    subtitleCount: cues.length,
    aigcLabel: true,
    ...(bgmPath ? { bgmPath } : {}),
    ttsCount: ttsClips.length,
    narrationTtsCount: narrationClips.length,
    warnings: collectExportWarnings(clips.map(clip => ({ shotId: clip.shotId })), Object.values(state.space.shotCards)),
  };
}
