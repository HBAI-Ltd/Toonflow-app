import { translate } from "@toonflow/i18n/vue";
import { bundleLimit, prepareModulePackage } from "@toonflow/multi-tenant-scaffold/installer";

export type ModuleRelease = {
  packageId: string; version: string; digest: string; web?: string; server?: string;
  trust: "host" | "isolated"; roles: string[]; installed: boolean; bundled: boolean; uploaded?: boolean;
};
export type PackageItem = { slot: string; displayName: string; releases: ModuleRelease[] };
export type Upload = {
  item: PackageItem; release: ModuleRelease; name: string; bundle: string;
};

async function sha256(text: string) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(hash, value => value.toString(16).padStart(2, "0")).join("");
}

// 预览只读取安装包，确认后把原文件交给服务端独立解析和校验。
export async function inspectPackage(input: File[], items: PackageItem[], target?: string): Promise<Upload> {
  const file = input[0];
  if (input.length !== 1 || !file?.size || !/^[a-z][a-zA-Z0-9]{0,63}\.mt\.js$/.test(file.name)) {
    throw new Error(translate("请选择一个非空的 .mt.js 安装包。"));
  }
  if (file.size > bundleLimit) throw new Error(translate("模块安装包不能超过 32 MiB。"));
  const bundle = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
  const { manifest, digest, access } = await prepareModulePackage(bundle, sha256);
  const { slot, packageId, version, web, server } = manifest;
  if (target !== undefined && slot !== target) throw new Error(translate("所选文件不属于当前模块，请检查模块标识。"));
  if (file.name !== slot + ".mt.js") throw new Error(translate("安装包文件名与模块标识不一致。") + " " + slot);

  const releases = items.find(item => item.slot === slot)?.releases ?? [];
  if (releases.some(release => release.installed && release.packageId === packageId && release.version === version)) {
    throw new Error(translate("该版本已安装，可在模块详情中查看或启用。"));
  }
  return {
    item: { slot, displayName: manifest.displayName ?? slot, releases },
    release: { packageId, version, digest, web, server, roles: access.roles, trust: "host", installed: false, bundled: false },
    name: file.name, bundle,
  };
}
