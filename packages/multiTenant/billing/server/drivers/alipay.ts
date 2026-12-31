import { sign, verify } from "node:crypto";
import { z } from "zod";
import { micros } from "../../config";
import type { PaymentDriver } from "../../payment";
import { normalizeNotifyOrigin, notifyOriginRule, resolveNotifyUrl } from "./notify";
import { normalizePrivateKey, normalizePublicKey } from "./rsa";

type Fields = Record<string, unknown>;
type Method = "alipay.trade.precreate" | "alipay.trade.query";
const required = (message: string) => [{ required: true, message, trigger: "blur" }];
const orderNumber = /^[a-f0-9]{32}$/;

function validateConfig(config: Fields) {
  const appId = typeof config.appId === "string" ? config.appId.trim() : "";
  const sellerId = typeof config.sellerId === "string" ? config.sellerId.trim() : "";
  if (!/^\d{16,32}$/.test(appId)) throw new Error("请填写有效的支付宝应用 ID");
  if (!/^2088\d{12}$/.test(sellerId)) throw new Error("支付宝商户 PID 须为 2088 开头的 16 位数字");
  return {
    appId, sellerId, notifyOrigin: normalizeNotifyOrigin(config.notifyOrigin),
    appPrivateKey: normalizePrivateKey(config.appPrivateKey, "应用私钥"),
    alipayPublicKey: normalizePublicKey(config.alipayPublicKey, "支付宝公钥"),
  };
}
type AlipayConfig = ReturnType<typeof validateConfig>;

// 当面付使用人民币元，最多两位有效小数。只用整数换算，不能把低于一分的差额四舍五入。
function yuan(value: unknown) {
  const amount = typeof value === "number" ? String(value) : value;
  if (typeof amount !== "string" || amount.length > 16) throw new Error("支付宝交易金额无效");
  const units = micros(amount);
  if (units < 10_000n || units > 100_000_000n * 1_000_000n || units % 10_000n) {
    throw new Error("支付宝当面付金额须为 0.01 至 100000000 元，精确到分");
  }
  const cents = units / 10_000n;
  return String(cents / 100n) + "." + String(cents % 100n).padStart(2, "0");
}

function signContent(fields: Record<string, string>) {
  return Object.keys(fields).sort().map(key => key + "=" + fields[key]).join("&");
}

function checkSignature(config: AlipayConfig, content: string, signature: string) {
  const bytes = Buffer.from(signature, "base64");
  if (bytes.length !== 256 || bytes.toString("base64") !== signature
    || !verify("RSA-SHA256", Buffer.from(content), config.alipayPublicKey, bytes)) {
    throw new Error("支付宝验签失败，请核对支付宝公钥");
  }
}

// 普通公钥模式下，签名覆盖 *_response 对象的原文。只读取验签过的这段 JSON，保留空白、转义和数字格式。
function readResponse(config: AlipayConfig, method: Method, raw: string): Fields {
  const parts = /^\s*\{\s*"(\w+_response)"\s*:\s*(\{[\s\S]*\})\s*,\s*"sign"\s*:\s*"([a-zA-Z0-9+/=\\]+)"\s*\}\s*$/.exec(raw);
  if (!parts || parts[1] !== method.replaceAll(".", "_") + "_response") {
    throw new Error("支付宝未返回有效签名响应，请核对应用 ID、密钥和签名模式");
  }
  checkSignature(config, parts[2], parts[3].replaceAll("\\/", "/"));
  try { return JSON.parse(parts[2]); }
  catch { throw new Error("支付宝响应格式无效"); }
}

function checkMerchant(config: AlipayConfig, data: Fields, notice = false) {
  // 同步查单以该直连应用的签名和商户订单号查询，标准响应不一定附带应用和卖家编号。异步通知必须两者齐全。
  if (((notice || data.app_id !== undefined) && data.app_id !== config.appId)
    || ((notice || data.seller_id !== undefined) && data.seller_id !== config.sellerId)) {
    throw new Error("支付宝交易与应用或收款商户不符");
  }
  if ([data.trans_currency, data.settle_currency, data.currency].some(value => value !== undefined && value !== "CNY")) {
    throw new Error("支付宝交易币种须为人民币");
  }
}

async function request(config: AlipayConfig, method: Method, business: Fields & { out_trade_no: string }, notifyUrl?: string) {
  if (!orderNumber.test(business.out_trade_no)) throw new Error("支付宝商户订单号无效");
  // 支付宝网关采用北京时间，不依赖服务器时区。
  const timestamp = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 19).replace("T", " ");
  const params = {
    app_id: config.appId, method, format: "JSON", charset: "utf-8", sign_type: "RSA2", timestamp, version: "1.0",
    ...(notifyUrl ? { notify_url: notifyUrl } : {}),
  };
  const body = { biz_content: JSON.stringify(business) };
  const signature = sign("RSA-SHA256", Buffer.from(signContent({ ...params, ...body })), config.appPrivateKey).toString("base64");
  const query = new URLSearchParams({ ...params, sign: signature });
  const response = await fetch("https://openapi.alipay.com/gateway.do?" + query, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000), body: new URLSearchParams(body),
  }).catch(() => { throw new Error("连接支付宝超时或失败"); });
  if (!response.ok) throw new Error("支付宝网关请求失败，HTTP " + response.status);
  const data = readResponse(config, method, await response.text());
  if (method === "alipay.trade.query" && data.code === "40004" && data.sub_code === "ACQ.TRADE_NOT_EXIST") return undefined;
  if (data.code !== "10000") {
    const code = String(data.sub_code ?? data.code);
    throw new Error("支付宝请求失败" + (/^[\w.-]{1,80}$/.test(code) ? "（" + code + "）" : ""));
  }
  if (data.out_trade_no !== business.out_trade_no) throw new Error("支付宝返回的商户订单号不符");
  checkMerchant(config, data);
  return data;
}

const settlementSchema = z.object({
  trade_settle_detail_list: z.array(z.object({ operation_type: z.string().min(1) })).nullish(),
}).nullish();

// 部分退款后仍可能是 TRADE_SUCCESS。查单主动取结算明细，退分账、退补差和买家优惠都不能当作退款。
// ACT: 支付宝不支持仅用商户订单号枚举全部外部退款，未提供原退款请求号时只能识别通知及查单中已有的退款迹象。
function hasRefund(data: Fields) {
  if (data.gmt_refund) return true;
  if (data.refund_fee != null && data.refund_fee !== "") {
    const fee = data.refund_fee;
    if ((typeof fee !== "string" && typeof fee !== "number") || String(fee).length > 16) throw new Error("支付宝退款金额无效");
    if (micros(String(fee)) > 0n) return true;
  }
  const result = settlementSchema.safeParse(data.trade_settle_info);
  if (!result.success) throw new Error("支付宝结算明细无效");
  return result.data?.trade_settle_detail_list?.some(detail => detail.operation_type === "settle_refund") ?? false;
}

function paidOrder(data: Fields) {
  if (data.trade_status === "WAIT_BUYER_PAY" || data.trade_status === "TRADE_CLOSED") return;
  if (data.trade_status !== "TRADE_SUCCESS" && data.trade_status !== "TRADE_FINISHED") throw new Error("支付宝交易状态无效");
  if (data.additional_status === "SELLER_NOT_RECEIVED") throw new Error("支付宝显示商户尚未收款，请稍后再查");
  if (hasRefund(data)) throw new Error("支付宝交易存在退款或退结算记录，请核对实际收款");
  if (typeof data.out_trade_no !== "string" || !orderNumber.test(data.out_trade_no)
    || typeof data.trade_no !== "string" || !/^\d{1,64}$/.test(data.trade_no)) throw new Error("支付宝订单号或交易号无效");
  return { no: data.out_trade_no, amount: yuan(data.total_amount), externalId: data.trade_no };
}

const alipay: PaymentDriver = {
  name: "toonflowAlipay",
  displayName: "支付宝",
  version: "1.0.0",
  description: "当面付扫码收款，使用已开通当面付的直连商户应用和 RSA2 普通公钥模式。",
  configRules: [
    { type: "input", field: "appId", title: "应用 ID（APPID）", value: "", validate: required("请填写应用 ID") },
    { type: "input", field: "sellerId", title: "商户 PID", value: "", props: { placeholder: "2088 开头的 16 位商户编号" }, validate: required("请填写商户 PID") },
    { type: "input", field: "appPrivateKey", title: "应用私钥", value: "", validate: required("请填写应用私钥"),
      props: { type: "password", showPassword: true, autocomplete: "new-password", placeholder: "粘贴 2048 位 RSA 应用私钥" } },
    { type: "input", field: "alipayPublicKey", title: "支付宝公钥", value: "", validate: required("请填写支付宝公钥"),
      props: { type: "textarea", rows: 3, placeholder: "粘贴开放平台提供的支付宝公钥，请勿填写应用公钥" } },
    notifyOriginRule,
  ],
  describe: config => "商户 PID " + config.sellerId,
  transactionScope: config => "alipay:" + config.sellerId,
  reconciliationFields: ["sellerId", "appId"],
  validateConfig,
  validateAmount(amount) { yuan(amount); },
  resolveNotifyUrl(config, defaultUrl) {
    const notifyUrl = resolveNotifyUrl(config.notifyOrigin, defaultUrl);
    if (!/^https?:\/\//.test(notifyUrl) || notifyUrl.length > 256) throw new Error("支付宝通知地址须为不超过 256 个字符的 HTTP 或 HTTPS 地址");
    return notifyUrl;
  },
  async create(config: AlipayConfig, order) {
    const remaining = Math.ceil((order.expiresAt - Date.now()) / 60_000);
    if (remaining <= 0) throw new Error("支付宝订单已过期");
    const timeout = remaining + "m";
    const data = await request(config, "alipay.trade.precreate", {
      out_trade_no: order.no, seller_id: config.sellerId, total_amount: yuan(order.amount), subject: "账户余额充值",
      timeout_express: timeout, qr_code_timeout_express: timeout,
    }, order.notifyUrl);
    if (typeof data?.qr_code !== "string" || !data.qr_code.trim()) throw new Error("支付宝未返回付款二维码");
    return { type: "qrcode", content: data.qr_code };
  },
  async query(config: AlipayConfig, order) {
    const data = await request(config, "alipay.trade.query", { out_trade_no: order.no, query_options: ["trade_settle_info"] });
    // 未扫码的预创建交易可能暂时查不到。仅以已验签、已核对商户单号的渠道终态为关闭凭据。
    if (!data) return { status: "missing" };
    if (data.trade_status === "TRADE_CLOSED") {
      // 超时未付和付款后全额退款都已终结。没有退款明细时只记录关闭事实，不推断关闭原因。
      const marker = hasRefund(data) ? "TRADE_CLOSED:REFUND:" : "TRADE_CLOSED:";
      return { status: "cancelled", reference: marker + data.out_trade_no };
    }
    const paid = paidOrder(data);
    return paid ? { status: "paid", ...paid } : { status: "unpaid" };
  },
  async notify(config: AlipayConfig, notice) {
    if (notice.method !== "POST") throw new Error("支付宝通知须使用 POST");
    const fields: Record<string, string> = Object.create(null);
    for (const [key, value] of new URLSearchParams(notice.body)) {
      if (!/^\w+$/.test(key) || Object.hasOwn(fields, key)) throw new Error("支付宝通知参数名无效或重复");
      fields[key] = value;
    }
    const { sign, sign_type: signType, ...data } = fields;
    if (!sign || signType !== "RSA2") throw new Error("支付宝通知缺少 RSA2 签名");
    checkSignature(config, signContent(data), sign);
    if (data.notify_type !== "trade_status_sync") throw new Error("支付宝通知类型无效");
    checkMerchant(config, data, true);
    return { paid: paidOrder(data), reply: { status: 200, contentType: "text/plain", body: "success" } };
  },
};

export default alipay;
