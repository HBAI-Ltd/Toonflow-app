import { ref, shallowRef, watch, type Ref } from "vue";
import { nodeFetch } from "@toonflow/nodes-scaffold/nodeFetch";
import type { WorkspaceFiles } from "@toonflow/nodes-scaffold/workspaceFiles";
import type { NodeMediaValue } from "@toonflow/nodes-scaffold/values";
import { localVersionFromHeaders, mediaVersionFromHeaders } from "./mediaPreview";
import { getMediaMimeType } from "./mediaTypes";

export type HeadSnapshot = { ok: boolean; size: number | null; strongVersion: string; localVersion: string; modified: string | null; etag?: string };

export function parseContentLength(headers: Headers) {
  const length = headers.get("content-length");
  const bytes = Number(length);
  return length?.trim() && Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : null;
}

export async function readHead(src: string, signal: AbortSignal): Promise<HeadSnapshot> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const timer = setTimeout(cancel, 15000);
  signal.addEventListener("abort", cancel, { once: true });
  try {
    signal.throwIfAborted();
    const response = await nodeFetch(src, { method: "HEAD", cache: "no-store", signal: controller.signal });
    const size = response.ok ? parseContentLength(response.headers) : null;
    const strongVersion = response.ok ? mediaVersionFromHeaders(response.headers) : "";
    const localVersion = response.ok ? localVersionFromHeaders(response.headers) : "";
    await response.body?.cancel();
    return { ok: response.ok, size, strongVersion, localVersion, etag: response.headers.get("etag") ?? undefined, modified: response.headers.get("last-modified") };
  } catch {
    return { ok: false, size: null, strongVersion: "", localVersion: "", modified: null };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
  }
}

// 弱标签和修改时间只能排除冲突。部分存储的分段响应不提供其中一项。
export function hasVersionConflict(head: HeadSnapshot, modified?: string | null, etag?: string | null) {
  if (etag && head.etag && etag !== head.etag) return true;
  return !!modified && !!head.modified && modified !== head.modified && Date.parse(modified) !== Date.parse(head.modified);
}

export function trustedHeaderVersion(head: HeadSnapshot) {
  return head.strongVersion || head.localVersion;
}

// 弱 ETag 与秒级修改时间在等长同秒覆盖下会碰撞，不作为版本一致的充分条件；只认可强 ETag 或本机精确变化标记。
export function isSameTrustedVersion(before: HeadSnapshot, after: HeadSnapshot) {
  if (!before.ok || !after.ok) return false;
  if (before.size !== null && after.size !== null && before.size !== after.size) return false;
  const beforeVersion = trustedHeaderVersion(before);
  const afterVersion = trustedHeaderVersion(after);
  return !!beforeVersion && beforeVersion === afterVersion;
}

// 播放器与详情各自打开文件。只有播放地址真正绑定过版本，才能用它的时长校正详情。
export function useVideoSource(source: () => string, file: () => NodeMediaValue | undefined, wanted: Ref<boolean>, workspace?: () => WorkspaceFiles) {
  const src = ref("");
  const version = shallowRef<File | string>();
  const checking = ref(false);
  watch([source, () => file()?.url, wanted], async ([url, path, active], previous, onCleanup) => {
    // 只收起视频元素时保留已取得的预览来源和时长，标题栏打开详情仍会用到。
    const sameFile = url === previous?.[0] && path === previous?.[1];
    if (sameFile && (!active || src.value.startsWith("blob:") && src.value === url)) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    onCleanup(() => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    });
    // 再次指向同一视频时先复核版本，核对期间不挂载播放器，也不提前释放已有兼容预览。
    const recheck = active && sameFile && typeof version.value === "string";
    checking.value = recheck;
    if (!recheck) {
      version.value = undefined;
      src.value = "";
    }
    if (!url || !active) return;
    if (url.startsWith("blob:") || !path || !workspace) {
      src.value = url;
      return;
    }
    const { signal } = controller;
    try {
      const files = workspace();
      if (files.mediaSnapshot) {
        const snapshot = await files.mediaSnapshot(path, signal);
        if (signal.aborted) return;
        version.value = snapshot;
        objectUrl = URL.createObjectURL(typedMediaFile(snapshot, file()?.mimeType));
        src.value = objectUrl;
        return;
      }
      if (files.mediaReadUrl) {
        const head = await readHead(url, signal);
        if (signal.aborted) return;
        const tag = trustedHeaderVersion(head);
        if (tag) {
          src.value = files.mediaReadUrl(path, { version: tag });
          version.value = tag;
          return;
        }
      }
    } catch {
      // 取不到版本时仍允许直接播放，详情独立探测。
    } finally {
      if (!signal.aborted) checking.value = false;
    }
    if (!signal.aborted) {
      version.value = undefined;
      src.value = url;
    }
  }, { immediate: true });
  return { src, version, checking };
}

export function typedMediaFile(file: File, type?: string) {
  const mime = getMediaMimeType({ name: file.name, type: type ?? file.type });
  return file.type || !mime ? file : file.slice(0, file.size, mime);
}

// 仅在本机浏览器快照的时长发生分歧时比较内容。按块读取，旧快照失效时放弃校正。
export async function sameBrowserFile(left: File, right: File, signal: AbortSignal) {
  if (left.size !== right.size || left.lastModified !== right.lastModified) return false;
  const chunk = 1024 * 1024;
  try {
    for (let offset = 0; offset < left.size; offset += chunk) {
      if (signal.aborted) return false;
      const [a, b] = await Promise.all([left.slice(offset, offset + chunk).arrayBuffer(), right.slice(offset, offset + chunk).arrayBuffer()]);
      const first = new Uint8Array(a);
      const second = new Uint8Array(b);
      if (first.length !== second.length) return false;
      for (let i = 0; i < first.length; i++) if (first[i] !== second[i]) return false;
    }
    return true;
  } catch {
    return false;
  }
}
