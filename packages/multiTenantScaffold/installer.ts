import { z } from "zod";
import { manifestSchema, moduleAccessSchema, selection } from "./extension";

export const bundlePrefix = "/*! toonflowTenantPackage:";
export const bundleLimit = 32 * 1024 * 1024;
const envelope = z.strictObject({
  format: z.literal(1),
  manifest: z.string().min(1).max(128 * 1024),
  digest: selection.shape.digest,
  server: z.string().min(1).optional(),
});

function parseJson(text: string) {
  try { return JSON.parse(text); }
  catch { throw new Error("无法读取模块信息，请使用脚手架生成的文件。"); }
}

function parseManifest(value: unknown) {
  const result = manifestSchema.safeParse(value);
  if (!result.success || !/^[a-z][a-zA-Z0-9]{0,63}$/.test(result.data.slot) || result.data.schema.id !== result.data.slot) {
    throw new Error("模块标识、接口版本或数据版本无效。");
  }
  return result.data;
}

function pageManifest(source: string, web: string) {
  const header = source.match(/^\/\*! toonflowTenant:([^\r\n]+) \*\/\r?\n/)?.[1];
  if (header) {
    const { needsServer, ...info } = parseJson(header) ?? {};
    if (needsServer) throw new Error("这是旧版页面文件，缺少服务端代码。请用新版脚手架重新打包。");
    return parseManifest({ ...info, web });
  }
  // 老版单文件没有版本头，仅识别脚手架的 UMD 登记名，默认仅在后台加载。
  const slot = source.slice(0, 4096).match(/\.toonflowTenantModules\.([a-z][a-zA-Z0-9]{0,63})\s*=/)?.[1];
  if (!slot) throw new Error("未识别到多租户页面入口，请选择脚手架生成的 .mt.js 安装包。");
  return parseManifest({
    slot, packageId: "custom." + slot, version: "0.0.0-" + web.slice(0, 12), hostApi: 1, web, api: "extension",
    schema: { id: slot, writeVersion: 1, readRange: "1" }, access: { roles: ["admin"] },
  });
}

// 安装包首行是静态 JSON，正文只包含前端 UMD。预览和安装都不加载脚本。
export async function prepareModulePackage(bundle: string, sha256: (text: string) => string | Promise<string>) {
  if (!bundle.startsWith(bundlePrefix)) {
    // 已发布的纯前端单文件仍可独立安装。
    const manifest = pageManifest(bundle, await sha256(bundle));
    if (manifest.server || manifest.mode) throw new Error("请使用新版脚手架生成完整的 .mt.js 安装包。");
    const text = JSON.stringify(manifest, null, 2);
    return {
      manifest, digest: await sha256(text), access: manifest.access ?? moduleAccessSchema.parse({ roles: ["admin"] }),
      files: { manifest: text, web: bundle, server: undefined },
    };
  }

  const end = bundle.indexOf("\n");
  const header = bundle.slice(0, end).replace(/\r$/, "");
  if (end < 0 || !header.endsWith(" */")) throw new Error("安装包文件头不完整，请重新打包。");
  const result = envelope.safeParse(parseJson(header.slice(bundlePrefix.length, -3)));
  if (!result.success) throw new Error("安装包格式无效，请用新版脚手架重新打包。");
  const { manifest: text, digest, server } = result.data;
  if (await sha256(text) !== digest) throw new Error("模块清单摘要不一致。");
  const manifest = parseManifest(parseJson(text));
  if (manifest.mode || !manifest.access) throw new Error("缺少有效的模块入口声明。");
  const web = bundle.slice(end + 1) || undefined;
  if (!web && !server || web?.startsWith(bundlePrefix)) throw new Error("模块入口缺失或重复封装。");
  if (manifest.web !== (web && await sha256(web)) || manifest.server !== (server && await sha256(server))) {
    throw new Error("模块入口与清单不一致，请使用原始 .mt.js 安装包。");
  }
  return { manifest, digest, access: manifest.access, files: { manifest: text, web, server } };
}
