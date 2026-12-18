import { isCanvasCandidate, isChatAsset, isPrivateProjectPath, isProjectCanvas } from "@toonflow/contracts/projectArchive";
import { isAtomicTemporary, mkdir, realpath } from "@toonflow/file";
import { dirname } from "node:path";
import { skillZip } from "@/utils/plugins/install";
import { isWithin, resolveWorkspacePath, writeWorkspaceFile } from "./files";

export { lockWorkspaceFiles } from "./files";

export function readProjectArchive(bytes: Uint8Array, maxBytes: number, standaloneImport = false) {
  const files = skillZip(bytes, { maxBytes, maxEntries: 20000 });
  const references = standaloneImport && [...files.keys()].some(isChatAsset) ? new Set<string>() : undefined;
  let hasCanvas = false;
  for (const [path, content] of files) {
    if (standaloneImport && (isPrivateProjectPath(path) || path.split("/").some(isAtomicTemporary))) {
      files.delete(path);
      continue;
    }
    if ((!hasCanvas || references) && isCanvasCandidate(path, content.byteLength) && isProjectCanvas(content, references)) hasCanvas = true;
  }
  if (!hasCanvas) throw Object.assign(new Error("项目包必须包含有效的 Toonflow 画布 JSON 文件"), { status: 400 });
  // ZIP 根目录就是项目根目录。所有画布检查完后再按完整相对路径筛选，附件可能排在画布前面。
  let total = 0;
  for (const [path, content] of files) {
    if (references && isChatAsset(path) && !references.has(path)) files.delete(path);
    else total += content.byteLength;
  }
  return { files, total };
}

// 只接收本次独占新建的目录。调用方持有目录锁直到登记或失败处理结束。
export async function writeProjectArchive(parent: string, directory: string, files: Map<string, Uint8Array>, signal: AbortSignal) {
  signal.throwIfAborted();
  if (directory === parent || !isWithin(parent, directory)
    || await realpath(directory) !== directory) throw Object.assign(new Error("项目目录超出所选位置"), { status: 403 });
  for (const [path, content] of files) {
    signal.throwIfAborted();
    const candidate = await resolveWorkspacePath(directory, path, true);
    signal.throwIfAborted();
    await mkdir(dirname(candidate.path), { recursive: true });
    const target = await resolveWorkspacePath(directory, path);
    signal.throwIfAborted();
    await writeWorkspaceFile(target.path, content, true);
  }
  signal.throwIfAborted();
}
