import type { Request } from "express";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "@toonflow/file";
import { commitMedia } from "@/utils/media/processing";
import { isEnabled } from "@/utils/multiTenant/mode";
import { assertStorageAvailable, resolveWorkspace } from "@/utils/workspace";
import { lockWorkspaceFiles, resolveWorkspacePath } from "@/utils/workspace/files";
import { withModelJob } from "./access";

const outputPath = /^assets\/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\/[a-z]+\.[a-z0-9]+$/i;

async function stageSource(root: string, source: string, directory: string, signal: AbortSignal) {
  const { path } = await resolveWorkspacePath(root, source);
  const release = lockWorkspaceFiles([path]);
  try {
    const info = await lstat(path);
    if (!info.isFile() || !info.size || info.size > 100 * 1024 * 1024) throw Object.assign(new Error("请选择不超过 100 MB 的媒体文件"), { status: 400 });
    await writeFile(join(directory, "source"), await readFile(path, { signal }), { flag: "wx", mode: 0o600, signal });
  } finally { release(); }
}

// 多租户下只把本次输入交给处理器。预览只返回内容，正式结果复用工作区的整批配额和独占提交。
export async function withModelFile<T>(req: Request, root: string, signal: AbortSignal,
  run: (directory: string, source: string, signal: AbortSignal) => Promise<T>, output?: string) {
  const { directory: project, source } = req.body;
  if (!isEnabled()) return run(root, source, signal);
  if (output !== undefined) {
    if (!outputPath.test(output)) throw Object.assign(new Error("文件路径无效"), { status: 400 });
    await assertStorageAvailable(req);
  }
  async function verify() {
    if (await resolveWorkspace(req, project) !== root) throw Object.assign(new Error("项目已变更，请重新打开"), { status: 409 });
  }
  return withModelJob(signal, async active => {
    await verify();
    const temporaryRoot = await realpath(tmpdir());
    const directory = await mkdtemp(join(temporaryRoot, "toonflowMediaModel"));
    try {
      await stageSource(root, source, directory, active);
      if (output) await mkdir(join(directory, dirname(output)), { recursive: true });
      const result = await run(directory, "source", active);
      active.throwIfAborted();
      if (output) {
        const paths = req.body.options.operation === "separateVocals" ? [output, output.replace(/voice\.wav$/, "music.wav")] : [output];
        await commitMedia(root, project, join(directory, dirname(output)), paths, active);
      } else await verify();
      return result;
    } finally {
      if (dirname(directory) !== temporaryRoot) throw new Error("模型处理目录超出系统临时目录，已停止清理");
      await rm(directory, { recursive: true, force: true });
    }
  });
}
