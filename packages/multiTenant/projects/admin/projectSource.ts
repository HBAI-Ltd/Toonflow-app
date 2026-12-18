import { Zip, ZipPassThrough } from "fflate";
import { isCanvasCandidate, isChatAsset, isPrivateProjectPath, isProjectCanvas } from "@toonflow/contracts/projectArchive";
import { isAtomicTemporary } from "@toonflow/file/atomicTemporary";
import { translate } from "@toonflow/i18n/vue";

type FolderFile = { path: string; file: File };
export type ProjectSource = { title: string; data: File | FolderFile[] };
const maxBytes = 1024 * 1024 * 1024;

function checkSize(files: FolderFile[]) {
  if (files.length > 20000 || files.reduce((sum, item) => sum + item.file.size, 0) > maxBytes) {
    throw new Error(translate("项目最多包含 20000 个文件，总大小不能超过 1 GB"));
  }
}

function zipSource(file: File): ProjectSource {
  if (!file.size || !/\.zip$/i.test(file.name)) throw new Error(translate("请选择非空的 ZIP 压缩包"));
  if (file.size > maxBytes) throw new Error(translate("项目 ZIP 文件不能超过 1 GB"));
  return { title: file.name.replace(/\.zip$/i, ""), data: file };
}

function folderSource(title: string, files: FolderFile[]): ProjectSource {
  const data = files.filter(({ path }) => !isPrivateProjectPath(path) && !path.split("/").some(isAtomicTemporary));
  if (!data.length) throw new Error(translate("所选文件夹中没有可导入的项目文件"));
  checkSize(data.filter(({ path }) => !isChatAsset(path)));
  return { title, data };
}

function readFile(entry: FileSystemEntry) {
  return new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
}

export async function readSource(root: File | File[] | FileSystemEntry, title: string, signal: AbortSignal) {
  if (root instanceof File) return zipSource(root);
  if (Array.isArray(root)) {
    if (!title || root.some(file => !file.webkitRelativePath.startsWith(`${title}/`))) throw new Error(translate("无法读取文件夹，请重新选择"));
    return folderSource(title, root.map(file => ({ path: file.webkitRelativePath.slice(title.length + 1), file })));
  }
  if (root.isFile) return zipSource(await readFile(root));
  const prefixLength = root.fullPath.length + 1;
  const files: FolderFile[] = [];
  async function visit(directory: FileSystemEntry) {
    const reader = (directory as FileSystemDirectoryEntry).createReader();
    // 浏览器会分批返回同一层目录，直到返回空数组。
    while (true) {
      signal.throwIfAborted();
      const entries = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
      if (!entries.length) return;
      for (const entry of entries) {
        signal.throwIfAborted();
        if (isPrivateProjectPath(entry.name) || isAtomicTemporary(entry.name)) continue;
        if (entry.isDirectory) await visit(entry);
        else files.push({ path: entry.fullPath.slice(prefixLength), file: await readFile(entry) });
      }
    }
  }
  await visit(root);
  return folderSource(root.name, files);
}

export async function projectZip(source: ProjectSource, signal: AbortSignal) {
  if (!Array.isArray(source.data)) return source.data;
  let files = source.data;
  // 上传前排除无关附件，服务端仍独立校验 ZIP。
  if (files.some(({ path }) => isChatAsset(path))) {
    const references = new Set<string>();
    for (const { path, file } of files) {
      signal.throwIfAborted();
      if (isCanvasCandidate(path, file.size)) isProjectCanvas(new Uint8Array(await file.arrayBuffer()), references);
    }
    files = files.filter(({ path }) => !isChatAsset(path) || references.has(path));
    checkSize(files);
  }
  // 大素材分块读取，不在主线程重新压缩音视频。
  const chunks: BlobPart[] = [];
  const archive = new Zip((cause, data) => {
    if (cause) throw cause;
    chunks.push(data.slice().buffer);
  });
  for (const { path, file } of files) {
    const entry = new ZipPassThrough(path);
    archive.add(entry);
    await file.stream().pipeTo(new WritableStream({ write: chunk => entry.push(chunk) }), { signal });
    entry.push(new Uint8Array(), true);
  }
  archive.end();
  const blob = new Blob(chunks, { type: "application/zip" });
  if (blob.size > maxBytes) throw new Error(translate("项目 ZIP 文件不能超过 1 GB"));
  return blob;
}
