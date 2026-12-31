import { Buffer } from "buffer/";

// 由无同源权限的沙盒启动。只能拿到这次调用的供应商配置和用户选定的素材。
const scope = self as unknown as DedicatedWorkerGlobalScope;
Object.assign(scope, { Buffer });

function unsupported(): never {
  throw new Error("此供应商需要桌面端的原生处理能力");
}

type Input = { type: "binary" | "base64"; mimeType: string; data: string | Uint8Array } | { type: "url"; url: string };
async function bitmap(input: Input) {
  if (input.type === "url") {
    const response = await fetch(input.url, { credentials: "omit" });
    if (!response.ok) throw new Error("无法读取参考图");
    return createImageBitmap(await response.blob());
  }
  const bytes = typeof input.data === "string" ? Buffer.from(input.data, "base64") : input.data;
  return createImageBitmap(new Blob([new Uint8Array(bytes)], { type: input.mimeType }));
}

const media = {
  async inspectImage(input: Input) {
    const image = await bitmap(input);
    try {
      return { width: image.width, height: image.height, format: input.type === "url" ? "" : input.mimeType.split("/")[1] };
    } finally { image.close(); }
  },
  async resizeImage(input: Input, options: { width?: number; height?: number; format?: string; quality?: number }) {
    const image = await bitmap(input);
    try {
      const width = options.width ?? Math.round(image.width * (options.height ?? image.height) / image.height);
      const height = options.height ?? Math.round(image.height * width / image.width);
      if (width < 1 || height < 1 || width * height > 64000000) throw new Error("图片尺寸超出浏览器限制");
      const canvas = new OffscreenCanvas(width, height);
      canvas.getContext("2d")!.drawImage(image, 0, 0, width, height);
      const quality = options.quality === undefined ? undefined : options.quality / 100;
      const blob = await canvas.convertToBlob({ type: "image/" + (options.format ?? "png"), quality });
      return { type: "binary", mimeType: blob.type, data: new Uint8Array(await blob.arrayBuffer()) };
    } finally { image.close(); }
  },
};

scope.onmessage = async ({ data: { code, config, method, request } }) => {
  try {
    const exports: { default?: Record<string, (input: unknown) => unknown> } = {};
    new Function("exports", code)(exports);
    const definition = exports.default;
    const generate = definition?.[method];
    if (typeof generate !== "function") throw new Error("供应商不支持此操作");
    const context = {
      config, signal: new AbortController().signal,
      tool: {
        media, audio: { convert: unsupported }, hash: unsupported, image: unsupported, ffmpeg: unsupported, terminal: unsupported,
        errorMessage: (reason: unknown) => typeof reason === "string" ? reason : "供应商请求失败",
        fetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, { ...init, credentials: "omit" }),
      },
    };
    const input = method !== "getPrice" && definition?.processMedia ? await definition.processMedia.call(context, request) : request;
    const value = await generate.call(context, input);
    scope.postMessage({ value });
  } catch (error) {
    scope.postMessage({ error: error instanceof TypeError && error.message === "Failed to fetch"
      ? "无法连接供应商，请检查网络及其浏览器跨域设置"
      : error instanceof Error ? error.message : "媒体供应商执行失败" });
  }
};
