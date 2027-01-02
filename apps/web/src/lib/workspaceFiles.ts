import axios, { type AxiosProgressEvent } from "axios";
import { actualPlatform } from "./platform";
import { toValue, type MaybeRefOrGetter } from "vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { registerApiLanguage } from "@/lib/i18n";
import { locale } from "@toonflow/i18n/vue";
import saveFile from "@/lib/saveFile";
import anonymousData from "@/lib/anonymousData";

type ZipFileHandle = { createWritable: () => Promise<WritableStream<Uint8Array>> };
type ZipFilePicker = (options: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<ZipFileHandle>;

export async function saveProjectZip(
  project: { directory: string; name: string },
  signal?: AbortSignal,
  onProgress?: (loaded: number, total: number) => void,
) {
  let name = project.name.replace(/[<>:"/\\|?*\x00-\x1f\x7f-\x9f]/g, "_").slice(0, 120).replace(/[. ]+$/, "");
  if (!name || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) name = "名导漫剧创客AI";
  const fileName = `${name}.zip`;
  const files = useWorkspaceFiles(project.directory);
  const picker = (window as unknown as { showSaveFilePicker?: ZipFilePicker }).showSaveFilePicker;
  if (!actualPlatform.isDesktop && !actualPlatform.isMobile && picker) {
    let handle: ZipFileHandle | undefined;
    try {
      handle = await picker.call(window, { suggestedName: fileName, types: [{ description: "ZIP", accept: { "application/zip": [".zip"] } }] });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return false;
    }
    if (handle) {
      signal?.throwIfAborted();
      const response = await fetch(client.getUri({ url: "/export", params: { directory: project.directory, fileName } }), {
        headers: { "Accept-Language": locale.value, "x-toonflow-workspace": "1" }, signal,
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null) as { message?: string } | null;
        throw new Error(data?.message || `导出项目失败（HTTP ${response.status}）`);
      }
      if (!response.body) throw new Error("浏览器不支持流式保存项目");
      const total = Number(response.headers.get("content-length") ?? 0);
      let loaded = 0;
      const writer = (await handle.createWritable()).getWriter();
      try {
        const reader = response.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          loaded += value.byteLength;
          onProgress?.(loaded, Number.isFinite(total) ? total : 0);
          await writer.write(value);
        }
        await writer.close();
      } catch (error) {
        await writer.abort().catch(() => {});
        throw error;
      }
      anonymousData.track("project.export");
      return true;
    }
  }
  const saved = await saveFile(() => files.exportZip(signal, onProgress), fileName);
  if (saved) anonymousData.track("project.export");
  return saved;
}

type WorkspaceEntry = { name: string; path: string; type: "file" | "directory" };
export type TextSnapshot = { text: string; revision: string; encoding: "utf-8" | "utf-8-bom" | "utf-16le" | "utf-16be" };
const client = axios.create({ baseURL: "/api/workspaces/files", headers: { "x-toonflow-workspace": "1" } });
registerApiLanguage(client);
const fileUrls = new Map<string, { directory: string; path: string; url: Promise<string>; users: number }>();

function cachePath(path: string) {
  return path.replaceAll("\\", "/").split("/").filter(part => part && part !== ".").join("/").toLowerCase();
}

function invalidateUrls(directory: string, path: string) {
  // ACT: 仅失效时保守合并路径写法；实际读取仍交服务端校验，区分大小写的文件最多多读一次。
  directory = cachePath(directory);
  path = cachePath(path);
  for (const [key, entry] of fileUrls) {
    const entryPath = cachePath(entry.path);
    if (cachePath(entry.directory) === directory && (entryPath === path || entryPath.startsWith(`${path}/`))) fileUrls.delete(key);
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
    const { data } = await client.get<{ data: { directory: string; empty: boolean; entries: WorkspaceEntry[] } }>("/list", { params: { directory: getDirectory(), path }, signal });
    return data.data;
  }

  // ACT: 可选文件先按目录项判断存在性，避免对缺失文件发起必然 404 的读取；逐级列目录，父目录缺失时也不会产生 404。
  async function exists(path: string, signal?: AbortSignal) {
    const parts = path.replaceAll("\\", "/").split("/").filter(part => part && part !== ".");
    let parent = "";
    for (let i = 0; i < parts.length; i++) {
      const { entries } = await list(parent, signal);
      const target = cachePath(parts.slice(0, i + 1).join("/"));
      if (!entries.some(entry => cachePath(entry.path) === target)) return false;
      parent = parts.slice(0, i + 1).join("/");
    }
    return true;
  }

  async function read(path: string) {
    const { data } = await client.get<ArrayBuffer>("/read", { params: { directory: getDirectory(), path }, responseType: "arraybuffer" });
    return data;
  }

  async function importImage(url: string) {
    const { data } = await client.post<{ data: { path: string; mimeType: string } }>("/importImage", { directory: getDirectory(), url });
    return data.data;
  }

  async function cloneProject(project: { url: string; name: string }, signal?: AbortSignal) {
    const { data } = await client.post<{ data: { directory: string } }>("/clone", { directory: getDirectory(), ...project }, { baseURL: "/api/workspaces", signal });
    return data.data;
  }

  async function exportZip(signal?: AbortSignal, onProgress?: (loaded: number, total: number) => void) {
    const { data } = await client.get<Blob>("/export", {
      params: { directory: getDirectory() },
      responseType: "blob",
      signal,
      onDownloadProgress: event => onProgress?.(event.loaded, event.total ?? 0),
    });
    return data;
  }

  function acquireUrl(path: string, mimeType?: string) {
    const directory = getDirectory();
    const key = JSON.stringify([directory, path, mimeType]);
    let entry = fileUrls.get(key);
    if (!entry) {
      const url = client.get<Blob>("/read", { params: { directory, path }, responseType: "blob" })
        .then(({ data }) => URL.createObjectURL(mimeType ? new Blob([data], { type: mimeType }) : data));
      entry = { directory, path, url, users: 0 };
      fileUrls.set(key, entry);
      const current = entry;
      void url.catch(() => { if (fileUrls.get(key) === current) fileUrls.delete(key); });
    }
    const current = entry;
    current.users++;
    let released = false;
    return {
      url: current.url,
      release() {
        if (released) return;
        released = true;
        if (--current.users) return;
        if (fileUrls.get(key) === current) fileUrls.delete(key);
        // 等待中的读取也要在最后一个使用者离开后释放，不撤销其他节点仍使用的 URL。
        void current.url.then(url => URL.revokeObjectURL(url), () => {});
      },
    };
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
      params: { directory: getDirectory(), path, snapshot: true, maxBytes: options?.maxBytes }, signal: options?.signal,
    });
    return data.data;
  }

  async function writeTextSnapshot(path: string, text: string, snapshot: Pick<TextSnapshot, "revision" | "encoding">) {
    const directory = getDirectory();
    const { data } = await client.put<{ data: { revision: string } }>("/write", text, {
      params: { directory, path, expectedRevision: snapshot.revision, encoding: snapshot.encoding },
      headers: { "Content-Type": "application/octet-stream" },
    });
    invalidateUrls(directory, path);
    return data.data.revision;
  }

  async function write(path: string, content: string | Blob | ArrayBuffer, exclusive = false, signal?: AbortSignal, onProgress?: (event: AxiosProgressEvent) => void) {
    const directory = getDirectory();
    await client.put("/write", content, {
      params: { directory, path, exclusive }, signal, headers: { "Content-Type": "application/octet-stream" },
      ...(onProgress ? { onUploadProgress: onProgress } : {}),
    });
    invalidateUrls(directory, path);
  }

  function writeJson(path: string, data: unknown, exclusive = false) {
    return write(path, `${JSON.stringify(data, null, 2)}\n`, exclusive);
  }

  async function rename(path: string, target: string) {
    const directory = getDirectory();
    await client.post("/rename", { directory, path, target });
    invalidateUrls(directory, path);
    invalidateUrls(directory, target);
  }

  async function copy(path: string, target: string) {
    const directory = getDirectory();
    await client.post("/copy", { directory, path, target });
    invalidateUrls(directory, target);
  }

  async function reveal(path: string) {
    if (actualPlatform.isRemoteConnection) throw new Error("远程项目文件无法在本机文件管理器中定位，请下载或导出后查看。");
    if (actualPlatform.isMobile) throw new Error("移动端暂不支持在文件管理器中定位项目文件，请使用下载或导出保存文件。");
    await client.post("/reveal", { directory: getDirectory(), path });
  }

  async function remove(path: string, recursive = false) {
    const directory = getDirectory();
    await client.delete("/remove", { data: { directory, path, recursive } });
    invalidateUrls(directory, path);
  }

  async function mkdir(path: string, signal?: AbortSignal) {
    await client.post("/mkdir", { directory: getDirectory(), path }, { signal });
  }

  // 项目素材目录是文件树与素材引用的固定父目录；已存在或并发创建时不视为失败。
  async function ensureAssets(signal?: AbortSignal) {
    const { entries } = await list("", signal);
    if (entries.some(entry => entry.type === "directory" && entry.path === "assets")) return;
    await mkdir("assets", signal).catch(async error => {
      if (!axios.isAxiosError<{ data?: { code?: string } }>(error) || error.response?.data?.data?.code !== "EEXIST") throw error;
      await list("assets", signal);
    });
  }

  // ACT: 当前目录逐次读取；跨 await 或防抖的操作传入目录字符串，固定本次目标。
  return { list, exists, read, importImage, cloneProject, exportZip, acquireUrl, readText, readJson, readTextSnapshot, writeTextSnapshot, write, writeJson, rename, copy, reveal, remove, mkdir, ensureAssets };
}
