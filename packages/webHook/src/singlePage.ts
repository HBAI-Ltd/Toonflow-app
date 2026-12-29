// file: 页面不能注册 Service Worker。worker 中的 app.listen() 此时直接接管页面的 fetch。
import "./worker";
import { requestPath } from "./expressHook/request";

export function setPluginSource(script: HTMLScriptElement, code: string) {
  const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
  const release = () => URL.revokeObjectURL(url);
  script.addEventListener("load", release);
  script.addEventListener("error", release);
  script.src = url;
}

const sharedMediaUrls = new Map<string, { users: number; url: Promise<string> }>();

// 播放器会核对 currentSrc。同一工作区和文件路径复用已读取的 Blob 地址，所有租约释放后再回收。
export function acquireMediaUrl(source: string) {
  let entry = sharedMediaUrls.get(source);
  if (!entry) {
    const current = entry = {
      users: 0,
      url: fetch(source).then(async response => {
        if (!response.ok) throw new Error("读取媒体失败");
        return URL.createObjectURL(await response.blob());
      }).catch(error => {
        if (sharedMediaUrls.get(source) === current) sharedMediaUrls.delete(source);
        throw error;
      }),
    };
    sharedMediaUrls.set(source, entry);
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
      if (sharedMediaUrls.get(source) === current) sharedMediaUrls.delete(source);
      void current.url.then(address => URL.revokeObjectURL(address), () => {});
    },
  };
}

// 缩略图和素材库直接给元素设置接口地址，没有租约。只接管这两类地址。
const loading = new WeakMap<Element, ReturnType<typeof acquireMediaUrl>>();
const urls = new FinalizationRegistry<() => void>(release => release());
const root = new URL("/", location.href).href;
function mediaSource(value: string) {
  if (typeof value !== "string" || !(value.startsWith("/api/") || value.startsWith(root))) return;
  const url = new URL(value, location.href);
  const path = requestPath(url);
  if (path === "/api/assets/read" || path === "/api/workspaces/files/read" && url.searchParams.has("thumbnail")) return url.href;
}

for (const prototype of [HTMLImageElement.prototype, HTMLMediaElement.prototype]) {
  const source = Object.getOwnPropertyDescriptor(prototype, "src")!;
  Object.defineProperty(prototype, "src", {
    ...source,
    set(value: string) {
      loading.get(this)?.release();
      loading.delete(this);
      urls.unregister(this);
      const path = mediaSource(value);
      if (!path) return source.set!.call(this, value);
      const media = acquireMediaUrl(path);
      loading.set(this, media);
      void media.url.then(address => {
        if (loading.get(this) !== media) return;
        urls.register(this, media.release, this);
        source.set!.call(this, address);
      }, () => {
        if (loading.get(this) === media) this.dispatchEvent(new Event("error"));
      });
    },
  });
}
const decode = HTMLImageElement.prototype.decode;
HTMLImageElement.prototype.decode = async function () {
  await loading.get(this)?.url;
  return decode.call(this);
};
