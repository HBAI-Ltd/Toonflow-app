import { dirname } from "node:path";
import { createModelGateway, type ModelBilling, type ModelGatewayOptions } from "../index";
import conf from "@toonflow/multi-tenant-scaffold/host/utils/conf";
import { getCapability, hasCapability, notifyEvent, runEvent } from "@toonflow/multi-tenant-scaffold/host/registry";
import { cloudSchema, loadModelCloud, modelAdapters, refreshCloudPrices } from "./modelAdapters";
import type { Cloud, ModelCapabilities, ModelUpstreams } from "./modelAdapters";
import { providerAdapters } from "./providerAdapters";
import { isEnabled } from "@toonflow/multi-tenant-scaffold/host/mode";

type Payer = NonNullable<ModelGatewayOptions<ModelUpstreams, ModelCapabilities, Cloud>["payer"]>;

// 只认宿主在当前请求中选定的版本。未安装时平台承担成本，已安装却缺少契约时拒绝发起调用。
function currentBilling() {
  if (!hasCapability("wallet.service")) return undefined;
  const billing = getCapability<{ modelBilling: ModelBilling }>("wallet.service")?.modelBilling;
  if (!billing || [billing.terms, billing.needsDuration, billing.quote, billing.before, billing.claimSubmission, billing.after, billing.getCharge, billing.assertNoReservations].some(method => typeof method !== "function")) {
    throw Object.assign(new Error("账务服务暂不可用，请联系管理员"), { status: 503 });
  }
  return billing;
}

export const modelGateway = createModelGateway<ModelUpstreams, ModelCapabilities, Cloud>(dirname(conf.path), {
  enabled: isEnabled,
  billing: currentBilling,
  runEvent,
  notifyEvent,
  async payer(userId, projectId) {
    const workspace = getCapability<{ ownership: { payer: Payer } }>("workspace.projects");
    if (!workspace) throw Object.assign(new Error("无法核对项目归属"), { status: 503 });
    return workspace.ownership.payer(userId, projectId);
  },
  adapters: modelAdapters,
  cloud: { parse: value => cloudSchema.parse(value), load: loadModelCloud, refreshPrices: refreshCloudPrices },
  providers: providerAdapters,
});
