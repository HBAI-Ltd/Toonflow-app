import axios from "axios";
import { computed, toValue, type MaybeRefOrGetter } from "vue";
import { browserOnly } from "@toonflow2/webHook/features";
import { actualPlatform, isLocalDesktop, isMac, isMobile, isRemoteConnection, isWindows } from "./platform";
import { useWorkspaceStore } from "@/stores/workspace";
import { cloudStorage, currentUser, publicWeb } from "@/stores/multiTenant";
import client from "./workspaceClient";
import { beforeMemberAction } from "./memberActions";

type WorkspaceEntry = { name: string; path: string; type: "file" | "directory" };
export type TextSnapshot = { text: string; revision: string; identity: string; encoding: "utf-8" | "utf-8-bom" | "utf-16le" | "utf-16be" };

export { listProjects, createProject, renameProject, removeProject, cloneAsProject, type WorkspaceProject } from "./workspaceProjects";

// 文件管理器仅供本机桌面客户端和 Windows、macOS 的本机开发页使用，宿主仍会校验请求和路径。
const localDevelopment = import.meta.env.DEV && (isWindows || isMac) && ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
export const canRevealWorkspaceFiles = computed(() => !browserOnly && !publicWeb.value && !cloudStorage.value
  && !isMobile && !isRemoteConnection && (isLocalDesktop || localDevelopment));

// 已登录成员的一次保存只分配一个操作号。若提交后连接中断，沿用原编号核对已保存的回执。
async function saveContent(content: string | Blob | ArrayBuffer, params: Record<string, unknown>, signal?: AbortSignal) {
  const user = currentUser.value;
  const operationId = user?.role === "user" ? crypto.randomUUID() : undefined;
  const body = operationId && content instanceof ArrayBuffer ? content.slice(0) : content;
  // 文档快照、画布和附件都从这里保存。断线重试继续使用同一次许可和同一个操作编号。
  if (operationId) await beforeMemberAction("workspace.write", params.expectedRevision !== undefined ? "snapshot" : params.exclusive ? "create" : "write", params.directory, signal);
  const save = () => client.put<{ data: { revision: string } }>("/write", body, {
    // 成员重连时要等在途正文和画布写完。限制每次请求的等待时间，附件上传仍沿用原策略。
    timeout: operationId && typeof body === "string" && (params.expectedRevision !== undefined || params.exclusive) ? 25000 : undefined,
    params: { ...params, operationId }, signal, headers: { "Content-Type": "application/octet-stream" },
  });
  // 短暂中断可能同时影响第一次写入和立即重试。只有条件写可在稍后再用原操作号核对一次。
  const retries = params.expectedRevision || params.exclusive ? 2 : 1;
  for (let attempt = 0; ; attempt++) {
    try { return await save(); }
    catch (error) {
      if (!operationId || attempt >= retries || signal?.aborted || axios.isCancel(error) || !axios.isAxiosError(error)
        || (error.response && ![502, 503, 504].includes(error.response.status))) throw error;
      if (attempt === 1) await new Promise(resolve => setTimeout(resolve, 1500));
      if (signal?.aborted || currentUser.value?.id !== user?.id) throw error;
    }
  }
}

export default function useWorkspaceFiles(directory?: MaybeRefOrGetter<string | undefined>) {
  const workspace = directory === undefined ? useWorkspaceStore() : undefined;
  function getDirectory() {
    const path = directory === undefined ? workspace?.project?.directory : toValue(directory);
    if (!path) throw new Error("请先选择工作目录");
    return path;
  }

  async function list(path = "", signal?: AbortSignal) {
    const { data } = await client.get<{ data: { directory: string; name?: string; treeRevision?: string; identity: string; empty: boolean; entries: WorkspaceEntry[] } }>("/list", { params: { directory: getDirectory(), path }, signal });
    return data.data;
  }

  async function read(path: string) {
    const { data } = await client.get<ArrayBuffer>("/read", { params: { directory: getDirectory(), path }, responseType: "arraybuffer" });
    return data;
  }

  async function importImage(url: string) {
    const directory = getDirectory();
    if (currentUser.value?.role === "user") await beforeMemberAction("workspace.write", "importImage", directory);
    const { data } = await client.post<{ data: { path: string; mimeType: string } }>("/importImage", { directory, url });
    return data.data;
  }

  async function cloneProject(project: { url: string; name: string }, signal?: AbortSignal) {
    const directory = getDirectory();
    if (currentUser.value?.role === "user") await beforeMemberAction("project.create", "clone", directory, signal);
    const { data } = await client.post<{ data: { directory: string; name?: string } }>("/clone", { directory, ...project }, { baseURL: "/api/workspaces", signal });
    return data.data;
  }

  async function exportZip(signal?: AbortSignal) {
    const { data } = await client.get<Blob>("/export", { params: { directory: getDirectory() }, responseType: "blob", signal });
    return data;
  }

  // 图片、音视频元素直接读取文件接口，地址只由目录与相对路径决定，没有需要回收或会失效的对象；保留租约形态供调用方沿用。
  // 媒体文件由浏览器缓存并每次向服务端确认。画布缩小时只读缩略图，原图和视频到放大、选中或编辑时才读取。
  function mediaReadUrl(path: string, options: { version?: string; digest?: "true" | "content"; probe?: boolean } = {}) {
    const params = new URLSearchParams({ directory: getDirectory(), path });
    if (options.version) params.set("mediaVersion", options.version);
    if (options.digest) params.set("digest", options.digest);
    if (options.probe) params.set("mediaProbe", "true");
    return new URL(`/api/workspaces/files/read?${params}`, window.location.origin).href;
  }

  function acquireUrl(path: string) {
    const url = mediaReadUrl(path);
    return { url: Promise.resolve(url), release() {} };
  }

  // 静态站点可以直接取得授权目录中的 File，浏览器按需解码同一份快照，不必经由 Worker 传回整段视频。
  const mediaSnapshot = browserOnly ? async (path: string, signal: AbortSignal) => {
    const directory = getDirectory();
    const { getBrowserFile, isAtomicTemporary, withFileAccess } = await import("@toonflow2/webHook/file");
    if (path.split("/").some(part => !part || isAtomicTemporary(part))) throw new Error("工作区内的相对路径无效");
    const source = directory + "/" + path;
    return withFileAccess([source], "read", () => getBrowserFile(source), signal);
  } : undefined;

  // 画布缩小显示用的缩略图：最长边不超过 size（档位见 thumbnailSizes），服务端在原文件所在目录生成并保存，地址同样只由目录、路径和档位决定。
  function thumbnailUrl(path: string, size: number) {
    return new URL(`/api/workspaces/files/read?${new URLSearchParams({ directory: getDirectory(), path, thumbnail: String(size) })}`, window.location.origin).href;
  }

  // 图片的像素尺寸由服务端从文件头读出，页面不用为了排版和显示分辨率下载原图。
  async function imageSize(path: string, headerOnly = false, signal?: AbortSignal) {
    if (headerOnly && browserOnly) throw new Error("浏览器工作区不支持只读取图片文件头");
    const { data } = await client.get<{ data: { width: number; height: number; totalSize?: number; modified?: string; etag?: string } }>("/read", { params: { directory: getDirectory(), path, imageSize: true, mediaProbe: headerOnly || undefined }, signal });
    return data.data;
  }

  async function readText(path: string, maxBytes?: number, signal?: AbortSignal) {
    if (maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes < 1)) throw new Error("读取字节数必须为正整数");
    try {
      const { data } = await client.get<string>("/read", {
        params: { directory: getDirectory(), path }, responseType: "text", transformResponse: [], signal,
        headers: maxBytes === undefined ? undefined : { Range: `bytes=0-${maxBytes - 1}` },
      });
      return data;
    } catch (error) {
      if (maxBytes !== undefined && axios.isAxiosError(error) && error.response?.status === 416 && error.response.headers["content-range"] === "bytes */0") return "";
      throw error;
    }
  }

  async function readJson<T = unknown>(path: string, signal?: AbortSignal): Promise<T> {
    const text = await readText(path, undefined, signal);
    signal?.throwIfAborted();
    return JSON.parse(text);
  }

  async function readTextSnapshot(path: string, options?: { maxBytes?: number; signal?: AbortSignal }): Promise<TextSnapshot> {
    if (options?.maxBytes !== undefined && (!Number.isSafeInteger(options.maxBytes) || options.maxBytes < 1)) throw new Error("读取字节数必须为正整数");
    const { data } = await client.get<{ data: TextSnapshot }>("/read", {
      timeout: currentUser.value?.role === "user" ? 25000 : undefined,
      params: { directory: getDirectory(), path, snapshot: true, maxBytes: options?.maxBytes }, signal: options?.signal,
    });
    return data.data;
  }

  async function writeTextSnapshot(path: string, text: string, snapshot: Omit<TextSnapshot, "text">) {
    const directory = getDirectory();
    const { data } = await saveContent(text, { directory, path, expectedRevision: snapshot.revision, expectedIdentity: snapshot.identity, encoding: snapshot.encoding });
    return data.data.revision;
  }

  async function createText(path: string, text: string, encoding: TextSnapshot["encoding"], parentIdentity?: string, signal?: AbortSignal) {
    await saveContent(text, { directory: getDirectory(), path, exclusive: true, encoding, parentIdentity }, signal);
  }

  async function write(path: string, content: string | Blob | ArrayBuffer, exclusive = false, signal?: AbortSignal) {
    const directory = getDirectory();
    await saveContent(content, { directory, path, exclusive }, signal);
  }

  function writeJson(path: string, data: unknown, exclusive = false) {
    return write(path, `${JSON.stringify(data, null, 2)}\n`, exclusive);
  }

  async function rename(path: string, target: string) {
    const directory = getDirectory();
    if (currentUser.value?.role === "user") await beforeMemberAction("workspace.write", "rename", directory);
    await client.post("/rename", { directory, path, target });
  }

  async function copy(path: string, target: string) {
    const directory = getDirectory();
    if (currentUser.value?.role === "user") await beforeMemberAction("workspace.write", "copy", directory);
    await client.post("/copy", { directory, path, target });
  }

  // open 为 true 时进入这个文件夹，否则在上级文件夹里选中它。
  async function reveal(path: string, open = false) {
    if (actualPlatform.isRemoteConnection) throw new Error("远程项目文件无法在本机文件管理器中定位，请下载或导出后查看。");
    if (actualPlatform.isMobile) throw new Error("移动端暂不支持在文件管理器中定位项目文件，请使用下载或导出保存文件。");
    await client.post("/reveal", { directory: getDirectory(), path, open });
  }

  async function remove(path: string, recursive = false) {
    const directory = getDirectory();
    if (currentUser.value?.role === "user") await beforeMemberAction("workspace.write", "remove", directory);
    await client.delete("/remove", { data: { directory, path, recursive } });
  }

  async function mkdir(path: string, parentIdentity?: string) {
    const directory = getDirectory();
    if (currentUser.value?.role === "user") await beforeMemberAction("workspace.write", "mkdir", directory);
    await client.post("/mkdir", { directory, path, parentIdentity });
  }

  // ACT: 当前目录逐次读取；跨 await 或防抖的操作传入目录字符串，固定本次目标。
  return { list, read, importImage, cloneProject, exportZip, acquireUrl, mediaReadUrl: browserOnly ? undefined : mediaReadUrl, mediaSnapshot, thumbnailUrl, imageSize, readText, readJson, readTextSnapshot, writeTextSnapshot, createText, write, writeJson, rename, copy, reveal, remove, mkdir };
}
