import { effectScope, onScopeDispose, shallowRef, watch, type EffectScope, type Ref } from "vue";
import { useVueFlow } from "@vue-flow/core";

/** 画布缩略图的最长边；原图不超过它的 1.25 倍时直接显示原图。 */
export const thumbnailSize = 1024;
const thumbnails = new Map<string, { users: number; url: Promise<string> }>();
const zoomLevels = new Map<string, { level: Ref<number>; users: number; scope: EffectScope }>();

async function createThumbnail(source: string, width: number, height: number) {
  const blob = await (await fetch(source)).blob();
  // 动图和矢量图保留原图，避免丢失动画或清晰度。
  if (!/^image\/(png|jpeg|webp|avif|bmp)$/.test(blob.type)) return "";
  const scale = thumbnailSize / Math.max(width, height);
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));
  // 由浏览器在后台线程解码并缩放，主线程只绘制一张小图。
  const bitmap = await createImageBitmap(blob, { resizeWidth: targetWidth, resizeHeight: targetHeight, resizeQuality: "high" });
  const canvas = document.createElement("canvas");
  try {
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    // ACT: 加速画布编码前会在主线程同步回读像素（约每张数毫秒，仅首次生成）；软件画布会改在主线程编码 WebP，实测更慢。
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
    // 不支持 WebP 编码的环境会回退为 PNG。
    const thumbnail = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", 0.92));
    if (!thumbnail) throw new Error("缩略图编码失败");
    return URL.createObjectURL(thumbnail);
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 0;
  }
}

/**
 * 画布上用缩小的副本显示大图：原图每次缩放都要整张重新解码，占用的解码缓存和显存也按原尺寸计算。
 * 同一地址的节点共用一份缩略图，最后一个使用者释放时回收；生成失败时返回空串，继续显示原图。
 */
export function acquireThumbnail(source: string, width: number, height: number) {
  let entry = thumbnails.get(source);
  if (!entry) {
    entry = { users: 0, url: createThumbnail(source, width, height).catch(() => "") };
    thumbnails.set(source, entry);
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
      if (thumbnails.get(source) === current) thumbnails.delete(source);
      void current.url.then(url => { if (url) URL.revokeObjectURL(url); });
    },
  };
}

/**
 * 画布当前缩放（含设备像素比）按 2 的幂向上取整的档位，最多比实际高一倍，节点据此提前切回原图。
 * ACT: 每个画布共用一个视口监听，只有跨档时才通知图片节点，平移不触发；切换窗口所在屏幕后到下次缩放才按新像素比计算。
 */
export function useZoomLevel() {
  const { id, viewport } = useVueFlow();
  let entry = zoomLevels.get(id);
  if (!entry) {
    const level = shallowRef(1);
    const scope = effectScope(true);
    scope.run(() => watch(() => 2 ** Math.ceil(Math.log2(viewport.value.zoom * devicePixelRatio)), value => { level.value = value; }, { immediate: true }));
    entry = { level, users: 0, scope };
    zoomLevels.set(id, entry);
  }
  const current = entry;
  current.users++;
  onScopeDispose(() => {
    if (--current.users) return;
    current.scope.stop();
    if (zoomLevels.get(id) === current) zoomLevels.delete(id);
  });
  return current.level;
}
