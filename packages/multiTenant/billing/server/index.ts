import type { Request } from "express";
import type { BatchPrice } from "../priceConfig";
import { dirname } from "node:path";
import { withFileAccess } from "@toonflow/file";
import type { BillingUnitSettings } from "../config";
import type { Sponsor } from "../tables";
import type { BillingChargeList, BillingCredit, PaymentSave, PaymentSnapshot, PaymentTest, RechargeOrderCreate, RechargeOrderList, RechargeSettings, RedeemCodeCreate, RedeemCodeList } from "../config";
import { createBilling, createModelBilling, type PaymentNotice, type Product, type SavePrice } from "../index";
import conf from "@toonflow/multi-tenant-scaffold/host/utils/conf";
import { t, translateMessage } from "@toonflow/multi-tenant-scaffold/host/lib/i18n";
import { describeDriver, installDriverFile, removeDriverFile } from "@toonflow/multi-tenant-scaffold/host/utils/drivers";
import { assertAppRequest } from "@toonflow/multi-tenant-scaffold/host/utils/mcp/control";
import { canProbeDuration } from "@toonflow/multi-tenant-scaffold/host/utils/media/tasks";
import { accessControl, requestIdentity, requireAdmin, trackBackground } from "@toonflow/multi-tenant-scaffold/host/control";
import type { HostModule } from "@toonflow/multi-tenant-scaffold/host/control";
import { isEnabled } from "@toonflow/multi-tenant-scaffold/host/mode";
import { getCapability, notifyEvent } from "@toonflow/multi-tenant-scaffold/host/registry";
import { isBuiltinPayment, listPaymentDrivers, loadPaymentDriverFile, paymentDriversDirectory, readPaymentSource } from "./paymentDrivers";
export { validatePaymentAssistantText } from "../paymentAssistant";

// 账务模块的 HTTP 适配：后台的账号余额、任务记录、充值、支付方式与兑换码，成员本人的余额、充值下单、查单与兑换，以及支付通知。业务规则在 billing 子包。
const dataDirectory = dirname(conf.path);
type TeamAccess = { resolveSponsor(userId: string, transaction: unknown): Promise<Sponsor | undefined> };
export const billing = createBilling(dataDirectory, {
  notifyEvent: (name, data) => trackBackground(notifyEvent(name, data)),
  paymentDrivers: () => listPaymentDrivers(dataDirectory),
  async resolveSponsor(userId, transaction) {
    const team = getCapability<TeamAccess>("team.access");
    if (!team) return;
    if (!team.resolveSponsor) throw Object.assign(new Error("无法核对团队付款人，请联系管理员更新团队模块"), { status: 503 });
    return team.resolveSponsor(userId, transaction);
  },
});
type ProductDirectory = {
  listProducts(): Promise<Product[]>;
  legacyPrices(): Promise<(Pick<Product, "id" | "type"> & { price: unknown })[]>;
};
export const modelBilling = createModelBilling(dataDirectory, billing, {
  canProbeDuration,
  translate: translateMessage,
  products: async () => getCapability<ProductDirectory>("models.catalog")?.listProducts() ?? [],
  legacyPrices: async () => getCapability<ProductDirectory>("models.catalog")?.legacyPrices() ?? [],
});
export function listPrices(req: Request) {
  requireAdmin(req);
  return accessControl(() => modelBilling.list());
}
export function savePrice(req: Request, input: SavePrice) {
  requireAdmin(req);
  return accessControl(() => modelBilling.save(input));
}
export function saveBatch(req: Request, input: BatchPrice) {
  requireAdmin(req);
  return accessControl(() => modelBilling.saveBatch(input));
}

export async function getUserBilling(req: Request, userId: string) {
  requireAdmin(req);
  return accessControl(() => billing.read(userId));
}

// 后台“账户余额”列表的一页账号的钱包（只读；账号编号较多，所以用 POST 提交）。
export async function listBalances(req: Request, userIds: string[]) {
  requireAdmin(req);
  return accessControl(() => billing.balances(userIds));
}

export async function creditUserBalance(req: Request, input: BillingCredit) {
  requireAdmin(req);
  return accessControl(() => billing.credit(input));
}

// 管理员释放仍在预占的请求：记下操作者与原因；已结算或已释放的不会再退额。
export async function releaseUserReservation(req: Request, userId: string, requestId: string, reason: string) {
  const admin = requireAdmin(req);
  return accessControl(async () => {
    const previous = await billing.getCharge(requestId, userId);
    await billing.release(requestId, userId, { actorId: admin.id, reason });
    const current = await billing.getCharge(requestId, userId);
    const snapshot = await billing.read(previous.payerUserId ?? userId);
    return { released: previous.status === "reserved" && current.status === "released", snapshot };
  });
}

export async function listBillingCharges(req: Request, options: BillingChargeList) {
  requireAdmin(req);
  return accessControl(() => billing.listCharges(options));
}

export async function getRecharge(req: Request) {
  requireAdmin(req);
  return accessControl(() => billing.readRecharge());
}

export function getBillingUnit(req: Request) {
  requireAdmin(req);
  return accessControl(() => billing.readUnit());
}

export function saveBillingUnit(req: Request, settings: BillingUnitSettings, expectedRevision: number) {
  requireAdmin(req);
  return accessControl(() => billing.saveUnit(settings, expectedRevision));
}

export async function saveRecharge(req: Request, settings: RechargeSettings, expectedRevision: number) {
  requireAdmin(req);
  return accessControl(() => billing.saveRecharge(settings, expectedRevision));
}

export async function listRechargeOrders(req: Request, options: RechargeOrderList) {
  requireAdmin(req);
  return accessControl(() => billing.listRechargeOrders(options));
}

export function checkAdminRechargeOrder(req: Request, orderId: string) {
  requireAdmin(req);
  return accessControl(() => billing.checkAdminRechargeOrder(orderId));
}

export async function closeRechargeOrder(req: Request, orderId: string) {
  const admin = requireAdmin(req);
  return accessControl(() => billing.closeRechargeOrder(orderId, admin.id));
}

// 后台“支付方式”：每个安装的支付驱动（说明与配置表单按请求语言翻译）和它保存过的状态，不含密钥。
export async function readPayments(req: Request): Promise<PaymentSnapshot> {
  requireAdmin(req);
  const entries = await accessControl(() => billing.readPayments());
  return {
    drivers: entries.map(({ driver, ...state }) => ({ ...describeDriver(driver, isBuiltinPayment(driver.name)), ...state })),
  };
}

export async function savePayment(req: Request, input: PaymentSave) {
  requireAdmin(req);
  await accessControl(() => billing.savePayment(input));
  return readPayments(req);
}

export async function testPayment(req: Request, input: PaymentTest) {
  requireAdmin(req);
  return accessControl(() => billing.testPayment(input));
}

export function getPaymentDriverSource(req: Request, name: string) {
  requireAdmin(req);
  return readPaymentSource(dataDirectory, name);
}

// 编辑已安装驱动时绑定原文件的标识和版本。手动导入同名文件仍需确认覆盖。
export async function installPaymentDriver(req: Request, input: { source: string; force?: boolean; editing?: { name: string; digest: string } }) {
  requireAdmin(req);
  const directory = paymentDriversDirectory(dataDirectory);
  await withFileAccess([directory + ".lock"], "write", async () => {
    const { editing } = input;
    if (editing) {
      const current = await readPaymentSource(dataDirectory, editing.name);
      if (current.digest !== editing.digest) throw Object.assign(new Error("支付驱动已更新，请重新读取后再修改"), { status: 412 });
      if (!input.force) throw Object.assign(new Error("请确认覆盖已安装的支付驱动"), { status: 409 });
    }
    await installDriverFile(directory, "payment", input, path => loadPaymentDriverFile(path, editing?.name));
  });
  return readPayments(req);
}

// 卸载只删驱动文件；启用中的、还有待支付订单的不能卸载。保存过的配置留在数据库里，重新安装后接着用。
export async function uninstallPaymentDriver(req: Request, name: string) {
  requireAdmin(req);
  if (isBuiltinPayment(name)) throw Object.assign(new Error("内置支付驱动不能卸载"), { status: 403 });
  const directory = paymentDriversDirectory(dataDirectory);
  await withFileAccess([directory + ".lock"], "write", async () => {
    if (!(await listPaymentDrivers(dataDirectory)).some(driver => driver.name === name)) throw Object.assign(new Error(t`找不到支付驱动 ${name}`), { status: 404 });
    await accessControl(() => billing.assertPaymentRemovable(name));
    await removeDriverFile(directory, "payment", name);
  });
  return readPayments(req);
}

export async function createRedeemCodes(req: Request, input: RedeemCodeCreate) {
  const admin = requireAdmin(req);
  return accessControl(() => billing.createRedeemCodes(input, admin.id));
}

export async function listRedeemCodes(req: Request, options: RedeemCodeList) {
  requireAdmin(req);
  return accessControl(() => billing.listRedeemCodes(options));
}

export async function disableRedeemCodes(req: Request, ids: string[]) {
  const admin = requireAdmin(req);
  return accessControl(() => billing.disableRedeemCodes(ids, admin.id));
}

function requireMember(req: Request) {
  assertAppRequest(req);
  const user = requestIdentity(req);
  if (!user) throw Object.assign(new Error("请先登录 Toonflow"), { status: 401 });
  return user;
}

// 管理员不使用钱包，充值入口只对成员开放。支付方式的名称按请求语言翻译。
export async function readOwnRecharge(req: Request) {
  const user = requireMember(req);
  if (user.role !== "user") return { enabled: false, options: [], notice: "", methods: [], orders: [] };
  const offer = await accessControl(() => billing.readRechargeOffer(user.id));
  return { ...offer, methods: offer.methods.map(method => ({ ...method, displayName: translateMessage(method.displayName) })) };
}

export async function createOwnRechargeOrder(req: Request, input: RechargeOrderCreate) {
  const user = requireMember(req);
  if (user.role !== "user") throw Object.assign(new Error("当前账号尚未开放此功能"), { status: 403 });
  // 通知与返回地址取成员当前访问的站点地址（来源已在上面校验过与服务地址一致）；支付服务要能从外部访问到它才收得到通知。
  // 付款人的 IP 取请求的来源地址（与操作日志相同，经反向代理时是代理的地址），有的支付服务下单要填。
  const origin = new URL(req.get("origin") ?? req.get("referer")!).origin;
  return accessControl(() => billing.startRecharge(user.id, input, {
    notifyBase: `${origin}/api/multiTenant/billing/payment/callback`, returnUrl: `${origin}/`,
    payer: { ip: req.ip ?? "", userAgent: req.get("user-agent") ?? "" },
  }));
}

// 成员的付款页面开着时定时查单：通知丢失或支付服务访问不到本站时靠它到账。
export async function checkOwnRechargeOrder(req: Request, orderId: string) {
  const user = requireMember(req);
  if (user.role !== "user") throw Object.assign(new Error("当前账号尚未开放此功能"), { status: 403 });
  return accessControl(() => billing.checkRechargeOrder(user.id, orderId));
}

// 支付服务的通知不带登录会话，由驱动验签；验签、金额核对与到账都在账务包里完成。返回驱动要求的回复。
export async function handlePaymentNotice(driver: string, notice: PaymentNotice) {
  if (!isEnabled()) throw Object.assign(new Error("多租户尚未开启"), { status: 403 });
  return accessControl(() => billing.handlePaymentNotice(driver, notice));
}

// 管理员不使用钱包，兑换入口只对成员开放。
export async function redeemOwnCode(req: Request, code: string) {
  const user = requireMember(req);
  if (user.role !== "user") throw Object.assign(new Error("当前账号尚未开放此功能"), { status: 403 });
  return accessControl(() => billing.redeem(user.id, code));
}

export async function readOwnBalance(req: Request) {
  const user = requireMember(req);
  if (user.role !== "user") return { unit: (await accessControl(() => billing.readUnit())).unit, wallet: { balance: "0", reserved: "0", available: "0" }, transactions: [] };
  return accessControl(() => billing.read(user.id));
}

export default {
  syncPluginPaths: ["/payment/drivers/"],
  emits: ["payment.callback", "payment.credited"],
  memberFeatures: ["home.balance"],
  name: billing.name, access: billing.access, rawTextPath: "/payment/callback", prepare: () => billing.prepare(),
  background: billing.reconcilePayments,
  beforeUnload: () => accessControl(() => billing.beforeUnload()),
  // 仅管理员需要知道有没有可定价的模型目录。卸载模型不影响钱包与历史记录。
  session: async user => {
    const { unit, unitsPerYuan, configured } = await billing.readUnit();
    return {
      billing: {
        unit,
        ...(user?.role === "admin" ? { unitsPerYuan, configured, pricingAvailable: !!getCapability<ProductDirectory>("models.catalog")?.listProducts } : {}),
      },
    };
  },
  // 后台总览：待支付订单、可用的兑换码、今日任务数与消耗。
  overview: since => accessControl(() => billing.overview(since)),
} satisfies HostModule;
