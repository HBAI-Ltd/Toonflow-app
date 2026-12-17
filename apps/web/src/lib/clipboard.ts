import axios from "axios";
import http from "./http";
import { actualPlatform } from "./platform";

const headers = { "x-toonflow-desktop": "1" };
// 能否把文件放进剪贴板：浏览器的剪贴板接口只收文字和图片，只有连着本机的桌面端（Windows、macOS）能调系统的“复制文件”。
export const clipboardFilesSupported = actualPlatform.isLocalDesktop && (actualPlatform.isWindows || actualPlatform.isMac);

export async function readClipboardText(): Promise<string> {
  if (!actualPlatform.isDesktop) return navigator.clipboard.readText();
  const { data } = await axios.post<{ code: number; data: { text: string }; message: string }>("/api/desktop/clipboard/read", {}, { headers });
  if (data.code !== 200) throw new Error(data.message || "读取剪贴板失败");
  return data.data.text;
}

export async function readClipboardImage(): Promise<Blob | null> {
  if (actualPlatform.isDesktop) {
    const { data } = await axios.post<{ code: number; data: { image: string | null }; message: string }>("/api/desktop/clipboard/read", { format: "image" }, { headers });
    if (data.code !== 200) throw new Error(data.message || "读取剪贴板图片失败");
    if (!data.data.image) return null;
    const binary = atob(data.data.image);
    return new Blob([Uint8Array.from(binary, (char) => char.charCodeAt(0))], { type: "image/png" });
  }
  if (!navigator.clipboard?.read) throw new Error("当前环境不支持读取剪贴板图片");
  for (const item of await navigator.clipboard.read()) {
    const imageType = item.types.find((type) => type.startsWith("image/"));
    if (imageType) return item.getType(imageType);
  }
  return null;
}

function clipboardFile(type: string, base64: string, name: string) {
  const binary = atob(base64);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new File([bytes], name, { type });
}

export function getClipboardFiles(event: ClipboardEvent, textToFile?: (text: string) => File | undefined): Promise<File[]> | undefined {
  const transfer = event.clipboardData;
  const files = Array.from(transfer?.files ?? []);
  if (!files.length) {
    for (const item of Array.from(transfer?.items ?? [])) {
      const file = item.kind === "file" ? item.getAsFile() : null;
      if (file) files.push(file);
    }
  }
  if (files.length) return Promise.resolve(files);
  const text = transfer?.getData("text/plain") ?? "";
  if (text) {
    const file = textToFile?.(text);
    if (file) return Promise.resolve([file]);
  } else if (event.isTrusted && actualPlatform.isDesktop) {
    // 部分桌面 WebView 不在粘贴事件中提供图片，交给原生剪贴板读取。
    return readClipboardFiles();
  }
}

export async function readClipboardFiles(): Promise<File[]> {
  if (actualPlatform.isDesktop) {
    const { data } = await axios.post<{ code: number; data: { files: { name: string; mimeType: string; data: string }[] }; message: string }>(
      "/api/desktop/clipboard/read",
      { format: "files" },
      { headers }
    );
    if (data.code !== 200) throw new Error(data.message || "读取剪贴板文件失败");
    return data.data.files.map(file => clipboardFile(file.mimeType, file.data, file.name));
  }
  if (!navigator.clipboard?.read) throw new Error("当前环境不支持读取剪贴板文件");
  const files: File[] = [];
  for (const item of await navigator.clipboard.read()) {
    for (const type of item.types.filter(type => /^(image|audio|video)\//.test(type))) {
      const extension = type.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "bin";
      files.push(new File([await item.getType(type)], "pasted-media-" + (files.length + 1) + "." + extension, { type }));
    }
  }
  return files;
}

function blobBase64(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error ?? new Error("图片读取失败"));
    reader.readAsDataURL(blob);
  });
}

async function imagePngBlob(image: Blob) {
  if (image.type === "image/png") return image;
  const bitmap = await createImageBitmap(image);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前环境无法处理图片");
    context.drawImage(bitmap, 0, 0);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("图片转换失败")), "image/png"));
  } finally {
    bitmap.close();
  }
}
export async function writeClipboardImage(image: Blob): Promise<void> {
  if (actualPlatform.isDesktop) {
    const { data } = await axios.post<{ code: number; message: string }>("/api/desktop/clipboard/write", {
      format: "image",
      image: await blobBase64(image),
    }, { headers });
    if (data.code !== 200) throw new Error(data.message || "写入剪贴板图片失败");
    return;
  }
  if (!navigator.clipboard?.write) throw new Error("当前环境不支持写入剪贴板图片");
  await navigator.clipboard.write([new ClipboardItem({ "image/png": await imagePngBlob(image) })]);
}
// 把工作区里的文件按“复制文件”放进本机剪贴板，可以粘贴到文件管理器和其他应用；调用前先看 clipboardFilesSupported。
export async function writeClipboardFiles(directory: string, paths: string[]): Promise<void> {
  await http({ method: "POST", url: "/api/desktop/clipboard/write", data: { format: "files", directory, paths }, headers });
}
export async function writeClipboardText(text: string): Promise<void> {
  if (!actualPlatform.isDesktop) return navigator.clipboard.writeText(text);
  const { data } = await axios.post<{ code: number; message: string }>("/api/desktop/clipboard/write", { text }, { headers });
  if (data.code !== 200) throw new Error(data.message || "写入剪贴板失败");
}
