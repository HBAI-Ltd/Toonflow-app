import axios from "axios";
import { ElMessage } from "element-plus";
import { actualPlatform } from "./platform";
import { publicWeb } from "@/stores/multiTenant";

declare global {
  interface WindowEventMap {
    "toonflow:mobile-save": CustomEvent<{ requestId: string; saved: boolean; error?: string }>;
  }
}

export default async function saveFile(content: Blob | (() => Promise<Blob>), fileName: string): Promise<boolean> {
  if (!publicWeb.value && actualPlatform.isMobile) {
    const blob = typeof content === "function" ? await content() : content;
    const { data } = await axios.post<{ url: string }>("/api/mobile/exports", blob, {
      params: { fileName }, headers: { "Content-Type": "application/octet-stream" },
    });
    if (typeof data?.url !== "string" || !/^\/api\/mobile\/exports\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(data.url)) {
      throw new Error("导出接口返回了无效的文件地址");
    }
    const requestId = crypto.randomUUID();
    const target = new URL("toonflow://save");
    target.search = new URLSearchParams({ requestId, url: new URL(data.url, window.location.origin).href, fileName }).toString();
    return new Promise<boolean>((resolve, reject) => {
      const handleSaved = (event: WindowEventMap["toonflow:mobile-save"]) => {
        const detail = event.detail;
        if (detail?.requestId !== requestId) return;
        window.removeEventListener("toonflow:mobile-save", handleSaved);
        if (detail.error) reject(new Error(detail.error));
        else if (typeof detail.saved !== "boolean") reject(new Error("保存文件返回了无效结果"));
        else resolve(detail.saved);
      };
      window.addEventListener("toonflow:mobile-save", handleSaved);
      window.location.href = target.href;
    });
  }
  if (!publicWeb.value && actualPlatform.isDesktop) {
    const { data: selectData } = await axios.post<{ code: number; data: { token: string | null }; message?: string }>(
      "/api/desktop/selectSaveFile",
      { fileName },
      { headers: { "x-toonflow-desktop": "1" } },
    );
    if (selectData.code !== 200) throw new Error(selectData.message || "选择保存位置失败");
    const token = selectData.data?.token;
    if (!token) return false;
    const blob = typeof content === "function" ? await content() : content;
    const { data } = await axios.post<{ code: number; data: { saved: boolean }; message?: string }>("/api/desktop/saveFile", blob, {
      params: { token },
      headers: { "Content-Type": "application/octet-stream", "x-toonflow-desktop": "1" },
    });
    if (data.code !== 200 || typeof data.data?.saved !== "boolean") throw new Error(data.message || "保存文件失败");
    return data.data.saved;
  }
  const blob = typeof content === "function" ? await content() : content;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}

export function registerDownloads() {
  const pending = new WeakSet<HTMLAnchorElement>();
  function handleDownload(event: MouseEvent) {
    const link = event.composedPath().find(element => element instanceof HTMLAnchorElement && element.hasAttribute("download")) as HTMLAnchorElement | undefined;
    if (!link?.href || event.button !== 0) return;
    const url = new URL(link.href);
    if (url.origin !== window.location.origin || !["blob:", "http:", "https:"].includes(url.protocol)) return;
    event.preventDefault();
    if (pending.has(link) || link.getAttribute("aria-disabled") === "true") return;
    pending.add(link);
    link.dispatchEvent(new CustomEvent("downloadstate", { detail: true }));
    // ACT: 捕获同源下载以兼容已安装节点；Android 先暂存内容，再交给系统文件选择器。
    // ACT: 部分 Chromium 环境下 XHR 的 blob 响应在大文件（约 10 MB 起的视频）上会以 net::ERR_FAILED 失败，改读 ArrayBuffer 再自建 Blob；代价是读取时短暂占用双份内存。
    // 不少库在 click() 后立刻同步撤销 blob 地址（Markdown 的图片、代码下载就是），而保存要先等用户选位置，所以 blob 地址在点击当下就开始读，等到写入时地址早已失效。
    const blobContent = url.protocol === "blob:"
      ? fetch(url.href).then(async response => new Blob([await response.arrayBuffer()], { type: response.headers.get("content-type") ?? "" }))
      : undefined;
    // 用户取消选择位置时不再用到读取结果，接住它的失败，避免未处理的拒绝。
    blobContent?.catch(() => {});
    void saveFile(blobContent ? () => blobContent : () => axios.get<ArrayBuffer>(url.href, { responseType: "arraybuffer" }).then(({ data, headers }) => new Blob([data], { type: String(headers["content-type"] || "") })), link.download || "download").catch(error => {
      ElMessage.error(axios.isAxiosError<{ message?: string }>(error) ? error.response?.data?.message || error.message : error instanceof Error ? error.message : "保存文件失败");
    }).finally(() => {
      pending.delete(link);
      link.dispatchEvent(new CustomEvent("downloadstate", { detail: false }));
    });
  }
  if (!publicWeb.value && (actualPlatform.isDesktop || actualPlatform.isMobile)) document.addEventListener("click", handleDownload, true);
  return () => document.removeEventListener("click", handleDownload, true);
}
