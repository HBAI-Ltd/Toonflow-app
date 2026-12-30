import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { createSecret, useAccounts } from "@toonflow/multi-tenant-scaffold";
import { t, translateMessage } from "@toonflow/multi-tenant-scaffold/host/lib/i18n";
import { openBillingStore, paymentScope } from "./tables";
import type { BillingRecord, BillingStore, PaymentRecord, RechargeOrderRecord, RedeemCodeRecord, Sponsor, WalletRecord } from "./tables";
import { amount, balanceListSchema, billingChargeListSchema, billingCreditSchema, billingUnitSchema, chargeReserveSchema, chargeSettleSchema, defaultBillingUnit, micros, overviewSchema, paymentSaveSchema, paymentTestSchema, rechargeCredit, rechargeOrderCreateSchema, rechargeOrderListSchema, rechargeSettingsSchema, redeemCodeCreateSchema, redeemCodeDisableSchema, redeemCodeListSchema, redeemSchema } from "./config";
import type { BillingUnitSettings, BillingUnitSnapshot } from "./config";
import type { BillingTransaction, BillingCharge, BillingChargeList, BillingChargeReceipt, BillingCredit, BillingOverview, BillingPage, BillingReleaseMetadata, BillingSettlement, BillingSnapshot, BillingWallet, ChargeReserve, ChargeSettle, PaymentMethod, PaymentSave, PaymentTest, RechargeOffer, RechargeOrder, RechargeOrderCreate, RechargeOrderList, RechargeSettings, RechargeSnapshot, RechargeStart, RedeemCode, RedeemCodeBatch, RedeemCodeCreate, RedeemCodeList, RedeemReceipt } from "./config";
import { paymentChannelsSchema, paymentCreatedSchema, paymentPaidSchema, paymentReplySchema, paymentSecretFields, paymentStateSchema } from "./payment";
import type { PaymentChannel, PaymentDriver, PaymentLookup, PaymentNotice, PaymentPaid, PaymentReply } from "./payment";

export { balanceListSchema, billingCreditSchema, billingUnitSchema, defaultBillingUnit } from "./config";
export { createModelBilling } from "./modelBilling";
export type { Product, SavePrice } from "./priceConfig";
export type { BillingCharge, BillingChargeList, BillingChargeReceipt, BillingCredit, BillingOverview, BillingPage, BillingReleaseMetadata, BillingSettlement, BillingSnapshot, BillingTransaction, BillingWallet, ChargeReserve, ChargeSettle, PaymentMethod, PaymentSave, PaymentSnapshot, PaymentTest, RechargeOffer, RechargeOrder, RechargeOrderCreate, RechargeOrderList, RechargeSettings, RechargeSnapshot, RechargeStart, RedeemCode, RedeemCodeBatch, RedeemCodeCreate, RedeemCodeList, RedeemReceipt } from "./config";
export { checkPaymentDriver, paymentSecretFields } from "./payment";
export type { PaymentChannel, PaymentCreated, PaymentDriver, PaymentLookup, PaymentNotice, PaymentOrder, PaymentPaid, PaymentReply, PaymentStart, PaymentState } from "./payment";

// 账务：每个账号的钱包与流水、按量计费请求的预占／结算／释放、充值设置与订单、支付方式、兑换码。
// 钱包按金额预占和结算，模型定价及计费生命周期由 modelBilling.ts 管理。表、查询和迁移在 tables.ts。
// 内置和外部支付驱动经 paymentDrivers 统一提供，账务逻辑只依赖 payment.ts 的公开约定。
// 定制时整包替换（例如换一套计费或支付）：保持 createBilling 的参数与返回对象不变即可。
export type BillingService = ReturnType<typeof createBilling>;
/** 后台看到的一种支付方式：驱动本身（文字由宿主翻译）与保存过的状态。 */
export type PaymentEntry = { driver: PaymentDriver; enabled: boolean; revision: number; config: Record<string, unknown>; secrets: string[]; summary: string; channels: PaymentChannel[] };

// 本模块接口的访问规则（路径相对于模块的接口前缀）：支付通知不带登录会话、由驱动验签；本人的余额与充值入口管理员和成员都能读；
// 下单、查单和兑换只有成员能用（管理员不使用钱包）；其余只有管理员能调用。批量读取余额、测试支付方式和后台助手的对话不记操作日志。
const access = {
  public: ["GET,POST /payment/callback/*"], shared: ["GET /own/balance", "GET /own/recharge/get"],
  user: ["POST /own/recharge/create", "POST /own/recharge/check", "POST /own/redeem"],
  unaudited: ["/balances", "/redeem/list", "/payment/test", "/prices/assistant", "/payment/validate"],
};

const safeMicrosSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const timeSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const walletSchema = z.object({
  userId: z.uuid(), balanceMicros: safeMicrosSchema, reservedMicros: safeMicrosSchema,
}).refine(wallet => wallet.reservedMicros <= wallet.balanceMicros);
const sponsorSchema = z.object({ teamId: z.uuid(), payerUserId: z.uuid(), limitMicros: safeMicrosSchema.nullable() });
const recordSchema = z.object({
  submissionId: z.uuid().nullable(),
  requestId: z.uuid(), userId: z.uuid(), teamId: z.uuid().nullable(), payerUserId: z.uuid().nullable(),
  kind: z.enum(["credit", "model"]), status: z.enum(["reserved", "settled", "released"]),
  requestHash: z.string().regex(/^[a-f0-9]{64}$/), reservedMicros: safeMicrosSchema, amountMicros: safeMicrosSchema,
  details: z.record(z.string(), z.unknown()), usage: z.record(z.string(), z.unknown()).nullable(),
  createdAt: timeSchema, updatedAt: timeSchema,
}).refine(record => record.teamId === null
  ? record.payerUserId === null
  : record.kind === "model" && record.payerUserId !== null && record.payerUserId !== record.userId)
  .refine(record => record.kind === "credit"
    ? record.status === "settled" && record.reservedMicros === 0 && record.amountMicros > 0
    : record.status === "settled" ? record.amountMicros <= record.reservedMicros : record.amountMicros === 0);

const releaseMetadataSchema = z.strictObject({
  actorId: z.string().trim().min(1).max(64),
  reason: z.string().trim().min(1).max(256),
});
const orderSchema = z.object({
  id: z.uuid(), paymentNo: z.string().regex(/^[a-f0-9]{32}$/i), userId: z.uuid(),
  payMicros: safeMicrosSchema.min(1), creditMicros: safeMicrosSchema.min(1), driver: z.string().max(96),
  status: z.enum(["pending", "paid", "closed"]), externalId: z.string().max(128).nullable(),
  details: z.record(z.string(), z.unknown()), createdAt: timeSchema, updatedAt: timeSchema,
});
const rechargeRevisionSchema = z.number().int().min(0).max(2147483646);
const storedRechargeSchema = z.object({
  enabled: z.boolean(),
  options: rechargeSettingsSchema.shape.options,
  notice: z.string().max(1000),
  billingUnit: billingUnitSchema.optional(),
});
const defaultRecharge: RechargeSettings = { enabled: false, options: [], notice: "" };

// 未设置过比例的站点，只有所有面额都能精确换算到同一个比例时才给出建议，绝不据此改写原面额。
function unitSnapshot(settings: RechargeSettings, revision: number, saved?: BillingUnitSettings): BillingUnitSnapshot {
  if (saved) return { ...saved, revision, configured: true, inferred: false };
  const first = settings.options[0];
  const fallback = { ...defaultBillingUnit, revision, configured: false, inferred: false };
  if (!first) return fallback;
  const rate = micros(first.credit) * 1000000n / micros(first.pay);
  if (!settings.options.every(option => micros(option.credit) * 1000000n === micros(option.pay) * rate)) return fallback;
  const unitsPerYuan = amount(rate);
  return billingUnitSchema.shape.unitsPerYuan.safeParse(unitsPerYuan).success ? { ...fallback, unitsPerYuan, inferred: true } : fallback;
}

// 一种支付方式保存的配置：密钥项以外的配置、哪些密钥填过，以及密钥的密文（没有密钥时为空）。
const storedPaymentSchema = z.object({ config: z.record(z.string(), z.unknown()), secrets: z.array(z.string()), secretCipher: z.string() });
type StoredPayment = z.infer<typeof storedPaymentSchema>;
// ACT: 下单后多久内可以付款（交给驱动的 expiresAt）。这段时间里后台不能关闭订单，免得成员付了款订单却已关闭；
// 过了这段时间先向支付服务查单再关闭。待支付名额也只算这段时间里下的单。
const paymentWindow = 60 * 60 * 1000;
// 支付服务与本机的时钟可能有偏差，关闭订单前多等一分钟。
const clockMargin = 60 * 1000;
// ACT: 驱动是可信的服务端代码，这里只限制等待时间，不能中止它自己发出的请求。
const driverTimeout = 15000;
// 同一账号的并发下单在钱包锁内核对待付数和余额上限。
const pendingOrderLimit = 5;
const redeemCodeSchema = z.object({
  id: z.uuid(), hint: z.string().min(1).max(8), name: z.string().max(64),
  amountMicros: safeMicrosSchema.min(1), status: z.enum(["unused", "used", "disabled"]),
  expiresAt: timeSchema, usedBy: z.uuid().nullable(), usedAt: timeSchema, createdAt: timeSchema,
});
// 兑换码字符集去掉了容易看错的 I、L、O、U；20 位共 100 比特，无法靠猜测命中，因此兑换入口不另做次数限制。
const redeemAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const redeemLength = 20;
const redeemGroup = 5;

function fail(message: string, status: number, code?: string): never { throw Object.assign(new Error(message), { status, ...code ? { code } : {} }); }

// InnoDB 死锁会回滚整个事务，同一请求可重新核对付款方并记账。提交结果未知时不重放。
// SQLite 钱包由连接层在取得写锁前等待。驱动查单、付款和模型提交都留在重试区外。
async function billingWrite<T>(scope: "payment" | "wallet", operation: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await operation(); }
    catch (cause) {
      const code = (cause as { code?: string } | null)?.code;
      if (scope === "payment" && code === "ER_LOCK_WAIT_TIMEOUT") fail("充值订单正在处理，请稍后重试", 503);
      if (code !== "ER_LOCK_DEADLOCK" && !(scope === "payment" && (code === "SQLITE_BUSY" || code === "ER_LOCK_NOWAIT"))) throw cause;
      if (attempt >= 7) fail(scope === "payment" ? "充值订单正在处理，请稍后重试" : "钱包正在处理其他交易，请稍后重试", 503);
      await new Promise(resolve => setTimeout(resolve, Math.min(200, 10 * 2 ** attempt) + Math.floor(Math.random() * 8)));
    }
  }
}

function driverScope(driver: PaymentDriver, config: Record<string, unknown>) {
  const merchant = driver.transactionScope ? z.string().trim().min(1).max(512).parse(driver.transactionScope(config)) : undefined;
  return paymentScope(driver.name, merchant);
}
function assertOrderScope(order: RechargeOrderRecord, scope: string) {
  if (order.details.paymentScope !== undefined && order.details.paymentScope !== scope) {
    fail("该订单的收款商户已变更，请恢复原支付配置后再核对", 409);
  }
}

function safeMicros(value: bigint) {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) fail("计费金额超出可处理范围", 400);
  return Number(value);
}

function storedRecord(record: BillingRecord) {
  const parsed = recordSchema.safeParse(record);
  if (!parsed.success) fail("计费记录无效，请联系管理员", 503);
  return parsed.data;
}

function storedWallet(wallet: WalletRecord) {
  const parsed = walletSchema.safeParse(wallet);
  if (!parsed.success) fail("余额记录无效，请联系管理员", 503);
  return parsed.data;
}

// 还没有钱包记录的账号按 0 给出。
function walletView(wallet?: { balanceMicros: number; reservedMicros: number }): BillingWallet {
  const balance = BigInt(wallet?.balanceMicros ?? 0);
  const reserved = BigInt(wallet?.reservedMicros ?? 0);
  return { balance: amount(balance), reserved: amount(reserved), available: amount(balance - reserved) };
}

function transactionView(record: BillingRecord): BillingTransaction {
  return {
    id: record.requestId, kind: record.kind, status: record.status,
    // reserved 展示预占额，settled 展示实扣额，released 展示退回的预占额；SQL 实扣金额不变（释放的仍是 0）。
    amount: amount(record.status === "settled" ? record.amountMicros : record.reservedMicros),
    createdAt: record.createdAt,
    label: typeof record.details.label === "string" ? record.details.label.slice(0, 128) : "",
    type: record.kind === "model" && typeof record.details.type === "string" ? record.details.type.slice(0, 16) : "",
    note: typeof record.details.note === "string" ? record.details.note.slice(0, 256)
      : typeof record.usage?.releaseReason === "string" ? record.usage.releaseReason.slice(0, 256) : "",
    source: record.kind !== "credit" ? "" : typeof record.details.rechargeOrderId === "string" ? "recharge"
      : typeof record.details.redeemCodeId === "string" ? "redeem" : "manual",
  };
}

function orderView(raw: RechargeOrderRecord, userName = ""): RechargeOrder {
  const parsed = orderSchema.safeParse(raw);
  if (!parsed.success) fail("计费记录无效，请联系管理员", 503);
  const order = parsed.data;
  return {
    id: order.id, userId: order.userId, userName,
    pay: amount(order.payMicros), credit: amount(order.creditMicros), driver: order.driver, channel: channelOf(order), status: order.status,
    reconciling: raw.nextCheckAt !== null && (order.status === "closed" || raw.noticeId !== null),
    paymentConflict: order.status === "closed" && !!order.details.cancellationProof && raw.noticeId !== null,
    createdAt: order.createdAt, updatedAt: order.updatedAt,
  };
}

// 订单的付款渠道记在 details 里（驱动没有声明渠道时不记）。
const channelOf = (order: { details: Record<string, unknown> }) => typeof order.details.channel === "string" ? order.details.channel : "";

const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)).slice(0, 500);

// 等驱动答复，最多 driverTimeout；驱动同步抛出的错误也按失败处理。
async function within<T>(work: () => Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([Promise.resolve().then(work), new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`支付驱动在 ${driverTimeout / 1000} 秒内没有答复`)), driverTimeout);
    })]);
  } finally { clearTimeout(timer); }
}

// 输入时不区分大小写，忽略空格与连字符，并把容易混淆的字母还原成数字。
function normalizeCode(value: string) {
  return value.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
}

function codeHash(code: string) { return createHash("sha256").update(`redeem:${code}`).digest("hex"); }

function codeView(raw: RedeemCodeRecord, now: number, usedByName = ""): RedeemCode {
  const parsed = redeemCodeSchema.safeParse(raw);
  if (!parsed.success) fail("计费记录无效，请联系管理员", 503);
  const code = parsed.data;
  return {
    id: code.id, hint: code.hint, name: code.name, amount: amount(code.amountMicros),
    status: code.status === "unused" && code.expiresAt > 0 && code.expiresAt <= now ? "expired" : code.status,
    expiresAt: code.expiresAt, usedByName, usedAt: code.usedAt, createdAt: code.createdAt,
  };
}

function settlement(record: BillingRecord): BillingSettlement {
  if (record.status === "reserved") fail("计费记录尚未结算", 409);
  return { amount: amount(record.amountMicros), capped: record.usage?.capped === true, status: record.status };
}

// 两份内容是否相同：对象的键按字典序比较，不受数据库读出时键顺序变化的影响。
function sameContent(left: unknown, right: unknown) {
  const canonical = (value: unknown) => JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([first], [second]) => first.localeCompare(second))) : item);
  return canonical(left) === canonical(right);
}

/** paymentDrivers：当前安装的支付驱动，宿主每次按需给出（安装、卸载、别的实例同步过来的都能马上用上）。 */
export type PayerProof = { userId: string; projectId: string };
export function createBilling(dataDirectory: string, options: {
  paymentDrivers(): Promise<PaymentDriver[]>;
  notifyEvent?(name: string, data: Readonly<Record<string, unknown>>): Promise<void>;
  resolveSponsor?(userId: string, transaction: unknown): Promise<Sponsor | undefined>;
}) {
  const getDatabase = () => openBillingStore(dataDirectory);
  // 账号是否存在、角色与是否禁用、账号名、按账号名搜索，都从基座的账号目录取。
  const accounts = useAccounts(dataDirectory).directory;
  async function requireDatabase() {
    const db = await getDatabase();
    if (!db) fail("计费数据源尚未初始化，请联系管理员", 503);
    return db;
  }
  // 成员自己发起的下单、兑换：账号不存在或不是成员时按不存在处理，已禁用的账号不能操作。管理员给已禁用账号加余额不经过这里。
  async function requireMember(userId: string) {
    const account = await accounts.find(userId);
    if (!account || account.role !== "user") fail("账号不存在", 404);
    if (account.disabled) fail("账号已禁用", 403);
    return account;
  }
  async function read(userId: string): Promise<BillingSnapshot> {
    z.uuid().parse(userId);
    const db = await getDatabase();
    const [snapshot, { unit }] = await Promise.all([db?.walletSnapshot(userId), readUnit()]);
    const wallet = snapshot?.wallet && storedWallet({ ...snapshot.wallet, userId: snapshot.wallet.ownerId });
    const records = snapshot?.records.map(storedRecord) ?? [];
    if ((wallet && wallet.userId !== userId) || records.some(record => (record.payerUserId ?? record.userId) !== userId)) {
      fail("计费记录归属不一致，请联系管理员", 503);
    }
    const members = await accounts.names(records.filter(record => record.payerUserId).map(record => record.userId));
    return {
      unit, wallet: walletView(wallet),
      // ACT: 账号页仅展示最近 20 笔；完整账目始终保留在 SQL，不通过裁剪结果清理历史。
      transactions: records.map(record => ({
        ...transactionView(record), ...(record.payerUserId ? { memberId: record.userId, memberName: members.get(record.userId) } : {}),
      })),
    };
  }
  async function ownedRecord(db: BillingStore, requestId: string, userId: string) {
    z.uuid().parse(requestId);
    z.uuid().parse(userId);
    const raw = await db.getBillingRecord(requestId);
    if (!raw) fail("计费记录不存在", 404);
    const record = storedRecord(raw);
    if (record.userId !== userId || record.kind !== "model") fail("无权操作此计费记录", 403);
    return record;
  }
  const secretBox = createSecret(dataDirectory);
  async function assertNoReservations() {
    const db = await getDatabase();
    if (!db) return;
    if (await db.hasReservations()) fail("还有待结算的模型请求，请先结算或核对预占", 409);
  }
  async function readStoredRecharge(): Promise<RechargeSnapshot> {
    const db = await getDatabase();
    const stored = db ? await db.getRecharge() : undefined;
    if (!stored) return { settings: defaultRecharge, revision: 0, billingUnit: unitSnapshot(defaultRecharge, 0) };
    const parsed = storedRechargeSchema.safeParse(stored.configuration);
    if (!parsed.success) fail("充值配置无效，请联系管理员", 503);
    const { billingUnit, ...settings } = parsed.data;
    return { settings, revision: stored.revision, billingUnit: unitSnapshot(settings, stored.revision, billingUnit) };
  }
  async function readUnit() {
    return (await readStoredRecharge()).billingUnit;
  }
  // 单位、面额共用同一行和版本号。两个页面分开保存时保留另一页的设置。
  async function writeRecharge(settings: RechargeSettings, revision: number, billingUnit?: BillingUnitSettings): Promise<RechargeSnapshot> {
    const db = await requireDatabase();
    const configuration = billingUnit ? { ...settings, billingUnit } : settings;
    if (!await db.writeRecharge(configuration, revision)) fail("计费单位或充值设置已更新，请重新加载后再保存", 409);
    return { settings, revision: revision + 1, billingUnit: unitSnapshot(settings, revision + 1, billingUnit) };
  }
  async function requireOrder(db: BillingStore, orderId: string) {
    z.uuid().parse(orderId);
    const order = await db.getRechargeOrder(orderId);
    if (!order) fail("充值订单不存在", 404);
    orderView(order);
    return order;
  }

  // 发码前复读订单和凭证。等待验签通知复核或已过期时，只显示订单状态。
  async function showPayment(db: BillingStore, order: RechargeOrderRecord, payment: NonNullable<RechargeStart["payment"]>): Promise<RechargeStart> {
    const current = await requireOrder(db, order.id);
    const payable = current.status === "pending" && !current.noticeId && Date.now() < current.createdAt + paymentWindow
      && !await db.hasPaymentReceipt(current.id);
    return { order: orderView(current), payment: payable ? payment : null };
  }

  // ---- 支付方式 ----
  const findDriver = async (name: string) => (await options.paymentDrivers()).find(driver => driver.name === name);
  async function storedPayments() {
    const db = await getDatabase();
    const parse = (record: PaymentRecord) => {
      const parsed = storedPaymentSchema.safeParse(record.configuration);
      if (!parsed.success) fail("支付方式配置无效，请联系管理员", 503);
      return { ...parsed.data, name: record.name, enabled: record.enabled, revision: record.revision };
    };
    return new Map((db ? await db.listPayments() : []).map(record => [record.name, parse(record)]));
  }
  // 驱动拿到的完整配置：保存的配置加上解开的密钥，再交给驱动规整一次。
  async function fullConfig(driver: PaymentDriver, stored: StoredPayment) {
    const secrets = stored.secretCipher ? await secretBox.open(stored.secretCipher, "payment") : {};
    return driver.validateConfig({ ...stored.config, ...secrets });
  }
  // 一种支付方式现在能不能用来下单、收通知或查单（停用的也能收通知和查单：停用前下的单还要能到账）。
  async function usablePayment(name: string) {
    const [driver, stored] = await Promise.all([findDriver(name), storedPayments().then(payments => payments.get(name))]);
    if (!driver || !stored) fail("这种支付方式已不可用，请联系管理员", 503);
    try { return { driver, enabled: stored.enabled, revision: stored.revision, config: await fullConfig(driver, stored) }; }
    catch (cause) {
      console.error(`[支付] ${name} 的配置不能用：${messageOf(cause)}`);
      return fail("这种支付方式的配置已失效，请联系管理员", 503);
    }
  }
  // 驱动声明的付款渠道（按它的配置）；不合约定时报错。
  const channelsOf = (driver: PaymentDriver, config: Record<string, unknown>) => paymentChannelsSchema.parse(driver.channels?.(config));
  // 成员能选的支付方式：已启用的驱动，声明了付款渠道的每个渠道一项。某个驱动的渠道读不出来时只跳过它。
  async function enabledMethods(optionsToCheck?: RechargeSettings["options"]): Promise<PaymentMethod[]> {
    const [drivers, payments] = await Promise.all([options.paymentDrivers(), storedPayments()]);
    const methods: PaymentMethod[] = [];
    for (const driver of drivers) {
      const stored = payments.get(driver.name);
      if (!stored?.enabled) continue;
      if (optionsToCheck) validatePaymentAmounts(driver, optionsToCheck);
      if (!driver.channels) {
        methods.push({ name: driver.name, channel: "", displayName: driver.displayName });
        continue;
      }
      try { methods.push(...channelsOf(driver, await fullConfig(driver, stored)).map(channel => ({ name: driver.name, channel: channel.id, displayName: channel.name }))); }
      catch (cause) { console.error(`[支付] ${driver.name} 的付款渠道读不出来：${messageOf(cause)}`); }
    }
    return methods;
  }
  function validatePaymentAmounts(driver: PaymentDriver, options: RechargeSettings["options"]) {
    if (!driver.validateAmount) return;
    for (const option of options) {
      try { driver.validateAmount(option.pay); }
      catch (cause) { fail(messageOf(cause) || "支付方式不支持此充值金额", 400); }
    }
  }
  // 填写的配置合上已保存的密钥（留空表示沿用），交给驱动校验；不合法时返回驱动给的说明。
  async function checkedConfig(driver: PaymentDriver, input: Record<string, unknown>, stored?: StoredPayment) {
    const kept = stored?.secretCipher ? await secretBox.open(stored.secretCipher, "payment") : {};
    const merged: Record<string, unknown> = { ...input };
    for (const field of paymentSecretFields(driver)) if ((merged[field] === undefined || merged[field] === "") && kept[field] !== undefined) merged[field] = kept[field];
    try { return driver.validateConfig(merged); }
    catch (cause) { return fail(messageOf(cause) || "支付方式配置无效", 400); }
  }
  async function queryState(driver: PaymentDriver, config: Record<string, unknown>, lookup: PaymentLookup) {
    const { no, reference } = lookup;
    const result = paymentStateSchema.parse(await within(() => driver.query(config, lookup)));
    if (result.status !== "paid") return result;
    if (result.no !== undefined && result.no !== no || result.reference !== undefined && result.reference !== reference) {
      fail("支付服务返回的订单号与原订单不一致", 409);
    }
    return { ...result, no };
  }
  // 查单用的订单：商户订单号，以及下单时驱动交回、记在订单上的支付服务订单号。
  const lookupOf = (order: RechargeOrderRecord): PaymentLookup => ({ no: order.paymentNo, ...typeof order.details.reference === "string" ? { reference: order.details.reference } : {} });
  // 收款已确认，只供观察。事件不代替支付凭证，不转发原始通知、渠道交易号或驱动回复。
  async function notifyPayment(name: "payment.credited" | "payment.callback", order: Pick<RechargeOrder, "id" | "userId" | "driver" | "credit">) {
    try {
      await options.notifyEvent?.(name, { orderId: order.id, userId: order.userId, driver: order.driver, credit: order.credit });
    } catch { console.warn("[支付] 付款事件观察失败", name); }
  }
  // 验签回调、服务端补单和前后台查单都核对原单。通知仅登记待核的交易号，查单确认后才允许保存凭证。
  function checkPaid(order: RechargeOrderRecord, driver: PaymentDriver, scope: string, paid: PaymentPaid) {
    orderView(order);
    if (order.paymentNo !== paid.no || order.driver !== driver.name) fail("支付方式或订单号与订单不一致", 409);
    assertOrderScope(order, scope);
    if (order.payMicros !== safeMicros(micros(paid.amount))) fail("付款金额与订单不一致", 409);
    if (order.noticeId !== null && order.noticeId !== paid.externalId) fail("支付通知与查单结果不一致", 409);
  }
  async function checkClaimedOrder(db: BillingStore, order: RechargeOrderRecord, closeBy?: string): Promise<RechargeOrder> {
    const verified = await db.getVerifiedReceipt(order.id);
    if (verified) return billingWrite("payment", () => completeRechargeOrder(order.id, verified.externalId));

    const { driver, config } = await usablePayment(order.driver);
    const scope = driverScope(driver, config);
    assertOrderScope(order, scope);
    const state = await queryState(driver, config, lookupOf(order)).catch(cause => {
      console.error("[支付] 查单失败", order.driver, order.id, messageOf(cause));
      return fail("暂时无法向支付服务确认，请稍后再试", 502);
    });
    if (state.status === "paid") {
      checkPaid(order, driver, scope, state);
      await billingWrite("payment", () => db.saveReceipt(order, state.externalId, scope, Date.now()));
      if (order.status === "closed") console.warn("[支付] 已关闭的充值订单收到迟到付款，按原订单到账", order.id);
      return billingWrite("payment", () => completeRechargeOrder(order.id, state.externalId));
    }
    if (order.noticeId !== null && state.status !== "cancelled") fail("已收到付款通知，渠道查单结果尚未确认，请稍后核对", 503);
    // 超时、未扫码、暂时查无订单均不能作为撤销证明。本地关单后仍保留补查，直到渠道确认终态。
    if (state.status === "cancelled" || closeBy || order.status === "pending" && Date.now() >= order.createdAt + paymentWindow + clockMargin) {
      await billingWrite("payment", () => db.closeRechargeOrder(order, closeBy ?? "system", Date.now(),
        state.status === "cancelled" ? state.reference : undefined));
      if (order.noticeId) console.warn("[支付] 付款通知后渠道确认订单已终结，请核对退款记录", order.id);
    }
    return orderView(await requireOrder(db, order.id));
  }

  // 同一时刻只有当前持有者可以落查单结果；外部调用不占用数据库事务。
  async function runPaymentCheck(db: BillingStore, id: string, automatic: boolean, closeBy?: string) {
    const order = await billingWrite("payment", () => db.claimPaymentCheck(id, automatic));
    if (!order) return;
    try {
      orderView(order);
      return await checkClaimedOrder(db, order, closeBy);
    } finally {
      // ACT: 付款通知优先复核。无通知订单首日最多间隔十分钟，其后低频补查。
      const cap = order.noticeId ? 300000 : Date.now() < order.createdAt + 86400000 ? 600000 : 21600000;
      const delay = automatic ? Math.min(cap, 10000 * 2 ** order.checkAttempts) : undefined;
      // 已提交的凭证、渠道终态、新通知或其他实例接管都会使旧令牌失效。
      await billingWrite("payment", () => db.finishPaymentCheck(order, delay)).catch(() => {
        console.warn("[支付] 无法更新补查时间，租约到期后接管", order.id);
      });
    }
  }

  async function reconcile(db: BillingStore, order: RechargeOrderRecord, closeBy?: string): Promise<RechargeOrder> {
    if (order.status === "paid" || !order.driver) return orderView(order);
    const checked = await runPaymentCheck(db, order.id, false, closeBy);
    if (checked) return checked;
    const current = await requireOrder(db, order.id);
    if (current.status === "paid" || current.nextCheckAt === null) return orderView(current);
    return fail("订单正在核对，请稍后再查", 503);
  }

  async function reconcilePayments() {
    const db = await getDatabase();
    if (!db) return;
    const due = await db.duePayments(12);
    await Promise.all(due.map(async ({ id }) => {
      try { await runPaymentCheck(db, id, true); }
      catch (cause) {
        console.warn("[支付] 订单尚未核清，将自动重试", id, (cause as { status?: number })?.status ?? "数据库或驱动异常");
      }
    }));
  }
  // 到账的唯一入口，只由支付通知与查单调用；待支付和已关闭的订单都能到账，同一订单重复到账只会返回已到账的结果。
  async function completeRechargeOrder(orderId: string, externalId: string): Promise<RechargeOrder> {
    const db = await requireDatabase();
    const order = await requireOrder(db, orderId);
    if (order.status !== "paid") {
      const requestHash = createHash("sha256").update(JSON.stringify({
        kind: "recharge", orderId: order.id, userId: order.userId, amountMicros: order.creditMicros,
      })).digest("hex");
      const completed = await db.completeRechargeOrder(order.id, {
        externalId,
        requestHash, ledgerDetails: { note: "", rechargeOrderId: order.id }, at: Date.now(),
      });
      if (!completed && (await requireOrder(db, orderId)).status !== "paid") fail("充值订单状态已变化，请刷新后重试", 409);
      // 仅真正将订单与钱包一起提交的实例观察到账。重复通知、并发查单不能再次发出到账事件。
      if (completed) {
        const current = await requireOrder(db, order.id);
        const credited = orderView(current);
        await notifyPayment("payment.credited", credited);
        if (current.noticeId) await notifyPayment("payment.callback", credited);
        return credited;
      }
    } else if (order.externalId !== externalId) fail("支付交易与已有订单不一致，请核对支付渠道的交易记录", 409);
    return orderView(await requireOrder(db, orderId));
  }
  // 仅重放本地已验签、金额与商户均已核对的凭证。不重新发起外部支付，也不按当前面额重新计价。
  async function recoverPayments() {
    const db = await getDatabase();
    if (!db) return;
    let after = "";
    for (;;) {
      const receipts = await db.verifiedReceipts(after);
      if (!receipts.length) return;
      for (const receipt of receipts) {
        after = receipt.orderId;
        try { await billingWrite("payment", () => completeRechargeOrder(receipt.orderId, receipt.externalId)); }
        catch (cause) { console.error("[支付] 已核验的凭证尚未到账，保留供查单重试", receipt.orderId, (cause as Error)?.message); }
      }
    }
  }
  // 成员下单：金额在下单时固定为当时的面额，之后调整充值设置不影响已提交的订单。created 为假表示这是同一请求标识的重试。
  async function createOrder(userId: string, input: RechargeOrderCreate, notifyBase: string) {
    z.uuid().parse(userId);
    const value = rechargeOrderCreateSchema.parse(input);
    const { settings, billingUnit, revision } = await readStoredRecharge();
    if (!settings.enabled) fail("充值暂未开放，请联系管理员", 403);
    const option = settings.options.find(item => item.id === value.optionId);
    if (!option) fail("充值面额已调整，请刷新后重新选择", 409);
    if (!(await enabledMethods()).some(method => method.name === value.method && method.channel === value.channel)) fail("支付方式已调整，请刷新后重新选择", 409);
    const payment = await usablePayment(value.method);
    if (!payment.enabled) fail("支付方式已停用", 409);
    validatePaymentAmounts(payment.driver, [option]);
    // 站点地址可能来自反向代理或内网。能在本地判定的失败不应留下待核对的支付订单。
    const defaultUrl = `${notifyBase}/${payment.driver.name}`;
    let notifyUrl = defaultUrl;
    if (payment.driver.resolveNotifyUrl) {
      try { notifyUrl = z.url({ protocol: /^https?$/ }).parse(payment.driver.resolveNotifyUrl(payment.config, defaultUrl)); }
      catch { fail("支付通知地址无效，请联系管理员在支付方式中设置站点公网地址", 400); }
    }
    const scope = driverScope(payment.driver, payment.config);
    const db = await requireDatabase();
    await requireMember(userId);
    const now = Date.now();
    const order: RechargeOrderRecord = {
      id: value.requestId, paymentNo: randomBytes(16).toString("hex"), userId,
      payMicros: safeMicros(micros(option.pay)), creditMicros: safeMicros(micros(option.credit)), driver: value.method,
      nextCheckAt: null, checkToken: null, checkAttempts: 0, noticeId: null, startUntil: 0, startCipher: null,
      status: "pending", externalId: null, details: { optionId: option.id, unit: billingUnit.unit, paymentScope: scope, ...value.channel ? { channel: value.channel } : {} }, createdAt: now, updatedAt: now,
    };
    const same = (previous: RechargeOrderRecord) => previous.userId === userId && previous.driver === order.driver && channelOf(previous) === value.channel
      && previous.details.optionId === option.id && previous.payMicros === order.payMicros && previous.creditMicros === order.creditMicros;
    let previous = await db.getRechargeOrder(order.id);
    if (!previous) {
      const result = await billingWrite("payment", () => db.createRechargeOrder(order, payment.revision, revision, now - paymentWindow, pendingOrderLimit));
      if (result === "created") return { db, order, payment, notifyUrl, created: true };
      previous = await db.getRechargeOrder(order.id);
    }
    if (!previous || !same(previous)) fail("请求标识已被其他操作使用", 409);
    orderView(previous);
    assertOrderScope(previous, scope);
    return { db, order: previous, payment, notifyUrl, created: false };
  }
  return {
    name: "billing",
    access,
    /** 启动时调用：把本模块的表升级到最新；还没有数据源时什么都不做。 */
    async prepare() { await billingWrite("payment", recoverPayments); },
    reconcilePayments,
    assertNoReservations,
    async teamUsage(teamId: string, userId?: string) {
      z.uuid().parse(teamId);
      if (userId !== undefined) z.uuid().parse(userId);
      return (await requireDatabase()).teamUsage(teamId, userId);
    },
    // 有未完成的支付时仍需保留收款通知和查单入口。卸载不修改任何历史订单或流水。
    async beforeUnload() {
      await assertNoReservations();
      if (await (await getDatabase())?.hasUnreconciledPayments()) fail("仍有未核清的充值订单，请先查单并核实已关闭订单的渠道终态", 409);
    },
    read,
    // 后台任务记录：全部账号的按量计费请求，按时间倒序分页；搜索框填的是账号名，先向账号模块查出账号编号。
    async listCharges(input: BillingChargeList): Promise<BillingPage<BillingCharge>> {
      const value = billingChargeListSchema.parse(input);
      const db = await getDatabase();
      const result = db ? await db.listCharges({ ...value, ...value.search ? { userIds: await accounts.search(value.search) } : {} }) : { items: [], total: 0 };
      const names = await accounts.names(result.items.flatMap(item => item.payerUserId ? [item.userId, item.payerUserId] : [item.userId]));
      return {
        items: result.items.map(raw => {
          const record = storedRecord(raw);
          return {
            ...(record.payerUserId ? { payerUserId: record.payerUserId, payerName: names.get(record.payerUserId) } : {}),
            id: record.requestId, userId: record.userId, userName: names.get(record.userId) ?? "",
            label: typeof record.details.label === "string" ? record.details.label.slice(0, 128) : "",
            type: typeof record.details.type === "string" ? record.details.type.slice(0, 16) : "",
            status: record.status,
            // 与成员账目一致：reserved 是预占额，settled 是实扣额，released 是退回的预占额（库里实扣仍是 0）。
            amount: amount(record.status === "settled" ? record.amountMicros : record.reservedMicros),
            createdAt: record.createdAt,
          };
        }),
        total: result.total, page: value.page, pageSize: value.pageSize,
      };
    },
    readUnit,
    async saveUnit(input: BillingUnitSettings, expectedRevision: number) {
      const settings = billingUnitSchema.parse(input);
      const revision = rechargeRevisionSchema.parse(expectedRevision);
      const current = await readStoredRecharge();
      if (current.revision !== revision) fail("计费单位或充值设置已更新，请重新加载后再保存", 409);
      return (await writeRecharge(current.settings, revision, settings)).billingUnit;
    },
    readRecharge: readStoredRecharge,
    async saveRecharge(input: RechargeSettings, expectedRevision: number): Promise<RechargeSnapshot> {
      const settings = rechargeSettingsSchema.parse(input);
      const revision = rechargeRevisionSchema.parse(expectedRevision);
      const current = await readStoredRecharge();
      if (current.revision !== revision) fail("计费单位或充值设置已更新，请重新加载后再保存", 409);
      if (settings.enabled && !(await enabledMethods(settings.options)).length) fail("开放充值前请先在“支付方式”里启用一种支付方式", 400);
      const { configured, unit, unitsPerYuan } = current.billingUnit;
      return writeRecharge(settings, revision, configured ? { unit, unitsPerYuan } : undefined);
    },
    // 成员看到的充值入口：未开放时不下发面额、说明与支付方式，本人订单始终可见。
    async readRechargeOffer(userId: string): Promise<RechargeOffer> {
      z.uuid().parse(userId);
      const { settings } = await readStoredRecharge();
      const db = await getDatabase();
      const orders = db ? (await db.listRechargeOrders({ userIds: [userId], status: "all", page: 1, pageSize: 20 })).items : [];
      if (orders.some(order => order.userId !== userId)) fail("计费记录归属不一致，请联系管理员", 503);
      return {
        enabled: settings.enabled, options: settings.enabled ? settings.options : [], notice: settings.enabled ? settings.notice : "",
        methods: settings.enabled ? await enabledMethods() : [], orders: orders.map(order => orderView(order)),
      };
    },
    // 多实例共用发起租约与加密结果。同一个请求只展示已经持久化的付款方式，失败时保留原单核实。
    async startRecharge(userId: string, input: RechargeOrderCreate, context: { notifyBase: string; returnUrl: string; payer: { ip: string; userAgent: string } }): Promise<RechargeStart> {
      const { db, order, payment: source, notifyUrl, created } = await createOrder(userId, input, context.notifyBase);
      if (order.status !== "pending") return { order: orderView(order), payment: null };
      const purpose = "paymentStart:" + order.paymentNo;
      const expiresAt = order.createdAt + paymentWindow;
      // 成员重开付款页面也要先核对渠道，防止在付款与通知的间隙展示旧码。
      if (!created) {
        const checked = await reconcile(db, order);
        if (checked.status !== "pending") return { order: checked, payment: null };
        if (Date.now() >= expiresAt) fail("该订单已过付款期限，请先核对原订单", 409);
        if (order.startCipher) {
          const cached = paymentCreatedSchema.parse(await secretBox.open(order.startCipher, purpose));
          return showPayment(db, order, cached);
        }
      }
      const now = Date.now();
      if (now >= expiresAt) fail("该订单已过付款期限，请先核对原订单", 409);
      const until = await billingWrite("payment", () => db.claimPaymentStart(order.id, driverTimeout * 2));
      if (!until) return fail("支付正在发起或核对中，请稍后重试", 503);
      try {
        const { driver, config } = source;
        // 历史订单没有单位快照。只取标题所需的字符串，不影响支付驱动的其他订单字段。
        const unit = typeof order.details.unit === "string" ? order.details.unit : defaultBillingUnit.unit;
        const { reference, ...payment } = paymentCreatedSchema.parse(await within(() => driver.create(config, {
          no: order.paymentNo, amount: amount(order.payMicros), subject: `${amount(order.creditMicros)} ${unit}`, channel: channelOf(order),
          payer: { ip: context.payer.ip.slice(0, 64), userAgent: context.payer.userAgent.slice(0, 512) },
          notifyUrl, returnUrl: context.returnUrl, expiresAt,
        })));
        if (order.details.reference !== undefined && order.details.reference !== reference) throw new Error("支付服务订单号与首次下单不一致");
        const cipher = await secretBox.seal(payment, purpose);
        const saved = await billingWrite("payment", () => db.savePaymentStart(order, until, cipher, reference));
        if (!saved) return { order: orderView(await requireOrder(db, order.id)), payment: null };
        return showPayment(db, order, payment);
      } catch (cause) {
        console.error(`[支付] ${order.driver} 发起付款未确认（订单 ${order.id}）：${messageOf(cause)}`);
        return fail("支付发起结果尚未确认，请先查单或稍后重试", 502);
      }
    },
    async checkRechargeOrder(userId: string, orderId: string): Promise<RechargeOrder> {
      const db = await requireDatabase();
      const order = await requireOrder(db, orderId);
      if (order.userId !== z.uuid().parse(userId)) fail("充值订单不存在", 404);
      return reconcile(db, order);
    },
    async checkAdminRechargeOrder(orderId: string): Promise<RechargeOrder> {
      const db = await requireDatabase();
      const order = await requireOrder(db, orderId);
      if (!order.driver) fail("该历史订单没有支付驱动，无法向渠道查单", 409);
      return reconcile(db, order);
    },
    // 支付服务的通知：由驱动验签、解读，付款成功的核对后到账；返回驱动要求的回复。重复通知只到账一次。
    async handlePaymentNotice(driverName: string, notice: PaymentNotice): Promise<PaymentReply> {
      const { driver, config } = await usablePayment(driverName);
      let result: Awaited<ReturnType<PaymentDriver["notify"]>>;
      try { result = await within(() => driver.notify(config, notice)); }
      catch (cause) {
        console.warn(`[支付] ${driverName} 的通知没有通过验证：${messageOf(cause)}`);
        return fail("支付通知验证失败", 403);
      }
      const reply = paymentReplySchema.safeParse(result?.reply);
      const paid = result?.paid === undefined ? undefined : paymentPaidSchema.safeParse(result.paid);
      if (!reply.success || paid?.success === false) {
        console.error(`[支付] ${driverName} 给出的通知结果不合约定`);
        return fail("支付驱动给出的结果无效", 500);
      }
      if (paid?.data) {
        const db = await requireDatabase();
        const order = await db.getRechargeOrderByPaymentNo(paid.data.no);
        if (!order) fail("充值订单不存在", 404);
        checkPaid(order, driver, driverScope(driver, config), paid.data);
        // 只有事务已提交才答复渠道。这里不等待任何外部查单请求或事件观察者。
        const confirmed = await billingWrite("payment", () => db.queuePaymentNotice(order.id, paid.data!.externalId));
        if (confirmed === "terminal") console.warn("[支付] 渠道终结后收到付款通知，请核对渠道交易和退款记录", order.id);
        else if (confirmed) void notifyPayment("payment.callback", orderView(order));
      }
      return reply.data;
    },
    /** 后台“支付方式”：每个安装的驱动与它保存过的状态（不含密钥）。 */
    async readPayments(): Promise<PaymentEntry[]> {
      const [drivers, payments] = await Promise.all([options.paymentDrivers(), storedPayments()]);
      return Promise.all(drivers.map(async driver => {
        const stored = payments.get(driver.name);
        let summary = "";
        try { summary = stored ? driver.describe?.(stored.config) ?? "" : ""; } catch { /* 摘要只用于展示 */ }
        // 按保存的配置开放的付款渠道，后台订单表用它把渠道 id 显示成名称；读不出来时为空。
        let channels: PaymentChannel[] = [];
        try { channels = stored && driver.channels ? channelsOf(driver, await fullConfig(driver, stored)) : []; } catch { /* 只用于展示 */ }
        return { driver, enabled: stored?.enabled ?? false, revision: stored?.revision ?? 0, config: stored?.config ?? {}, secrets: stored?.secrets ?? [], summary, channels };
      }));
    },
    // 保存一种支付方式：带 config 时按驱动校验后保存（密钥加密），不带时只切换启用状态。启用前配置必须能用；充值开放时至少保留一种已启用的。
    async savePayment(input: PaymentSave): Promise<void> {
      const value = paymentSaveSchema.parse(input);
      const db = await requireDatabase();
      const driver = await findDriver(value.driver) ?? fail("找不到这个支付驱动", 404);
      const payments = await storedPayments();
      const previous = payments.get(value.driver);
      if ((previous?.revision ?? 0) !== value.expectedRevision) fail("支付方式已被更新，请重新加载后再保存", 409);
      let stored: StoredPayment = previous ? { config: previous.config, secrets: previous.secrets, secretCipher: previous.secretCipher } : { config: {}, secrets: [], secretCipher: "" };
      let merchantChanged = false;
      if (value.config) {
        const config = await checkedConfig(driver, value.config, previous);
        if (previous && (driver.transactionScope || driver.reconciliationFields?.length)) {
          merchantChanged = !!driver.reconciliationFields?.some(field => previous.config[field] !== config[field]);
          if (!merchantChanged && driver.transactionScope) {
            const current = await fullConfig(driver, previous).catch(() => undefined);
            merchantChanged = current ? driverScope(driver, current) !== driverScope(driver, config) : !driver.reconciliationFields?.length;
          }
        }
        const secretFields = paymentSecretFields(driver);
        const secrets = Object.fromEntries(Object.entries(config).filter(([field, item]) => secretFields.includes(field) && item !== undefined && item !== ""));
        stored = {
          config: Object.fromEntries(Object.entries(config).filter(([field]) => !secretFields.includes(field))), secrets: Object.keys(secrets),
          secretCipher: Object.keys(secrets).length ? await secretBox.seal(secrets, "payment") : "",
        };
      }
      // 启用前配置必须能用；声明了付款渠道的驱动至少要开放一个渠道，否则成员看不到这种支付方式。
      if (value.enabled) {
        if (driver.validateAmount) {
          const { settings } = await readStoredRecharge();
          if (settings.enabled) validatePaymentAmounts(driver, settings.options);
        }
        let config: Record<string, unknown>;
        try { config = await fullConfig(driver, stored); }
        catch (cause) { return fail(previous || value.config ? messageOf(cause) || "支付方式配置无效" : "请先填写这种支付方式的配置", 400); }
        if (driver.channels) {
          let count: number;
          try { count = channelsOf(driver, config).length; }
          catch (cause) { return fail(t`驱动给出的付款渠道不合约定：${messageOf(cause)}`, 400); }
          if (!count) fail("请至少开放一个付款渠道", 400);
        }
      }
      if (!value.enabled && previous?.enabled && (await readStoredRecharge()).settings.enabled
        && ![...payments.values()].some(item => item.enabled && item.name !== value.driver)) fail("充值开放时至少要保留一种支付方式，请先关闭充值再停用", 409);
      if (!await billingWrite("payment", () => db.writePayment(value.driver, { enabled: value.enabled, configuration: stored }, value.expectedRevision, Date.now(), merchantChanged))) {
        fail("支付方式已被更新，请重新加载后再保存", 409);
      }
    },
    // 测试连接：用填写的配置向支付服务查一笔不存在的订单，签名、密钥不对时驱动会报错。不保存。
    async testPayment(input: PaymentTest): Promise<{ status: "missing" | "unpaid" | "cancelled" }> {
      const value = paymentTestSchema.parse(input);
      const driver = await findDriver(value.driver) ?? fail("找不到这个支付驱动", 404);
      const config = await checkedConfig(driver, value.config, (await storedPayments()).get(value.driver));
      try {
        const { status } = await queryState(driver, config, { no: randomBytes(16).toString("hex") });
        if (status === "paid") throw new Error(translateMessage("未下单的测试订单被判定为已付款，请检查驱动的查单逻辑"));
        return { status };
      }
      catch (cause) { return fail(t`测试没有通过：${messageOf(cause)}`, 400); }
    },
    /** 卸载驱动前的检查：启用中的、还有待支付订单的不能卸载（那些订单还要靠它到账）。保存过的配置留着，重新安装后接着用。 */
    async assertPaymentRemovable(name: string) {
      if ((await storedPayments()).get(name)?.enabled) fail("这种支付方式正在使用，请先停用", 409);
      const db = await getDatabase();
      if (await db?.hasUnreconciledPayments(name)) fail("这种支付方式还有未核清的订单，请先查单再卸载", 409);
    },
    async listRechargeOrders(input: RechargeOrderList): Promise<BillingPage<RechargeOrder>> {
      const value = rechargeOrderListSchema.parse(input);
      const db = await getDatabase();
      const result = db ? await db.listRechargeOrders({ ...value, ...value.search ? { userIds: await accounts.search(value.search) } : {} }) : { items: [], total: 0 };
      const names = await accounts.names(result.items.map(order => order.userId));
      return { items: result.items.map(order => orderView(order, names.get(order.userId))), total: result.total, page: value.page, pageSize: value.pageSize };
    },
    // 后台关闭一笔待支付订单：还在付款有效期内的不能关（成员可能正在付）；过了有效期先向支付服务查单，已付款的直接到账而不关闭。
    // 关闭只改变订单状态，订单记录保留；已到账的订单不能关闭，关闭后支付服务再确认收款的照常到账。之前按发起地址对接的订单没有驱动，直接关闭。
    async closeRechargeOrder(orderId: string, actorId: string): Promise<RechargeOrder> {
      const actor = z.string().trim().min(1).max(64).parse(actorId);
      const db = await requireDatabase();
      const order = await requireOrder(db, orderId);
      if (order.status === "paid") fail("充值订单已到账，不能关闭", 409);
      if (order.status === "pending" && order.driver) {
        if (Date.now() < order.createdAt + paymentWindow + clockMargin) fail(t`订单还在付款有效期内（下单后 ${paymentWindow / 60000} 分钟），到期后才能关闭`, 409);
        const checked = await reconcile(db, order, actor);
        if (checked.status === "paid") fail("这笔订单已经付款，已自动到账", 409);
        return checked;
      }
      if (order.status === "pending" && !await db.closeRechargeOrder(order, actor, Date.now())) fail("充值订单状态已变化，请刷新后重试", 409);
      return orderView(await requireOrder(db, orderId));
    },
    // 生成一批兑换码：数据库只保存哈希与开头一组字符，完整兑换码只在这次返回里出现。
    async createRedeemCodes(input: RedeemCodeCreate, actorId: string): Promise<RedeemCodeBatch> {
      const value = redeemCodeCreateSchema.parse(input);
      const actor = z.uuid().parse(actorId);
      if (value.conversion) {
        const unit = await readUnit();
        if (!unit.configured || unit.revision !== value.conversion.expectedRevision) fail("兑换比例或充值设置已更新，请重新确认面额", 409);
        const credit = rechargeCredit(value.conversion.yuan, unit.unitsPerYuan);
        if (!credit || micros(credit) !== micros(value.amount)) fail("每张到账金额与兑换比例不符", 400);
      }
      const now = Date.now();
      if (value.expiresAt !== 0 && value.expiresAt <= now) fail("有效期必须晚于当前时间", 400);
      const amountMicros = safeMicros(micros(value.amount));
      const db = await requireDatabase();
      const codes = Array.from({ length: value.count }, () => Array.from(randomBytes(redeemLength), byte => redeemAlphabet[byte & 31]).join(""));
      await db.createRedeemCodes(codes.map(code => ({
        id: randomUUID(), codeHash: codeHash(code), hint: code.slice(0, redeemGroup), name: value.name, amountMicros,
        status: "unused" as const, expiresAt: value.expiresAt, usedBy: null, usedAt: 0, createdBy: actor, createdAt: now, updatedAt: now,
      })), value.conversion?.expectedRevision);
      return { codes: codes.map(code => code.match(new RegExp(`.{${redeemGroup}}`, "g"))!.join("-")) };
    },
    async listRedeemCodes(input: RedeemCodeList): Promise<BillingPage<RedeemCode>> {
      const value = redeemCodeListSchema.parse(input);
      const db = await getDatabase();
      const now = Date.now();
      const code = normalizeCode(value.search);
      // 搜索框可以填备注名称、列表里显示的开头一组字符，或完整的兑换码。
      const result = db ? await db.listRedeemCodes({ ...value, hint: code, codeHash: codeHash(code), now }) : { items: [], total: 0 };
      const names = await accounts.names(result.items.flatMap(item => item.usedBy ? [item.usedBy] : []));
      return { items: result.items.map(item => codeView(item, now, item.usedBy ? names.get(item.usedBy) : undefined)), total: result.total, page: value.page, pageSize: value.pageSize };
    },
    // 作废只改变状态，记录保留；已使用的兑换码不受影响。返回实际作废的数量。
    async disableRedeemCodes(ids: string[], actorId: string): Promise<{ disabled: number }> {
      const value = redeemCodeDisableSchema.parse({ ids });
      z.uuid().parse(actorId);
      const db = await requireDatabase();
      return { disabled: await db.disableRedeemCodes([...new Set(value.ids)], Date.now()) };
    },
    // 成员兑换：状态变更与到账在同一事务里完成；同一账号重复提交同一个码只返回已到账的结果（credited 为假，页面据此提示已兑换过）。
    async redeem(userId: string, input: string): Promise<RedeemReceipt> {
      z.uuid().parse(userId);
      const code = normalizeCode(redeemSchema.parse({ code: input }).code);
      if (code.length !== redeemLength || [...code].some(char => !redeemAlphabet.includes(char))) fail("兑换码无效", 404);
      const db = await requireDatabase();
      await requireMember(userId);
      const hash = codeHash(code);
      let record = await db.getRedeemCode(hash);
      if (!record) fail("兑换码无效", 404);
      let view = codeView(record, Date.now());
      let credited = false;
      if (view.status === "unused") {
        const requestHash = createHash("sha256").update(JSON.stringify({
          kind: "redeem", codeId: record.id, userId, amountMicros: record.amountMicros,
        })).digest("hex");
        const { id, name } = record;
        credited = await billingWrite("wallet", () => db.redeemCode(id, userId, { requestHash, ledgerDetails: { note: "", redeemCodeId: id, redeemName: name } }));
        record = await db.getRedeemCode(hash);
        if (!record) fail("兑换码无效", 404);
        view = codeView(record, Date.now());
      }
      if (view.status === "disabled") fail("兑换码已作废", 409);
      if (view.status === "expired") fail("兑换码已过期", 409);
      if (view.status !== "used" || record.usedBy !== userId) fail("兑换码已被使用", 409);
      return { amount: view.amount, credited };
    },
    /** 一批账号的钱包（后台“账户余额”列表的一页），按账号编号给出。 */
    async balances(userIds: string[]): Promise<Record<string, BillingWallet>> {
      const ids = balanceListSchema.parse({ userIds }).userIds;
      const db = await getDatabase();
      const wallets = new Map((db ? await db.getWallets(ids) : []).map(wallet => [wallet.userId, storedWallet(wallet)]));
      return Object.fromEntries(ids.map(id => [id, walletView(wallets.get(id))]));
    },
    // 后台总览里账务的数字：待支付订单、可用的兑换码，以及 since 之后的任务数与消耗。
    async overview(since: number): Promise<BillingOverview> {
      const start = overviewSchema.parse({ since }).since;
      const db = await getDatabase();
      if (!db) return { pendingOrders: 0, unusedCodes: 0, charges: 0, spent: "0" };
      const [pendingOrders, unusedCodes, charges] = await Promise.all([db.countPendingOrders(), db.countUnusedCodes(Date.now()), db.countCharges(start)]);
      return { pendingOrders, unusedCodes, charges: charges.charges, spent: amount(charges.spentMicros) };
    },
    async getCharge(requestId: string, userId: string): Promise<BillingChargeReceipt & { submissionId?: string }> {
      const record = await ownedRecord(await requireDatabase(), requestId, userId);
      const receipt = record.status === "reserved" ? { status: record.status, amount: amount(record.reservedMicros), capped: false } : settlement(record);
      // 提交编号仅供服务端按原任务恢复，不放入对外的账单和钱包快照。
      return { ...receipt, details: record.details, ...(record.payerUserId ? { payerUserId: record.payerUserId } : {}),
        ...(record.submissionId ? { submissionId: record.submissionId } : {}) };
    },
    async credit(input: BillingCredit): Promise<BillingSnapshot> {
      const value = billingCreditSchema.parse(input);
      const db = await requireDatabase();
      // 个人钱包只属于成员：管理员按不存在处理。已禁用的成员可以加（户主可能先充值再启用）。
      if ((await accounts.find(value.userId))?.role !== "user") fail("账号不存在", 404);
      const amountMicros = safeMicros(micros(value.amount));
      const note = value.note ?? "";
      const requestHash = createHash("sha256").update(JSON.stringify({
        kind: "credit", userId: value.userId, amountMicros, note,
      })).digest("hex");
      const result = await billingWrite("wallet", () => db.creditWallet({
        requestId: value.requestId, userId: value.userId, amountMicros,
        requestHash, details: { note }, createdAt: Date.now(),
      }));
      if (result === "duplicate") {
        const previous = await db.getBillingRecord(value.requestId);
        if (!previous || previous.teamId !== null || previous.kind !== "credit" || previous.userId !== value.userId || previous.requestHash !== requestHash) {
          fail("请求标识已被其他操作使用", 409);
        }
        storedRecord(previous);
      }
      return read(value.userId);
    },
    // 预占：按调用方算好的金额冻结余额。同一个请求标识只能预占一次；内容不同的重复提交一律拒绝。
    async reserve(input: ChargeReserve, verifyPayer?: (transaction: unknown) => Promise<PayerProof | void>) {
      const value = chargeReserveSchema.parse(input);
      const reservedMicros = safeMicros(micros(value.amount));
      const db = await requireDatabase();
      function reuse(previous: BillingRecord | undefined) {
        if (!previous || previous.kind !== "model" || previous.userId !== value.userId || previous.requestHash !== value.requestHash) {
          fail("请求标识已被其他操作使用", 409);
        }
        storedRecord(previous);
        if (!value.recoverExisting || previous.status !== "reserved") fail("请求已处理，请勿重复提交", 409);
        if (previous.reservedMicros !== reservedMicros || !sameContent(previous.details, value.details)) fail("计费请求与原预占记录不一致", 409);
        return { id: previous.requestId, amount: amount(previous.reservedMicros), reused: true };
      }
      // 恢复预占使用原流水中的付款人，新请求在事务中核对当前团队关系。
      if (value.recoverExisting) {
        const previous = await db.getBillingRecord(value.requestId);
        if (previous) return reuse(previous);
      }
      await requireMember(value.userId);
      const result = await billingWrite("wallet", () => db.reserveWallet({
        requestId: value.requestId, userId: value.userId, reservedMicros,
        requestHash: value.requestHash, details: value.details, createdAt: Date.now(),
      }, async transaction => {
        const proof = await verifyPayer?.(transaction);
        if (proof && proof.userId !== value.userId) fail("项目归属已变化", 409);
        const resolved = await options.resolveSponsor?.(value.userId, transaction);
        if (resolved === undefined) return;
        const sponsor = sponsorSchema.parse(resolved);
        if (sponsor.payerUserId === value.userId) return;
        const captain = await accounts.find(sponsor.payerUserId, transaction);
        if (!captain || captain.role !== "user" || captain.disabled) fail("队长账号不可用，请联系队长", 403);
        return sponsor;
      }));
      if (result === "limitExceeded") fail("本次预占将超过你的团队累计限额，请联系队长调整额度", 402, "BILLING_INSUFFICIENT_BALANCE");
      if (result === "insufficientSponsor") fail("队长可用余额不足，请联系队长充值", 402, "BILLING_INSUFFICIENT_BALANCE");
      if (result === "insufficient") {
        // 开放了自助充值时指向钱包；没开放（或充值配置读不出来）时才让成员联系管理员。
        // 错误码 BILLING_INSUFFICIENT_BALANCE 标明这是本站账务自己的提示，可以原样给成员看；上游返回的 402 不带这个码。
        const selfService = await readStoredRecharge().then(stored => stored.settings.enabled, () => false);
        fail(selfService ? "余额不足，请在“设置 → 我的账号”的钱包里充值" : "余额不足，请联系管理员充值", 402, "BILLING_INSUFFICIENT_BALANCE");
      }
      if (result === "duplicate") return reuse(await db.getBillingRecord(value.requestId));
      return { id: value.requestId, amount: value.amount, reused: false };
    },
    // 结算：按调用方算出的实际金额扣费并解除预占；实际金额超过预占时封顶到预占额，差额由平台承担。
    async settle(requestId: string, userId: string, input: ChargeSettle, submissionId?: string): Promise<BillingSettlement> {
      const db = await requireDatabase();
      let record = await ownedRecord(db, requestId, userId);
      if (record.status !== "reserved") return settlement(record);
      const value = chargeSettleSchema.parse(input);
      const actual = micros(value.amount);
      const held = BigInt(record.reservedMicros);
      const capped = actual > held;
      const charged = capped ? held : actual;
      const recordedUsage: Record<string, unknown> = { ...value.usage, capped, calculatedAmount: value.amount };
      if (await billingWrite("wallet", () => db.settleWallet(requestId, userId, safeMicros(charged), recordedUsage, Date.now(), submissionId))) {
        return { amount: amount(charged), capped, status: "settled" };
      }
      record = await ownedRecord(db, requestId, userId);
      if (record.status === "reserved") fail("计费状态发生冲突，请联系管理员", 409);
      return settlement(record);
    },
    async release(requestId: string, userId: string, metadata?: BillingReleaseMetadata, submissionId?: string) {
      const audit = metadata === undefined ? undefined : releaseMetadataSchema.parse(metadata);
      if (audit) {
        const actor = await accounts.find(z.uuid().parse(audit.actorId));
        if (!actor || actor.disabled || actor.role !== "admin") fail("仅平台管理员可手动释放预占", 403);
      }
      const db = await requireDatabase();
      const record = await ownedRecord(db, requestId, userId);
      if (record.status !== "reserved") return;
      if (await billingWrite("wallet", () => db.releaseWallet(requestId, userId, Date.now(), audit
        ? { releasedBy: audit.actorId, releaseReason: audit.reason } : undefined, submissionId))) return;
      if ((await ownedRecord(db, requestId, userId)).status === "reserved") fail("计费状态发生冲突，请联系管理员", 409);
    },
  };
}
