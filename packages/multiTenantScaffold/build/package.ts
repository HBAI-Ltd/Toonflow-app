import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { mkdir, writeAtomic } from "@toonflow/file";
import { approvalSchema, manifestSchema, tenantWebFile } from "../extension";
import { bundleLimit, bundlePrefix } from "../installer";
import { deviceName } from "./config";
import type { TenantBuild } from "./config";

export type TenantFiles = { web?: string | Uint8Array; server?: string | Uint8Array };
type Identity = { slot: string; packageId: string; version: string; dataVersion?: TenantBuild["dataVersion"]; mode?: "isolated" };
export const digest = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const json = (value: unknown) => JSON.stringify(value, null, 2);

type Grants = Pick<TenantBuild, "roles" | "paths" | "posts" | "events" | "memberUi"> & { scope?: string };
type Metadata = Pick<TenantBuild, "api" | "displayName" | "description" | "disableNotice" | "priority" | "provides">;

function packageMetadata(id: Identity, info?: Metadata, requested?: Grants) {
  const { slot, packageId, version, mode } = id;
  const access = requested && {
    roles: requested.roles, paths: requested.paths, posts: requested.posts, events: requested.events, memberUi: requested.memberUi,
  };
  return manifestSchema.parse({
    ...info, slot, packageId, version, hostApi: 1, mode, access,
    schema: { id: slot, ...(id.dataVersion ?? { writeVersion: 1, readRange: "1" }) },
  });
}

export function describePackage(id: Identity, files: TenantFiles, info?: Metadata, requested?: Grants) {
  const { slot, packageId, version, mode } = id;
  if (!/^[a-z][a-zA-Z0-9]{0,63}$/.test(slot) || packageId.toLowerCase().startsWith("standard.") ||
      deviceName.test(packageId) || (!files.web && !files.server)) throw new Error("模块身份或入口无效");
  const web = files.web ? digest(files.web) : undefined;
  const server = files.server ? digest(files.server) : undefined;
  const manifest = json({ ...packageMetadata(id, info, requested), web, server });
  const choice = { packageId, version, digest: digest(manifest) };
  const plan = { slots: { [slot]: choice } };
  const approval = requested?.scope === undefined ? undefined
    : approvalSchema.parse({ ...info, ...requested, slot, ...choice, trust: mode ?? "host", web, server });
  return { approval, plan, manifest, choice };
}

// 仅开发交付物包含服务代码。预装、站点分发和网页请求都使用拆分后的原始入口。
export function createTenantBundle(manifest: string, files: TenantFiles) {
  const text = (input?: string | Uint8Array) => typeof input === "string" ? input
    : input && new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(input);
  const web = text(files.web) ?? "";
  if (web.startsWith(bundlePrefix)) throw new Error("请勿重复封装 .mt.js 安装包");
  if (Buffer.byteLength(manifest) > 128 * 1024) throw new Error("模块清单不能超过 128 KiB");
  const header = JSON.stringify({ format: 1, manifest, digest: digest(manifest), server: text(files.server) })
    .replaceAll("/", "\\u002f").replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");
  const bundle = bundlePrefix + header + " */\n" + web;
  if (Buffer.byteLength(bundle) > bundleLimit) throw new Error("模块安装包不能超过 32 MiB");
  return bundle;
}

export async function publishTenantModule(root: string, id: Identity, files: TenantFiles, requested?: Grants, info?: Metadata) {
  const { packageId, version, mode } = id;
  const { approval, plan, manifest } = describePackage(id, files, info, requested);
  const bundle = requested && !mode ? createTenantBundle(manifest, files) : undefined;
  const directory = resolve(root, packageId, version);
  await mkdir(resolve(root, packageId), { recursive: true });
  // 每个版本独占目录，不能原地覆盖已交付的产物。
  await mkdir(directory).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === "EEXIST") throw new Error("该模块版本已存在，请提高该入口的 version");
    throw cause;
  });
  const write = (name: string, data: string | Uint8Array) => writeAtomic(resolve(directory, name), data, { exclusive: true });
  if (approval) {
    await write("approvals.json", json([approval]));
    await write("selection.json", json(plan));
  }
  if (bundle) {
    const name = tenantWebFile(id.slot);
    await write(name, bundle);
    return { directory, plan, file: resolve(directory, name) };
  }
  // 原始工具与隔离声明仍按各自的部署协议发布。
  if (files.web) await write(mode ? "web.json" : tenantWebFile(id.slot), files.web);
  if (files.server) await write(mode ? "server.json" : "server.umd.cjs", files.server);
  await write("manifest.json", manifest);
  return { directory, plan };
}
