import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { resolve } from "node:path";
import type { Request } from "express";
import { lstat } from "@toonflow/file";
import type { PluginDBKind } from "@toonflow/plugin-server/pluginDB";
import { assertAppRequest, getAppOrigin } from "@/utils/mcp/control";
import { requestIdentity } from "@/utils/multiTenant/context";
import { isEnabled } from "@/utils/multiTenant/mode";
import { isMobileLinkRequest } from "@/utils/mobileLink";
import { listNodeNames, readNodePackage } from "./nodes";
import { readPanelPackage } from "./panels";
import { extDirectory, readExt } from "./ext";
import { readTool, toolsDirectory } from "./tools";
import { pluginDBTransport } from "./pluginDB";

// 多实例沿用部署密钥。单机凭据只在本次服务运行期间有效。
const secret = (isEnabled() && process.env.TOONFLOW_MULTI_TENANT_SECRET?.trim()) || randomBytes(32);

function sign(...fields: string[]) {
  return createHmac("sha256", secret).update(JSON.stringify(["toonflow:pluginDB:v1", ...fields])).digest("base64url");
}

function denied(): never {
  throw Object.assign(new Error("插件数据访问凭据无效或插件已停用，请重新打开页面"), { status: 403 });
}

function verify(value: string | undefined, signature: string) {
  if (!value || Buffer.byteLength(value) !== signature.length || !timingSafeEqual(Buffer.from(value), Buffer.from(signature))) denied();
}

export function pageKey() {
  const nonce = randomBytes(24).toString("base64url");
  return nonce + "." + sign("page", nonce);
}

function identity(req: Request) {
  assertAppRequest(req);
  const user = requestIdentity(req);
  if (isEnabled() && user?.role !== "user") denied();
  const device = isMobileLinkRequest(req) ? createHash("sha256").update(req.get("x-toonflow-device-token") ?? "").digest("hex") : "";
  return { userId: user?.id, scope: [getAppOrigin(req), user?.id ?? "", device] };
}

async function enabledRevision(kind: PluginDBKind, id: string) {
  if (kind === "panel") return (await readPanelPackage(id))?.details.revision;
  if (kind === "node") {
    if (!(await listNodeNames()).includes(id)) return;
    return (await readNodePackage(id)).revision;
  }
  const directory = kind === "ext" ? extDirectory : toolsDirectory;
  const disabled = await lstat(resolve(directory, id + ".disabled")).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code !== "ENOENT") throw cause;
  });
  if (disabled) return;
  if (kind === "ext") return (await readExt(id)).revision;
  const tool = await readTool(id);
  if (tool.client && tool.metadata.components.length) return tool.revision;
}

async function verifiedPlugin(req: Request, kind: PluginDBKind, id: string) {
  const { userId, scope } = identity(req);
  // 先检验类型、ID 和账号，再访问插件文件。每次操作都核对当前安装版本和启用状态。
  const transport = pluginDBTransport(kind, id, userId);
  const revision = await enabledRevision(kind, id).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code !== "ENOENT") throw cause;
  });
  if (!revision) denied();
  return { transport, signature: sign("plugin", ...scope, kind, id, revision) };
}

export async function issue(req: Request, kind: PluginDBKind, id: string) {
  if (requestIdentity(req)?.id !== req.body.expectedUserId) denied();
  const [nonce, proof, extra] = (req.get("x-toonflow-plugin-host") ?? "").split(".");
  if (!nonce || extra !== undefined) denied();
  verify(proof, sign("page", nonce));
  const { signature } = await verifiedPlugin(req, kind, id);
  return [kind, id, signature].join(".");
}

export async function access(req: Request) {
  const [kind, id, proof, extra] = (req.get("x-toonflow-plugin-db") ?? "").split(".");
  if (!kind || !id || !proof || extra !== undefined || Object.keys(req.query).length) denied();
  const plugin = await verifiedPlugin(req, kind as PluginDBKind, id);
  verify(proof, plugin.signature);
  return plugin.transport;
}
