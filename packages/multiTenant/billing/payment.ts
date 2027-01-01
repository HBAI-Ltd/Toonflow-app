import { z } from "zod";
import type { PaymentStart } from "./config";

export type { PaymentStart } from "./config";

// 支付驱动的约定：一家支付服务一个驱动，按它自己的官方文档实现，账务模块只认这里的三个动作（下单、收通知、查单）。
// 内置驱动随账务模块提供；外部驱动是数据目录 paymentDrivers/ 下的单个 TypeScript 文件 <名称>.payment.ts，
// 在后台“充值与支付”里安装、卸载，只能引用运行环境自带的模块。到账只由账务模块完成。
// 约定按微信支付、支付宝、易支付、Stripe、PayPal 的官方接口核对过能否覆盖：通知可能是 POST 原文（微信、Stripe、PayPal）
// 或 GET 网址参数（易支付）；查单可能只认支付服务自己的订单号（Stripe 的会话、PayPal 的订单），所以下单时可以交回 reference；
// 聚合类服务（易支付）一个商户号有多个付款渠道，所以驱动可以声明 channels。
// 驱动的写法说明给 AI 看的版本在 driverPrompt.ts，这里的类型改了要同步改那边。

/** 交给驱动下单的订单。 */
export type PaymentOrder = {
  /** 商户订单号：服务端分配的 32 位小写十六进制字符串。查单、通知里用它对应订单。 */
  no: string;
  /** 支付金额：十进制字符串，最多六位小数，单位由支付服务决定（例如人民币元）。支付服务要求更少的小数位时由驱动报错。 */
  amount: string;
  /** 给付款人看的订单标题，例如“100 Credits”。 */
  subject: string;
  /** 成员选的付款渠道：驱动声明了 channels 时是其中一项的 id，否则为空字符串。 */
  channel: string;
  /** 付款人浏览器的 IP 与 User-Agent：有的服务下单要填（例如风控用的 IP），也可以据此在手机和电脑上用不同的付款方式。 */
  payer: { ip: string; userAgent: string };
  /** 支付服务收款后通知的地址（这个驱动专用），本站在这里验签到账。 */
  notifyUrl: string;
  /** 付款人付完（或取消）后回到的页面。 */
  returnUrl: string;
  /** 支付截止时间（毫秒时间戳）。支付服务要求的最短有效期比它晚时取支付服务的最短值：过期后才到的付款本站照样到账。 */
  expiresAt: number;
};
/** 下单的结果：付款方式，以及支付服务自己的订单号（查单只认它的服务要交回，本站记在订单上，查单时原样给回）。 */
export type PaymentCreated = PaymentStart & { reference?: string };
/** 支付服务发来的通知：请求方法、网址里的查询串原文（不带问号）、请求头（名称小写）与请求体原文。验签要用原文。 */
export type PaymentNotice = { method: string; query: string; headers: Record<string, string>; body: string };
/** 一笔已付款的订单：no 是下单时给的商户订单号，amount 是这笔交易的订单金额（与下单时的 amount 同一单位），externalId 是支付服务的交易号。 */
export type PaymentPaid = { no: string; amount: string; externalId: string };
/** 回复支付服务的内容，各家要求不同（例如 200 空包体，或纯文本 success）。 */
export type PaymentReply = { status: number; contentType?: string; body?: string };
/** 要查的订单：商户订单号，以及下单时交回的支付服务订单号（没有交回时不带）。 */
export type PaymentLookup = { no: string; reference?: string };
/** 查单须核实商户、订单和币种。已付款必须交回渠道返回的 no 或下单时绑定的 reference。cancelled 仅限渠道已确认无法再收款且对账窗口结束。 */
export type PaymentState = ({ status: "paid"; amount: string; externalId: string } & ({ no: string; reference?: string } | { no?: string; reference: string }))
  | { status: "unpaid" } | { status: "missing" }
  | { status: "cancelled"; reference: string };
/** 一个付款渠道：id 交回给 create，name 给成员看。 */
export type PaymentChannel = { id: string; name: string };

export type PaymentDriver = {
  /** 驱动标识：小驼峰，以小写字母开头，最多 96 个字符；也是回调地址的最后一段。 */
  name: string;
  displayName: string;
  version?: string;
  /** 稳定的支付服务和商户标识。同一商户的驱动别名保持一致，不含密钥。未声明时以驱动名为范围。 */
  transactionScope?(config: Record<string, unknown>): string;
  /** 存在未核清订单时不可更换的非密钥字段，例如收款应用 ID。 */
  reconciliationFields?: string[];
  description?: string;
  /** 配置表单（form-create 规则）。密码输入框（props.type 为 "password"）是密钥：加密保存，界面不回显。 */
  configRules: Record<string, unknown>[];
  /** 给后台看的一行摘要（例如商户号），不得包含密钥。 */
  describe?(config: Record<string, unknown>): string;
  /** 校验并规整配置，不合法时抛出带说明的错误；不访问网络。 */
  validateConfig(config: Record<string, unknown>): Record<string, unknown>;
  /** 开放充值、启用支付方式和创建订单前核对渠道金额精度与范围，不访问网络。 */
  validateAmount?(amount: string): void;
  /** 保存订单之前确定通知地址，地址不可用时抛错，不访问网络。 */
  resolveNotifyUrl?(config: Record<string, unknown>, defaultUrl: string): string;
  /** 一个商户号能收多种付款渠道时（例如易支付的支付宝、微信），列出管理员在配置里开放的渠道，成员逐个选；不写表示只有一种。不访问网络。 */
  channels?(config: Record<string, unknown>): PaymentChannel[];
  /** 在支付服务下单，返回付款方式。 */
  create(config: Record<string, unknown>, order: PaymentOrder): Promise<PaymentCreated>;
  /** 验签并解读支付服务的通知：验签不通过时抛出错误（本站回复失败，支付服务会重发）；通过时给出回复内容，付款成功的再给出 paid。 */
  notify(config: Record<string, unknown>, notice: PaymentNotice): Promise<{ paid?: PaymentPaid; reply: PaymentReply }>;
  /** 主动查单：通知丢失、本站收不到通知（例如只在内网）时靠它到账；后台的“测试连接”也用它查一笔不存在的订单。 */
  query(config: Record<string, unknown>, order: PaymentLookup): Promise<PaymentState>;
};

const amountSchema = z.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,6})?$/);
// 交给页面打开或提交的地址只认 http(s)，不让驱动带出 javascript: 之类的地址。
const urlSchema = z.string().max(8192).refine(value => /^https?:\/\//i.test(value) && URL.canParse(value), "支付链接须以 http:// 或 https:// 开头");
const referenceSchema = z.string().trim().min(1).max(256).optional();
// 驱动给出的结果都要过一遍，不把不合约定的内容带进订单或页面。
export const paymentCreatedSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("redirect"), url: urlSchema, reference: referenceSchema }),
  z.object({ type: z.literal("qrcode"), content: z.string().min(1).max(4096), reference: referenceSchema }),
  z.object({
    type: z.literal("form"), action: urlSchema, reference: referenceSchema,
    fields: z.record(z.string().min(1).max(128), z.string().max(65536)).refine(fields => Object.keys(fields).length <= 64, "表单项不能超过 64 个"),
  }),
]);
export const paymentChannelsSchema = z.array(z.object({ id: z.string().regex(/^[a-zA-Z0-9_-]{1,32}$/), name: z.string().trim().min(1).max(32) })).max(20)
  .refine(channels => new Set(channels.map(channel => channel.id)).size === channels.length, "付款渠道的 id 不能重复");
export const paymentPaidSchema = z.object({ no: z.string().regex(/^[a-f0-9]{32}$/), amount: amountSchema, externalId: z.string().trim().min(1).max(128) });
export const paymentReplySchema = z.object({ status: z.number().int().min(200).max(299), contentType: z.string().max(128).optional(), body: z.string().max(65536).optional() });
export const paymentStateSchema = z.discriminatedUnion("status", [
  paymentPaidSchema.extend({ status: z.literal("paid"), no: paymentPaidSchema.shape.no.optional(), reference: referenceSchema })
    .refine(state => !!state.no || !!state.reference, "查单结果缺少交易归属凭据"),
  z.object({ status: z.literal("unpaid") }),
  z.object({ status: z.literal("missing") }),
  z.object({ status: z.literal("cancelled"), reference: z.string().trim().min(1).max(256) }),
]);

/** 核对一个驱动文件导出的对象：须带小驼峰的 name、displayName、configRules 和四个函数，channels 可选。 */
export function checkPaymentDriver(value: unknown): PaymentDriver {
  const driver = value as Partial<PaymentDriver> | undefined;
  if (typeof driver?.name !== "string" || !/^[a-z][a-zA-Z0-9]{0,95}$/.test(driver.name) || typeof driver.displayName !== "string" || !driver.displayName
    || !Array.isArray(driver.configRules) || typeof driver.validateConfig !== "function" || typeof driver.create !== "function"
    || typeof driver.notify !== "function" || typeof driver.query !== "function" || (driver.channels !== undefined && typeof driver.channels !== "function")
    || (driver.transactionScope !== undefined && typeof driver.transactionScope !== "function")
    || (driver.validateAmount !== undefined && typeof driver.validateAmount !== "function")
    || (driver.resolveNotifyUrl !== undefined && typeof driver.resolveNotifyUrl !== "function")
    || (driver.reconciliationFields !== undefined && !z.array(z.string().min(1)).safeParse(driver.reconciliationFields).success)) {
    throw new Error("没有导出有效的支付驱动：须默认导出一个对象，带小驼峰的 name、displayName、configRules、validateConfig、create、notify 和 query（channels 可选）");
  }
  return driver as PaymentDriver;
}

/** 驱动配置里的密钥项：密码输入框对应的字段。 */
export function paymentSecretFields(driver: Pick<PaymentDriver, "configRules">) {
  return driver.configRules.flatMap(rule => typeof rule.field === "string" && (rule.props as { type?: unknown } | undefined)?.type === "password" ? [rule.field] : []);
}
