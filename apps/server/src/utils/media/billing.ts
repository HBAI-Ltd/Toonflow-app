import { createHash, createHmac, randomBytes } from "node:crypto";
import { z } from "zod";
import { getQuoteTotal, type ProviderBalance, type ProviderPrice, type ProviderPriceRequest } from "@toonflow/providers";
import conf from "@/utils/conf";
import { getMediaProvider, loadMediaProviderSource } from "@/utils/media/provider";
import * as pageEvents from "@/utils/pageEvents";

type RuntimeProvider = Awaited<ReturnType<typeof loadMediaProviderSource>>;
type BalanceSnapshot = { accountId: string; balance: ProviderBalance | null; revision: number };
type Account = BalanceSnapshot & {
  provider?: RuntimeProvider;
  epoch: number;
  refreshRequested: boolean;
  pending?: Promise<void>;
  connections: Set<pageEvents.PageStream>;
};

const unitSchema = z.string().trim().min(1).max(64);
const amountSchema = z.number().nonnegative().max(Number.MAX_SAFE_INTEGER);

const legacyPriceSchema = z.object({ amount: z.number().finite().nonnegative(), unit: unitSchema });
const priceSchema = z.object({
  price: z.string().trim().min(1), tips: z.string(), totalAmount: amountSchema.optional(),
  amount: z.unknown().optional(), unit: z.unknown().optional(),
}).transform(({ price, tips, totalAmount, amount, unit }) => {
  if (totalAmount !== undefined) return { price, tips, totalAmount };
  const legacy = amount === undefined ? undefined : legacyPriceSchema.safeParse({ amount, unit });
  const total = legacy?.success ? getQuoteTotal(legacy.data.amount, [price, tips, legacy.data.unit].join(" ")) : getQuoteTotal(price, tips);
  return { price, tips, totalAmount: total };
}).or(legacyPriceSchema.transform(({ amount, unit }) => ({
  price: `${amount} ${unit}`, tips: "以实际扣费为准", totalAmount: getQuoteTotal(amount, unit),
})));
const balanceSchema = z.object({
  balance: z.number().finite(), unit: unitSchema,
  keyBalance: z.number().finite().nullable().optional(),
  totalConsumption: z.number().finite().optional(), totalRecharge: z.number().finite().optional(),
});
// ACT: 单进程内存余额快照；生成结束后向供应商刷新，多进程部署时需共享刷新状态。
const accounts = new Map<string, Account>();
const prices = new Map<string, { expires: number; value: Promise<ProviderPrice | null> }>();
const accountSecret = randomBytes(32);

function accountId(provider: RuntimeProvider) {
  const data = JSON.stringify({ id: provider.id, config: provider.config,
    sourceRevision: provider.id === "toonflow" ? provider.sourceRevision : undefined }, (_key, value) => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right))) : value);
  return createHmac("sha256", accountSecret).update(data).digest("hex");
}

function queryContext(provider: RuntimeProvider, timeout: number) {
  const signal = AbortSignal.timeout(timeout);
  const fetchRequest = provider.queryFetch;
  let requests = 0;
  let status: number | undefined;
  const fetchQuery = async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    requests++;
    const requestSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const response = await fetchRequest(input, { ...init, signal: requestSignal ? AbortSignal.any([signal, requestSignal]) : signal });
    status = response.status;
    return response;
  };
  const context = { ...provider, signal, tool: { ...provider.tool, fetch: Object.assign(fetchQuery, { preconnect: fetchRequest.preconnect }) as typeof fetch } };
  return {
    context,
    // 供应商可能只抛普通 Error。仅在单次请求时用实际响应补回鉴权状态，避免把重试前的 401 归到后续错误上。
    unauthorized: () => requests === 1 && status === 401 && !signal.aborted,
  };
}

async function waitForQuery<T>(query: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return query;
  let abort: (() => void) | undefined;
  try {
    return await Promise.race([query, new Promise<never>((_resolve, reject) => {
      abort = () => reject(signal.reason);
      if (signal.aborted) abort();
      else signal.addEventListener("abort", abort, { once: true });
    })]);
  } finally {
    if (abort) signal.removeEventListener("abort", abort);
  }
}

function snapshot(account: Account): BalanceSnapshot {
  return { accountId: account.accountId, balance: account.balance ? { ...account.balance } : null, revision: account.revision };
}

function publish(account: Account) {
  account.revision++;
  for (const stream of account.connections) stream.send("balance", snapshot(account));
}

async function refresh(account: Account): Promise<void> {
  const provider = account.provider;
  if (!provider?.getBalance) return;
  if (account.pending) return account.pending;
  const epoch = account.epoch;
  account.refreshRequested = false;
  account.pending = (async () => {
    let balance: ProviderBalance;
    const { context, unauthorized } = queryContext(provider, 20000);
    try {
      balance = balanceSchema.parse(await waitForQuery(Promise.resolve().then(() => provider.getBalance!.call(context)), context.signal));
    } catch (error) {
      const failure = new Error(provider.tool.errorMessage(error) || "余额查询失败");
      if (unauthorized() || (error as { status?: unknown } | null)?.status === 401) {
        throw Object.assign(failure, { status: 401 });
      }
      throw failure;
    }
    if (epoch !== account.epoch) {
      account.refreshRequested = true;
      return;
    }
    account.balance = balance;
    publish(account);
  })();
  try { await account.pending; }
  finally {
    account.pending = undefined;
    if (account.refreshRequested) void refresh(account).catch(() => {});
  }
}

function getAccount(provider: RuntimeProvider) {
  const id = accountId(provider);
  let account = accounts.get(id);
  if (!account) {
    account = { accountId: id, balance: null, revision: 0, epoch: 0, refreshRequested: false, connections: new Set() };
    accounts.set(id, account);
  }
  return account;
}

export async function getProviderBalance(providerId: string, apiKey?: string): Promise<BalanceSnapshot> {
  const { source } = await getMediaProvider(providerId);
  const configs = conf.get("settings", {}).mediaProviderConfigs as Record<string, Record<string, unknown>> | undefined;
  const provider = await loadMediaProviderSource(source, { ...configs?.[providerId], ...(apiKey === undefined ? {} : { apiKey }) });
  const account = getAccount(provider);
  if (account.provider && account.provider.sourceRevision !== provider.sourceRevision) account.epoch++;
  account.provider = provider;
  await refresh(account);
  return snapshot(account);
}

export async function getProviderPrice(provider: RuntimeProvider, request: ProviderPriceRequest, fresh = false): Promise<ProviderPrice | null> {
  if (!provider.getPrice) return null;
  const now = Date.now();
  for (const [key, cached] of prices) if (cached.expires <= now) prices.delete(key);
  const key = createHash("sha256").update(accountId(provider)).update(provider.sourceRevision).update(JSON.stringify(request)).digest("hex");
  const cached = prices.get(key);
  if (cached && !fresh) return cached.value;
  // ACT: 报价缓存仅保留哈希与结果，最多 500 项 / 30 秒；不缓存媒体内容。
  if (prices.size >= 500) prices.delete(prices.keys().next().value!);
  const entry = { expires: now + 30000, value: Promise.resolve<ProviderPrice | null>(null) };
  entry.value = (async () => {
    try {
      // 中转平台的估价偶发 6~8 秒，8 秒会把正常请求判成超时；放宽到 15 秒，仍受浏览器请求生命周期约束。
      const { context } = queryContext(provider, 15000);
      const price = await waitForQuery(Promise.resolve().then(() => provider.getPrice!.call(context, request)), context.signal);
      return price === null ? null : priceSchema.parse(price);
    } catch (error) {
      // ACT: 上游未部署估价或暂时失败时短缓存错误，调用方可显示失败，生成单独降级。
      entry.expires = Date.now() + 5000;
      throw new Error(provider.tool.errorMessage(error) || "价格查询失败");
    }
  })();
  prices.set(key, entry);
  return entry.value;
}

export function beginGeneration(provider: RuntimeProvider) {
  const account = getAccount(provider);
  account.provider = provider;
  account.epoch++;
  let finished = false;
  return () => {
    if (finished) return;
    finished = true;
    account.epoch++;
    account.refreshRequested = true;
    void refresh(account).catch(() => {});
  };
}

// 页面订阅的余额账户，按页面事件流编号记录；每次订阅整体替换，事件流断开时退订。
const balanceSubscriptions = new Map<string, Account[]>();

export function subscribeBalances(streamId: string, ids: string[]) {
  const stream = pageEvents.get(streamId);
  const subscribed = [...new Set(ids)].map(id => {
    const account = accounts.get(id);
    if (!account) throw Object.assign(new Error("余额账户已失效，请刷新余额"), { status: 404 });
    return account;
  });
  const previous = balanceSubscriptions.get(streamId);
  for (const account of previous ?? []) account.connections.delete(stream);
  if (!previous) stream.onClose(() => {
    for (const account of balanceSubscriptions.get(streamId) ?? []) account.connections.delete(stream);
    balanceSubscriptions.delete(streamId);
  });
  balanceSubscriptions.set(streamId, subscribed);
  for (const account of subscribed) {
    account.connections.add(stream);
    stream.send("balance", snapshot(account));
  }
}
