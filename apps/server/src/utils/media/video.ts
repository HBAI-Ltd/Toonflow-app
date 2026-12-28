import type { Request } from "express";
import { dirname, join } from "node:path";
import { mkdir } from "@toonflow/file";
import { editVideo } from "@toonflow/ffmpeg";
import type { VideoEditOptions } from "@/routes/workspaces/processVideo";
import { prepareWorkspaceFfmpeg } from "@/utils/ffmpeg";
import { assertStorageAvailable, resolveWorkspace, withWorkspaceWrite } from "@/utils/workspace";
import { lockWorkspaceFiles, resolveWorkspacePath, writeWorkspaceFile } from "@/utils/workspace/files";
import { acquireMediaSlot } from "./preview";

export async function editWorkspaceVideo(req: Request, root: string, source: string, options: VideoEditOptions, signal: AbortSignal) {
  const project: string = req.body.directory;
  await assertStorageAvailable(req);
  const release = await acquireMediaSlot(signal);
  const timeout = AbortSignal.timeout(120000);
  const active = AbortSignal.any([signal, timeout]);
  try {
    const tools = await prepareWorkspaceFfmpeg(active);
    // 排队期间项目可能改名或取消共享。只处理重新授权的源文件，输出路径由服务端固定。
    if (await resolveWorkspace(req, project) !== root) throw Object.assign(new Error("项目已变更，请重新打开"), { status: 409 });
    const input = await resolveWorkspacePath(root, source);
    const result = await editVideo(tools, input.path, options, active);
    active.throwIfAborted();
    const files: { path: string; content: Buffer }[] = [];
    if (options.action !== "extractAudio") files.push({ path: `assets/${options.videoId}/video.mp4`, content: result.video! });
    if (options.action !== "trim") files.push({ path: `assets/${options.audioId}/audio.mp3`, content: result.audio! });
    const targets = files.map(file => join(root, file.path));
    const unlock = lockWorkspaceFiles(targets);
    try {
      // 两个输出合计核对配额。提交前最后检查取消，开始写入后不因断线中断第二个文件。
      const bytes = files.reduce((sum, file) => sum + file.content.length, 0);
      await withWorkspaceWrite({ bytes, project, directory: root, target: targets[0] }, async () => {
        active.throwIfAborted();
        const assets = await resolveWorkspacePath(root, "assets");
        await mkdir(assets.path, { recursive: true });
        for (const target of targets) await mkdir(dirname(target));
        for (const file of files) {
          const target = await resolveWorkspacePath(root, file.path);
          await writeWorkspaceFile(target.path, file.content, true);
        }
      });
    } finally { unlock(); }
    return { width: result.width, height: result.height, duration: result.duration };
  } catch (cause) {
    if (timeout.aborted && !signal.aborted) throw Object.assign(new Error("视频处理超时，请使用较短或较小的视频"), { status: 504 });
    throw cause;
  } finally { release(); }
}
