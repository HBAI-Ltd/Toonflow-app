import { z } from "zod";
export { savePriceSchema } from "./priceConfig";

// 这个文件只有契约，后台与创作端页面也引用，不能引入数据库或服务端模块。
// 计费只有一种单位 Credits：余额、充值到账、兑换码、扣费都以它计，不区分币种。
export const billingUnit = "Credits";
// 金额是最多六位小数的十进制字符串，不超过十亿。
const amountSchema = z.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,6})?$/).pipe(z.string()
  .refine(value => BigInt(value.split(".")[0]!) < 1000000000n
    || BigInt(value.split(".")[0]!) === 1000000000n && /^0*$/.test(value.split(".")[1] ?? ""), "金额不能超过 1000000000"));
const positiveAmountSchema = amountSchema.refine(value => /[1-9]/.test(value), "充值金额必须大于 0");
export const billingCreditSchema = z.strictObject({
  userId: z.uuid(),
  amount: positiveAmountSchema,
  requestId: z.uuid(),
  note: z.string().trim().max(256).optional(),
});
const pageShape = { page: z.number().int().min(1).max(100000000), pageSize: z.number().int().min(1).max(100) };
export const billingChargeListSchema = z.strictObject({
  search: z.string().trim().max(64), status: z.enum(["all", "reserved", "settled", "released"]), ...pageShape,
});
// 充值只走支付：成员下单时选一种已启用的支付方式（支付驱动），付款后由支付服务的通知或主动查单自动到账。
export const rechargeSettingsSchema = z.strictObject({
  enabled: z.boolean(),
  options: z.array(z.strictObject({ id: z.uuid(), pay: positiveAmountSchema, credit: positiveAmountSchema })).max(12),
  notice: z.string().trim().max(1000),
}).refine(value => !value.enabled || value.options.length > 0, "开放充值前请至少添加一个充值面额")
  .refine(value => new Set(value.options.map(option => option.id)).size === value.options.length);
// 支付驱动的标识：小驼峰，以小写字母开头，最多 96 个字符。
export const paymentDriverNameSchema = z.string().regex(/^[a-z][a-zA-Z0-9]{0,95}$/);
// 保存一种支付方式：config 不传时只切换启用状态；密钥项留空表示沿用已保存的。
export const paymentSaveSchema = z.strictObject({
  driver: paymentDriverNameSchema, enabled: z.boolean(),
  config: z.record(z.string(), z.json()).optional(), expectedRevision: z.number().int().min(0).max(2147483646),
});
export const paymentTestSchema = z.strictObject({ driver: paymentDriverNameSchema, config: z.record(z.string(), z.json()) });
// method 是支付驱动，channel 是它声明的付款渠道（驱动没有声明渠道时为空字符串）。
export const rechargeOrderCreateSchema = z.strictObject({
  optionId: z.uuid(), requestId: z.uuid(), method: paymentDriverNameSchema, channel: z.string().regex(/^[a-zA-Z0-9_-]{0,32}$/),
});
export const rechargeOrderListSchema = z.strictObject({
  search: z.string().trim().max(64), status: z.enum(["all", "pending", "paid", "closed"]), ...pageShape,
});


// 兑换码：一次生成一批，面额与有效期相同；expiresAt 为 0 表示长期有效。
export const redeemCodeCreateSchema = z.strictObject({
  name: z.string().trim().min(1).max(64).regex(/^[^\u0000-\u001f\u007f]+$/),
  amount: positiveAmountSchema,
  count: z.number().int().min(1).max(100),
  expiresAt: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
});
export const redeemCodeListSchema = z.strictObject({
  search: z.string().trim().max(64), status: z.enum(["all", "unused", "used", "disabled", "expired"]), ...pageShape,
});
export const redeemCodeDisableSchema = z.strictObject({ ids: z.array(z.uuid()).min(1).max(100) });
export const redeemSchema = z.strictObject({ code: z.string().trim().min(1).max(64) });
export const overviewSchema = z.strictObject({ since: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) });
// 一次按量计费的请求：先按金额预占，完成后按实际金额结算或释放。details 由调用方给出、原样保存（label、type 用于显示），usage 是结算时记下的用量。
export const chargeReserveSchema = z.strictObject({
  userId: z.uuid(), requestId: z.uuid(), requestHash: z.string().regex(/^[a-f0-9]{64}$/),
  amount: amountSchema, details: z.record(z.string(), z.json()),
  // 请求标识已经预占过时：为真且金额、内容都与原预占一致就沿用它（中断后恢复），否则按重复提交拒绝。
  recoverExisting: z.boolean().optional(),
});
// 结算接收封顶前的计算值。最大单价乘以安全整数用量最多 25 位，实际扣款仍不得超过原预占。
export const chargeSettleSchema = z.strictObject({
  amount: z.string().regex(/^(?:0|[1-9]\d{0,24})(?:\.\d{1,6})?$/),
  usage: z.record(z.string(), z.json()),
});

export type BillingCredit = z.infer<typeof billingCreditSchema>;
export type ChargeReserve = z.infer<typeof chargeReserveSchema>;
export type ChargeSettle = z.infer<typeof chargeSettleSchema>;
export type BillingWallet = { balance: string; reserved: string; available: string };
// 后台“账户余额”列表的一页账号：按账号编号批量读钱包。
export const balanceListSchema = z.strictObject({ userIds: z.array(z.uuid()).max(100) });
export type BillingTransaction = {
  memberId?: string;
  memberName?: string;
  id: string;
  kind: "credit" | "model";
  status: "reserved" | "settled" | "released";
  // reserved 是预占额，settled 是实扣额（或到账额），released 是退回的预占额。
  amount: string;
  createdAt: number;
  label: string;
  // 模型调用的类型（text、image、video、audio），余额增加时为空。
  type: string;
  note: string;
  // 余额增加的来源：管理员手动增加、充值订单到账、兑换码。
  source: "manual" | "recharge" | "redeem" | "";
};
export type BillingSnapshot = { wallet: BillingWallet; transactions: BillingTransaction[] };
export type BillingChargeReceipt = {
  status: "reserved" | "settled" | "released"; amount: string; capped: boolean;
  details: Record<string, unknown>; payerUserId?: string;
};
export type BillingReleaseMetadata = { actorId: string; reason: string };
export type BillingSettlement = { amount: string; capped: boolean; status: "settled" | "released" };
export type BillingPage<Item> = { items: Item[]; total: number; page: number; pageSize: number };
export type BillingChargeList = z.infer<typeof billingChargeListSchema>;
// 后台任务记录：每次按量计费的请求一条。
export type BillingCharge = {
  payerUserId?: string;
  payerName?: string;
  id: string;
  userId: string;
  userName: string;
  label: string;
  type: string;
  status: BillingTransaction["status"];
  // 与 BillingTransaction 相同：reserved 是预占额，settled 是实扣额，released 是退回的预占额。
  amount: string;
  createdAt: number;
};
export type RechargeSettings = z.infer<typeof rechargeSettingsSchema>;
export type RechargeSnapshot = { settings: RechargeSettings; revision: number };
export type RechargeOrderCreate = z.infer<typeof rechargeOrderCreateSchema>;
export type RechargeOrderList = z.infer<typeof rechargeOrderListSchema>;
export type PaymentSave = z.infer<typeof paymentSaveSchema>;
export type PaymentTest = z.infer<typeof paymentTestSchema>;

export type RechargeOrder = {
  id: string;
  userId: string;
  userName: string;
  pay: string;
  credit: string;
  /** 下单时选的支付驱动与付款渠道（没有渠道时为空字符串）。 */
  driver: string;
  channel: string;
  status: "pending" | "paid" | "closed";
  createdAt: number;
  updatedAt: number;
};
/**
 * 付款人怎么付：打开支付页面（redirect）、扫描二维码（qrcode，content 是二维码的内容，由页面画成二维码），
 * 或向支付页面提交一个表单（form，页面在新标签页用 POST 提交 fields）。
 */
export type PaymentStart = { type: "redirect"; url: string } | { type: "qrcode"; content: string } | { type: "form"; action: string; fields: Record<string, string> };
/** 下单的结果：订单，以及去哪里付款（订单已经不是待支付时为 null）。 */
export type RechargeStart = { order: RechargeOrder; payment: PaymentStart | null };
/** 成员可选的支付方式：已启用的支付驱动；声明了付款渠道的驱动每个渠道一项（channel 是渠道 id，没有渠道时为空字符串）。 */
export type PaymentMethod = { name: string; channel: string; displayName: string };
export type RechargeOffer = Pick<RechargeSettings, "enabled" | "options" | "notice"> & { methods: PaymentMethod[]; orders: RechargeOrder[] };
/** 后台看到的一种支付方式：驱动的说明与配置表单（文字已翻译），以及保存过的配置（不含密钥，secrets 只说明哪些密钥已填）。 */
export type PaymentDriverView = {
  name: string; displayName: string; version: string; description: string;
  secretFields: string[]; configRules: Record<string, unknown>[];
  enabled: boolean; revision: number; config: Record<string, unknown>; secrets: string[]; summary: string;
  /** 按保存的配置开放的付款渠道（驱动没有声明渠道时为空）。 */
  channels: { id: string; name: string }[];
};
export type PaymentSnapshot = { drivers: PaymentDriverView[] };
export type RedeemCodeCreate = z.infer<typeof redeemCodeCreateSchema>;
export type RedeemCodeList = z.infer<typeof redeemCodeListSchema>;
// 列表里只有开头一组字符；完整兑换码只在生成结果里出现一次。
export type RedeemCode = {
  id: string;
  hint: string;
  name: string;
  amount: string;
  status: "unused" | "used" | "disabled" | "expired";
  expiresAt: number;
  usedByName: string;
  usedAt: number;
  createdAt: number;
};
export type RedeemCodeBatch = { codes: string[] };
// credited：这次提交是否真的到账；为假表示本人之前已经兑换过这个码，余额没有再增加。
export type RedeemReceipt = { amount: string; credited: boolean };
export type BillingOverview = {
  pendingOrders: number;
  unusedCodes: number;
  charges: number;
  spent: string;
};
