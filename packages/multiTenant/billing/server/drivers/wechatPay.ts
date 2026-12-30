import { createDecipheriv, randomBytes, sign, verify, X509Certificate } from "node:crypto";
import { z } from "zod";
import { amount, micros } from "../../config";
import type { PaymentDriver, PaymentPaid } from "../../payment";
import { normalizeNotifyOrigin, notifyOriginRule, resolveNotifyUrl } from "./notify";
import { normalizePrivateKey, normalizePublicKey } from "./rsa";

// 微信支付 API v3，普通商户 Native 支付，使用微信支付公钥验签。
const algorithm = "WECHATPAY2-SHA256-RSA2048";
const orderNumber = /^[a-f0-9]{32}$/;
const password = { type: "password", showPassword: true, autocomplete: "new-password" };

function inputField(field: string, title: string, props: Record<string, unknown> = {}) {
  return { type: "input", field, title, value: "", props, validate: [{ required: true, message: `请填写${title}`, trigger: "blur" }] };
}

// 公钥切换期间旧平台证书仍可能签发回调。只信任管理员预先提供的证书，不接受回调携带的密钥。
function platformCertificate(pem: string, merchantSerial: string) {
  if (/^-----BEGIN CERTIFICATE-----[a-zA-Z0-9+/=\s]+-----END CERTIFICATE-----$/.test(pem)) {
    try {
      const certificate = new X509Certificate(pem);
      const key = certificate.publicKey;
      if (certificate.serialNumber.toUpperCase() !== merchantSerial && key.asymmetricKeyType === "rsa"
        && key.asymmetricKeyDetails?.modulusLength === 2048) return certificate;
    } catch { /* 仅返回配置说明，不回显证书内容。 */ }
  }
  throw new Error("请粘贴完整的微信支付平台证书（PEM），请勿使用商户 API 证书");
}

function validateConfig(input: Record<string, unknown>) {
  const read = (key: string) => typeof input[key] === "string" ? input[key].trim() : "";
  const appId = read("appId");
  const mchId = read("mchId");
  const serialNo = read("serialNo").toUpperCase();
  const publicKeyId = read("publicKeyId");
  const apiV3Key = read("apiV3Key");
  const certificate = read("platformCertificate");
  if (!/^wx[a-zA-Z0-9]{1,30}$/.test(appId)) throw new Error("请填写与商户号绑定的微信 AppID");
  if (!/^\d{1,32}$/.test(mchId)) throw new Error("请填写微信支付商户号");
  if (!/^[A-F0-9]{1,64}$/.test(serialNo)) throw new Error("请填写商户 API 证书序列号");
  if (!/^PUB_KEY_ID_\d{1,64}$/.test(publicKeyId)) throw new Error("请填写以 PUB_KEY_ID_ 开头的微信支付公钥 ID");
  if (!/^[a-zA-Z0-9]{32}$/.test(apiV3Key)) throw new Error("APIv3 密钥须为 32 位字母或数字");
  if (certificate) platformCertificate(certificate, serialNo);
  return {
    appId, mchId, serialNo, publicKeyId, apiV3Key,
    platformCertificate: certificate,
    privateKey: normalizePrivateKey(input.privateKey, "商户 API 证书私钥"),
    publicKey: normalizePublicKey(input.publicKey, "微信支付公钥"),
    notifyOrigin: normalizeNotifyOrigin(input.notifyOrigin),
  };
}
type WechatConfig = ReturnType<typeof validateConfig>;

function cents(value: string) {
  const units = micros(value);
  if (units <= 0n || units % 10000n) throw new Error("微信支付金额须大于 0，最小单位为分");
  const total = Number(units / 10000n);
  if (!Number.isSafeInteger(total)) throw new Error("微信支付金额过大");
  return total;
}

function verificationKey(config: WechatConfig, serial: string | null, signedAt: number, notice: boolean) {
  if (serial === config.publicKeyId) return config.publicKey;
  if (notice && config.platformCertificate && serial && /^[A-Fa-f0-9]{1,64}$/.test(serial)) {
    const certificate = platformCertificate(config.platformCertificate, config.serialNo);
    if (serial.toUpperCase() !== certificate.serialNumber.toUpperCase()) throw new Error("微信支付平台证书序列号不匹配");
    // 旧证书到期仅影响由它签发的回调，不能阻断公钥验签或主动查单。
    if (!(Date.parse(certificate.validFrom) <= signedAt && signedAt <= Date.parse(certificate.validTo))) {
      throw new Error("微信支付回调签名时间不在平台证书有效期内");
    }
    return certificate.publicKey;
  }
  throw new Error("微信支付公钥 ID 或平台证书序列号不匹配");
}

function verifySignature(config: WechatConfig, headers: Headers, body: string, notice = false) {
  const type = headers.get("Wechatpay-Signature-Type");
  const timestamp = headers.get("Wechatpay-Timestamp");
  const nonce = headers.get("Wechatpay-Nonce");
  const signature = headers.get("Wechatpay-Signature");
  const signedAt = Number(timestamp) * 1000;
  if (!timestamp || !/^\d+$/.test(timestamp) || Math.abs(Date.now() - signedAt) > 300_000) {
    throw new Error("微信支付签名时间无效，请检查服务器时钟");
  }
  const key = verificationKey(config, headers.get("Wechatpay-Serial"), signedAt, notice);
  if ((type !== null && type !== algorithm) || !nonce || !signature || !z.base64().safeParse(signature).success
    || !verify("RSA-SHA256", Buffer.from(`${timestamp}\n${nonce}\n${body}\n`), key, Buffer.from(signature, "base64"))) {
    throw new Error("微信支付验签失败，请检查微信支付公钥");
  }
}

function parseJson(body: string): unknown {
  try { return JSON.parse(body); }
  catch { throw new Error("微信支付返回的数据格式无效"); }
}

async function request(config: WechatConfig, path: string, body?: string) {
  const method = body === undefined ? "GET" : "POST";
  const timestamp = Math.floor(Date.now() / 1000);
  const nonce = randomBytes(16).toString("hex");
  const message = `${method}\n${path}\n${timestamp}\n${nonce}\n${body ?? ""}\n`;
  const signature = sign("RSA-SHA256", Buffer.from(message), config.privateKey).toString("base64");
  const authorization = `${algorithm} mchid="${config.mchId}",nonce_str="${nonce}",timestamp="${timestamp}",serial_no="${config.serialNo}",signature="${signature}"`;
  const response = await fetch(`https://api.mch.weixin.qq.com${path}`, {
    method, body, redirect: "error", signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: authorization, Accept: "application/json", "Content-Type": "application/json",
      "Wechatpay-Serial": config.publicKeyId, "User-Agent": "Toonflow",
    },
  }).catch(() => { throw new Error("连接微信支付超时或失败"); });
  const text = await response.text();
  // 微信支付的失败应答可能不带签名。只有已验签的成功应答能用于付款和到账。
  if (response.ok || response.headers.has("Wechatpay-Signature")) verifySignature(config, response.headers, text);
  if (response.status === 200) return parseJson(text);
  const error = z.object({ code: z.string().regex(/^[A-Z_]{1,64}$/) }).safeParse(parseJson(text));
  const code = error.data?.code;
  if (method === "GET" && response.status === 404 && code === "ORDER_NOT_EXIST") return undefined;
  if (code === "SIGN_ERROR") throw new Error("微信支付拒绝了签名，请检查商户号、证书序列号、商户私钥和服务器时钟");
  throw new Error(`微信支付请求失败（${code ?? response.status}）`);
}

// 查单时未付款交易可能不带金额和交易号。只有付款成功的交易才能交给账务模块。
const transactionSchema = z.object({
  mchid: z.string(), appid: z.string(), out_trade_no: z.string().regex(orderNumber),
  trade_type: z.literal("NATIVE").optional(), trade_state: z.enum(["SUCCESS", "NOTPAY", "CLOSED", "REFUND"]),
  transaction_id: z.string().min(1).max(32).regex(/^[^\s\p{Cc}\p{Cf}]+$/u).optional(),
  amount: z.object({ total: z.number().int().positive(), currency: z.literal("CNY"), payer_currency: z.literal("CNY").optional() }).optional(),
});

function readTransaction(config: WechatConfig, data: unknown, expectedNo?: string) {
  const result = transactionSchema.safeParse(data);
  if (!result.success) throw new Error("微信支付交易信息或币种无效");
  const trade = result.data;
  if (trade.mchid !== config.mchId || trade.appid !== config.appId || (expectedNo && trade.out_trade_no !== expectedNo)) {
    throw new Error("微信支付商户、应用或订单号不匹配");
  }
  // 查单响应的交易类型选填，有值时必须为 NATIVE。支付成功通知必须声明交易类型。
  if (expectedNo === undefined && !trade.trade_type) throw new Error("微信支付回调缺少交易类型");
  return trade;
}

function paidOrder(trade: ReturnType<typeof readTransaction>): PaymentPaid {
  if (trade.trade_state !== "SUCCESS") throw new Error("微信支付回调的交易状态不符");
  if (!trade.transaction_id || !trade.amount) throw new Error("微信支付缺少交易号或金额");
  return { no: trade.out_trade_no, amount: amount(BigInt(trade.amount.total) * 10000n), externalId: trade.transaction_id };
}

const noticeSchema = z.object({
  event_type: z.literal("TRANSACTION.SUCCESS"), resource_type: z.literal("encrypt-resource"),
  resource: z.object({
    algorithm: z.literal("AEAD_AES_256_GCM"), original_type: z.literal("transaction"),
    ciphertext: z.base64(), nonce: z.string().refine(value => Buffer.byteLength(value) === 12),
    associated_data: z.string().max(16).optional(),
  }),
});

function decryptNotice(config: WechatConfig, body: string) {
  const notice = noticeSchema.safeParse(parseJson(body));
  if (!notice.success) throw new Error("微信支付回调格式无效");
  const resource = notice.data.resource;
  const payload = Buffer.from(resource.ciphertext, "base64");
  // 微信支付将 16 字节认证标签附在密文末尾。
  if (payload.length <= 16) throw new Error("微信支付回调密文无效");
  const decipher = createDecipheriv("aes-256-gcm", Buffer.from(config.apiV3Key), Buffer.from(resource.nonce));
  decipher.setAAD(Buffer.from(resource.associated_data ?? ""));
  decipher.setAuthTag(payload.subarray(-16));
  const plain = Buffer.concat([decipher.update(payload.subarray(0, -16)), decipher.final()]);
  return parseJson(plain.toString("utf8"));
}

export default {
  name: "toonflowWechatPay", displayName: "微信支付", version: "1.0.0",
  description: "普通商户 Native 扫码支付，使用微信支付公钥验签。收款需要公网 HTTPS 通知地址。",
  configRules: [
    inputField("mchId", "商户号"), inputField("appId", "微信 AppID", { placeholder: "与商户号绑定的 AppID" }),
    inputField("serialNo", "商户 API 证书序列号"),
    inputField("privateKey", "商户 API 证书私钥", { ...password, placeholder: "粘贴 apiclient_key.pem 的完整内容" }),
    inputField("apiV3Key", "APIv3 密钥", { ...password, placeholder: "商户平台中设置的 32 位密钥" }),
    inputField("publicKeyId", "微信支付公钥 ID", { placeholder: "以 PUB_KEY_ID_ 开头" }),
    inputField("publicKey", "微信支付公钥", { type: "textarea", rows: 3, placeholder: "粘贴微信支付公钥文件的完整内容" }),
    { type: "input", field: "platformCertificate", title: "微信支付平台证书（可选）", value: "",
      props: { type: "textarea", rows: 3, placeholder: "从平台证书切换到公钥期间，粘贴原平台证书的完整 PEM 内容" } },
    notifyOriginRule,
  ],
  validateConfig,
  validateAmount(value) { cents(value); },
  describe(config) { return `商户号 ${config.mchId}`; },
  transactionScope(config) { return `wechatPay:${config.mchId}`; },
  reconciliationFields: ["mchId", "appId"],
  resolveNotifyUrl(config, defaultUrl) {
    const notifyUrl = new URL(resolveNotifyUrl(config.notifyOrigin, defaultUrl));
    if (!normalizeNotifyOrigin(notifyUrl.origin) || notifyUrl.username || notifyUrl.password || notifyUrl.search || notifyUrl.hash
      || notifyUrl.pathname === "/" || notifyUrl.href.length > 255) throw new Error("请设置微信支付的公网 HTTPS 通知地址");
    return notifyUrl.href;
  },
  async create(config: WechatConfig, order) {
    if (!orderNumber.test(order.no)) throw new Error("微信支付商户订单号无效");
    const result = await request(config, "/v3/pay/transactions/native", JSON.stringify({
      mchid: config.mchId, appid: config.appId, description: order.subject, out_trade_no: order.no,
      time_expire: new Date(order.expiresAt).toISOString().slice(0, 19) + "+00:00",
      notify_url: order.notifyUrl, amount: { total: cents(order.amount), currency: "CNY" },
    }));
    const qr = z.object({ code_url: z.string().regex(/^weixin:\/\/wxpay\/\S+$/) }).safeParse(result);
    if (!qr.success) throw new Error("微信支付未返回有效的付款二维码");
    return { type: "qrcode", content: qr.data.code_url };
  },
  async notify(config: WechatConfig, notice) {
    if (notice.method !== "POST") throw new Error("微信支付仅支持 POST 回调");
    verifySignature(config, new Headers(notice.headers), notice.body, true);
    const paid = paidOrder(readTransaction(config, decryptNotice(config, notice.body)));
    return { paid, reply: { status: 204 } };
  },
  async query(config: WechatConfig, order) {
    if (!orderNumber.test(order.no)) throw new Error("微信支付商户订单号无效");
    const result = await request(config, `/v3/pay/transactions/out-trade-no/${order.no}?mchid=${config.mchId}`);
    if (result === undefined) return { status: "missing" };
    const trade = readTransaction(config, result, order.no);
    if (trade.trade_state === "CLOSED") return { status: "cancelled", reference: "CLOSED:" + trade.out_trade_no };
    return trade.trade_state === "SUCCESS" ? { status: "paid", ...paidOrder(trade) } : { status: "unpaid" };
  },
} satisfies PaymentDriver;
