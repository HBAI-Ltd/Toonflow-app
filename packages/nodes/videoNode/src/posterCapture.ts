// 截取视频当前帧作为封面。读回像素和编码放在后台线程：在主线程上做一帧要二十多毫秒，打开画布时几十个视频连着做会卡顿。
const workerSource = `
self.onmessage = async ({ data: { id, bitmap } }) => {
  let blob;
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext("bitmaprenderer").transferFromImageBitmap(bitmap);
    blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.85 });
    if (blob.type !== "image/webp") blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 });
  } catch {}
  self.postMessage({ id, blob });
};`;
let worker: Worker | undefined;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let sequence = 0;
const pending = new Map<number, (blob: Blob | undefined) => void>();

function stopWorker() {
  worker?.terminate();
  worker = undefined;
  for (const resolve of pending.values()) resolve(undefined);
  pending.clear();
}

function encodeInWorker(bitmap: ImageBitmap) {
  clearTimeout(idleTimer);
  if (!worker) {
    worker = new Worker(URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" })));
    worker.onmessage = ({ data }: MessageEvent<{ id: number; blob?: Blob }>) => {
      pending.get(data.id)?.(data.blob);
      pending.delete(data.id);
      // 一批视频处理完后不再占着线程。
      if (!pending.size) idleTimer = setTimeout(stopWorker, 10000);
    };
    worker.onerror = stopWorker;
  }
  const id = ++sequence;
  return new Promise<Blob | undefined>(resolve => {
    pending.set(id, resolve);
    worker!.postMessage({ id, bitmap }, [bitmap]);
  });
}

/**
 * 返回缩放到指定大小的封面图片，失败时返回 undefined。
 * ACT: 不支持 WebP 编码的内核（WebKit）得到的是 JPEG 内容；不支持后台线程或离屏画布的内核退回页面画布，在主线程读回这一帧。
 */
export async function capturePoster(video: HTMLVideoElement, width: number, height: number) {
  try {
    const blob = await encodeInWorker(await createImageBitmap(video, { resizeWidth: width, resizeHeight: height, resizeQuality: "high" }));
    if (blob) return blob;
  } catch { /* 退回页面画布 */ }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")?.drawImage(video, 0, 0, width, height);
  const encode = (type: string) => new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, 0.85));
  let blob = await encode("image/webp");
  if (blob?.type !== "image/webp") blob = await encode("image/jpeg");
  canvas.width = canvas.height = 0;
  return blob ?? undefined;
}
