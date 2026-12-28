import { z } from "zod";
import { getChannel } from "@/utils/channel";
import type { VendorKind } from "@/utils/channel/types";
import { validateMediaProviderSource, validateTextProviderSource } from "@/utils/media/provider";
import { decodeText } from "@/utils/plugins/install";
import { downloadPublicFile } from "@/utils/workspace/download";

export const listSchema = z.strictObject({ kind: z.enum(["language", "media"]) });
export const sourceSchema = listSchema.extend({ id: z.string().max(96).regex(/^[a-z][a-zA-Z0-9]*$/) });

// 链接只用于下载源码；单机安装和多租户解析分别在各自入口校验、保存。
export async function downloadSource(url: string, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(30000);
  const bytes = await downloadPublicFile(url.trim(), {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout, maxBytes: 1024 * 1024, label: "供应商文件",
  }).catch(cause => {
    signal?.throwIfAborted();
    if (timeout.aborted) throw Object.assign(new Error("供应商文件下载超时（30 秒），请检查网络后重试"), { status: 504 });
    if (cause instanceof Error && "status" in cause) throw cause;
    throw Object.assign(new Error("供应商文件下载连接失败，请检查文件链接、网络或 HTTPS 证书", { cause }), { status: 502 });
  });
  const source = decodeText(bytes);
  if (!source.trim() || /^\s*(?:<|[\[{])/.test(source)) {
    throw Object.assign(new Error("链接返回的内容不是供应商代码，请使用 .ts 文件直链，不要填写中转站地址或 API Base URL"), { status: 400 });
  }
  return source;
}

export async function getSource(id: string, kind: VendorKind, signal?: AbortSignal) {
  const { source } = await getChannel().getVendorSource(id, kind, { signal });
  // ACT: 在线源码只做 AST 校验，用户安装后才沿已有供应商运行入口加载。
  const parsed = kind === "language" ? validateTextProviderSource(source) : validateMediaProviderSource(source);
  if (parsed.id !== id || id.toLowerCase() === "toonflow") {
    throw Object.assign(new Error("供应商源码 ID 与所选供应商不一致或使用了账号保留 ID"), { status: 502 });
  }
  if ("configuration" in parsed) {
    const { configuration, ...metadata } = parsed;
    return { source, provider: { ...metadata, ...configuration } };
  }
  return { source, provider: parsed };
}
