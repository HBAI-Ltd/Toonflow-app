import { Router } from "express";
import { z } from "zod";
import { runManifestExport } from "@toonflow/harness/exportRunner";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success, error } from "@/lib/responseFormat";

const router = Router();

function exportVideoEnabled() {
  const settings = u.conf.get("settings", {}) as { export?: { videoEnabled?: unknown } };
  // P2 已确认成片合成；只有显式关闭时才回到仅物料包档位。
  return settings.export?.videoEnabled !== false;
}

function videoProfile() {
  const settings = u.conf.get("settings", {}) as {
    oneClickMasterQuality?: { platformProfile?: { width?: unknown; height?: unknown; fps?: unknown } };
  };
  const profile = settings.oneClickMasterQuality?.platformProfile;
  const number = (value: unknown, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
  return {
    width: number(profile?.width, 1080),
    height: number(profile?.height, 1920),
    fps: number(profile?.fps, 30),
  };
}

// A 档成片物料包：生成 exportManifest.json；video 档位走 FFmpeg 镜头拼接。
// 成片档位默认启用，可在 settings.export.videoEnabled 显式关闭。
export default router.post("/", validateFields({
  directory: z.string().min(1).max(4096),
  projectRef: z.string().min(1).max(200),
  options: z.object({
    format: z.enum(["manifest", "video"]).optional(),
    bgmPath: z.string().min(1).max(4096).optional(),
    bgmVolume: z.number().min(0).max(1).optional(),
    ttsVolume: z.number().min(0).max(1).optional(),
    narrationVolume: z.number().min(0).max(1).optional(),
    subtitleScale: z.number().min(0.6).max(1.8).optional(),
    subtitlePosition: z.enum(["top", "middle", "bottom"]).optional(),
    subtitleColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    tts: z.strictObject({
      providerId: z.string().min(1).max(96),
      modelId: z.string().min(1).max(256),
      voice: z.string().min(1).max(256).optional(),
      language: z.string().min(1).max(64).optional(),
      speed: z.number().min(0.8).max(1.2).optional(),
    }).optional(),
    narrationTts: z.strictObject({
      providerId: z.string().min(1).max(96),
      modelId: z.string().min(1).max(256),
      voice: z.string().min(1).max(256).optional(),
      language: z.string().min(1).max(64).optional(),
      speed: z.number().min(0.8).max(1.2).optional(),
    }).optional(),
  }).optional(),
}), async (req, res) => {
  const { directory, projectRef, options } = req.body as {
    directory: string;
    projectRef: string;
    options?: {
      format?: "manifest" | "video";
      bgmPath?: string;
      bgmVolume?: number;
      ttsVolume?: number;
      narrationVolume?: number;
      subtitleScale?: number;
      subtitlePosition?: "top" | "middle" | "bottom";
      subtitleColor?: string;
      tts?: { providerId: string; modelId: string; voice?: string; language?: string; speed?: number };
      narrationTts?: { providerId: string; modelId: string; voice?: string; language?: string; speed?: number };
    };
  };
  // 成片导出可能因 TTS/FFmpeg 耗时较长而超出默认请求时限，允许自动顺延，不强制中断。
  req.setTimeout(0);
  res.setTimeout(0);

  if (options?.format === "video" && !exportVideoEnabled()) {
    res.status(409).json(error(
      "EXPORT_VIDEO_DISABLED：成片档位已关闭，当前仅交付物料包",
      { code: "EXPORT_VIDEO_DISABLED", fallback: "manifest" },
      409,
    ));
    return;
  }

  if (options?.format === "video") {
    const resolved = await u.workspace.resolveWorkspace(req, directory);
    const controller = new AbortController();
    const abort = () => controller.abort();
    req.once("aborted", abort);
    res.once("close", abort);
    try {
      const result = await u.pipelineVideo.composeEpisodeVideo(resolved, {
        ...videoProfile(),
        ...(options.bgmPath ? { bgmPath: options.bgmPath } : {}),
        ...(options.bgmVolume !== undefined ? { bgmVolume: options.bgmVolume } : {}),
        ...(options.ttsVolume !== undefined ? { ttsVolume: options.ttsVolume } : {}),
        ...(options.narrationVolume !== undefined ? { narrationVolume: options.narrationVolume } : {}),
        ...(options.subtitleScale !== undefined ? { subtitleScale: options.subtitleScale } : {}),
        ...(options.subtitlePosition ? { subtitlePosition: options.subtitlePosition } : {}),
        ...(options.subtitleColor ? { subtitleColor: options.subtitleColor } : {}),
        ...(options.tts ? { tts: options.tts } : {}),
        ...(options.narrationTts ? { narrationTts: options.narrationTts } : {}),
        signal: controller.signal,
      });
      res.json(success({
        taskId: `export_${Date.now().toString(36)}`,
        status: "succeeded",
        format: "video",
        ...result,
      }, "成片已生成"));
    } catch (cause) {
      const code = (cause as { code?: string }).code;
      if (code === "EXPORT_VIDEO_MISSING") {
        res.status(400).json(error("EXPORT_VIDEO_MISSING：还有镜头缺少可用视频，成片未合成", {
          code,
          missingShots: (cause as { missingShots?: string[] }).missingShots ?? [],
          whatHappened: "成片合成被中止",
          why: cause instanceof Error ? cause.message : "镜头视频不齐",
          nextAction: "到视频制作完成缺失镜头后重新导出",
          diagnosticPath: "pipelineVideo.composeEpisodeVideo",
        }, 400));
        return;
      }
      if (code === "EXPORT_ASSET_MISSING") {
        res.status(400).json(error("EXPORT_ASSET_MISSING：没有可用镜头，无法合成成片", {
          code,
          whatHappened: "成片合成缺少镜头",
          why: cause instanceof Error ? cause.message : "分镜数据不可用",
          nextAction: "补齐分镜后重新导出",
          diagnosticPath: "pipelineVideo.composeEpisodeVideo",
        }, 400));
        return;
      }
      if (code === "EXPORT_BGM_MISSING") {
        res.status(400).json(error("EXPORT_BGM_MISSING：BGM 文件不可用", {
          code,
          whatHappened: "BGM 混音未执行",
          why: cause instanceof Error ? cause.message : "BGM 路径不存在或越界",
          nextAction: "确认 BGM 已上传到工作区，并填写相对路径后重试",
          diagnosticPath: "pipelineVideo.composeEpisodeVideo",
        }, 400));
        return;
      }
      if (code === "EXPORT_TTS_FAILED") {
        const kind = (cause as { kind?: string }).kind;
        res.status(422).json(error(`EXPORT_TTS_FAILED：${kind === "narration" ? "旁白" : "对白"}配音合成失败`, {
          code,
          kind,
          shotId: (cause as { shotId?: string }).shotId,
          whatHappened: "配音 TTS 未完成，成片未合成",
          why: cause instanceof Error ? cause.message : "音频模型调用失败",
          nextAction: "检查音频模型配置与音色后重试，或关闭对应配音",
          diagnosticPath: "pipelineVideo.composeEpisodeVideo",
        }, 422));
        return;
      }
      if (code === "EXPORT_VIDEO_FAILED") {
        res.status(422).json(error("EXPORT_VIDEO_FAILED：成片合成失败", {
          code,
          whatHappened: "FFmpeg 未能生成成片",
          why: cause instanceof Error ? cause.message : "合成过程失败",
          nextAction: "检查 FFmpeg 安装与镜头视频格式后重试",
          diagnosticPath: "pipelineVideo.composeEpisodeVideo",
        }, 422));
        return;
      }
      throw cause;
    } finally {
      req.off("aborted", abort);
      res.off("close", abort);
    }
    return;
  }

  const resolved = await u.workspace.resolveWorkspace(req, directory);
  try {
    const result = await runManifestExport({ directory: resolved, projectRef });
    res.json(success({
      taskId: `export_${Date.now().toString(36)}`,
      status: "succeeded",
      format: result.manifest.format,
      manifestPath: result.manifestPath,
      files: result.manifest.files.length,
      shots: result.manifest.shots.length,
    }, "物料包已生成（非成片视频）"));
  } catch (cause) {
    const code = (cause as { code?: string }).code;
    if (code === "EXPORT_UNSUPPORTED") {
      res.status(400).json(error("EXPORT_UNSUPPORTED：导出文件数超过上限，请先清理临时文件", {
        code, whatHappened: "导出被中止", why: "文件数超过单次导出上限", nextAction: "减少导出文件后重试", diagnosticPath: "exportRunner.collectFiles",
      }));
      return;
    }
    if (code === "EXPORT_DISK_FULL") {
      res.status(507).json(error("EXPORT_DISK_FULL：磁盘空间不足，物料包未写入", {
        code, whatHappened: "清单写入失败", why: "目标磁盘空间不足", nextAction: "释放磁盘空间后重新导出", diagnosticPath: "exportRunner.runManifestExport",
      }));
      return;
    }
    if (code === "EXPORT_ASSET_MISSING") {
      res.status(400).json(error("EXPORT_ASSET_MISSING：没有可用镜头，无法生成物料包", {
        code,
        whatHappened: "导出缺少可用镜头",
        why: cause instanceof Error ? cause.message : "导出目录或镜头数据不可访问",
        nextAction: "补齐分镜/镜头数据后重新导出",
        diagnosticPath: "exportRunner.resolveExportSource",
      }));
      return;
    }
    throw cause;
  }
});