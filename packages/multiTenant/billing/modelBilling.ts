import { z } from "zod";
import { billingUnit } from "./config";
import { openBillingStore } from "./tables";
import { calculateModelPrice, resolveModelPrice } from "./pricing";
import { activeModelPrice, formatModelPrice, modelPriceSchema, productTypeSchema, savePriceSchema } from "./priceConfig";
import type { ModelUsage, PricePlan, Product, ProductPrice, SavePrice } from "./priceConfig";
import type { BillingService, PayerProof } from "./index";
import type { BillingSettlement } from "./config";

type Route = Pick<Product, "id" | "type">;
type ModelRequest = {
  userId: string; requestId: string; requestHash: string; recoverExisting?: boolean;
  verifyPayer?: (transaction: unknown) => Promise<PayerProof | void>;
  route: Route & { label: string }; revision: number; terms: unknown; payload: unknown; usage: ModelUsage;
};
type Outcome = { kind: "usage"; usage: ModelUsage } | { kind: "notSubmitted" | "unknown" }
  | { kind: "rejected" | "failed" | "cancelled"; delivered: boolean };
type Settlement = BillingSettlement | { status: "held" };
const chargeDetailsSchema = z.strictObject({
  routeId: z.uuid(), label: z.string().trim().min(1).max(128), type: productTypeSchema,
  revision: z.number().int().positive().max(2147483647), salePrice: modelPriceSchema,
});

function fail(message: string, status: number): never { throw Object.assign(new Error(message), { status }); }

// 模型只提供可信的路由编号、请求和用量。定价、迁移、预占和结算都在账务中，不导入模型包。
export function createModelBilling(dataDirectory: string, wallet: BillingService, options: {
  translate(text: string, values?: Record<string, unknown>): string;
  products(): Promise<Product[]>;
  legacyPrices(): Promise<(Route & { price: unknown })[]>;
}) {
  async function database() { return await openBillingStore(dataDirectory) ?? fail("账务数据源不可用", 503); }
  async function prices(routes: Route[]): Promise<Map<string, { price: PricePlan; revision: number }>> {
    if (!routes.length) return new Map();
    const db = await database();
    const requested = new Map(routes.map(route => [route.id, route.type]));
    const ids = [...requested.keys()];
    const read = async () => new Map((await db.listModelPrices(ids))
      .filter(row => requested.get(row.routeId) === row.type)
      .map(row => {
        const { price } = savePriceSchema.parse({ routeId: row.routeId, type: row.type, price: row.price, expectedRevision: 0 });
        return [row.routeId, { price, revision: row.revision }];
      }));
    const stored = await read();
    if (stored.size === requested.size) return stored;
    // 旧配置的价格只迁入一次。即使两个实例同时迁移，插入冲突也不会覆盖管理员的新价格。
    let migrated = false;
    for (const item of await options.legacyPrices()) {
      if (stored.has(item.id) || requested.get(item.id) !== item.type) continue;
      const { price } = savePriceSchema.parse({ routeId: item.id, type: item.type, price: item.price, expectedRevision: 0 });
      await db.writeModelPrice(item.id, item.type, price, 0);
      migrated = true;
    }
    return migrated ? read() : stored;
  }

  return {
    assertNoReservations: wallet.assertNoReservations,
    getCharge: wallet.getCharge,
    async list(): Promise<ProductPrice[]> {
      const products = await options.products();
      const current = await prices(products);
      return products.map(product => ({ ...product, ...(current.get(product.id) ?? { revision: 0 }) }));
    },
    async save(input: SavePrice) {
      const value = savePriceSchema.parse(input);
      const route = (await options.products()).find(item => item.id === value.routeId && item.type === value.type);
      if (!route) fail("模型路由已变更，请刷新后再设置售价", 409);
      await prices([route]);
      const db = await database();
      if (!await db.writeModelPrice(route.id, route.type, value.price, value.expectedRevision)) fail("售价已变更，请刷新后重试", 409);
      return { ...route, price: value.price, revision: value.expectedRevision + 1 };
    },
    async terms(routes: Route[]) {
      const stored = await prices(routes);
      // 目录、报价和执行快照只传本次生效的价目，跨时段结算和恢复时不再选价。
      const now = Date.now();
      return new Map([...stored].map(([id, { price }]) => {
        const value = activeModelPrice(price, now);
        const label = formatModelPrice(value, options.translate, billingUnit);
        return [id, { value, label: price.mode === "scheduled" ? `${options.translate("分时计价")} · ${label}` : label }];
      }));
    },
    quote(terms: unknown, usage: ModelUsage, payload: unknown, phase: "reserve" | "settle") {
      const amount = calculateModelPrice(resolveModelPrice(modelPriceSchema.parse(terms), payload, usage), usage, phase);
      return amount && { ...amount, unit: billingUnit };
    },
    async before(input: ModelRequest) {
      const salePrice = resolveModelPrice(modelPriceSchema.parse(input.terms), input.payload, input.usage);
      const reserved = calculateModelPrice(salePrice, input.usage, "reserve");
      if (!reserved) fail("无法确定本次请求的计费用量", 400);
      const details = chargeDetailsSchema.parse({ routeId: input.route.id, label: input.route.label, type: input.route.type, revision: input.revision, salePrice });
      // 付款方只接受宿主传入的服务端字段，供应商参数和客户端请求体不能指定钱包。
      return wallet.reserve({ userId: input.userId, requestId: input.requestId, requestHash: input.requestHash, amount: reserved.amount,
        details: JSON.parse(JSON.stringify(details)), recoverExisting: input.recoverExisting }, input.verifyPayer);
    },
    async claimSubmission(chargeId: string, userId: string, previous?: string) {
      return (await database()).claimSubmission(chargeId, userId, previous);
    },
    async after(chargeId: string, userId: string, evidence: Outcome, missingOkay = false, submissionId?: string): Promise<Settlement | undefined> {
      const canRelease = evidence.kind === "notSubmitted" || (evidence.kind === "rejected" || evidence.kind === "failed") && !evidence.delivered;
      try {
        const current = await wallet.getCharge(chargeId, userId);
        // 迟到的取消或残缺用量不能改变已经确认的实扣金额和封顶标记。
        if (current.status !== "reserved") return { amount: current.amount, status: current.status, capped: current.capped };
        if (evidence.kind === "usage") {
          const details = chargeDetailsSchema.safeParse(current.details);
          if (!details.success) fail("计费记录无效，请联系管理员", 503);
          const actual = calculateModelPrice(details.data.salePrice, evidence.usage, "settle");
          if (!actual) fail("无法确定本次请求的实际计费用量", 400);
          return wallet.settle(chargeId, userId, { amount: actual.amount, usage: evidence.usage }, submissionId);
        }
        if (!canRelease) return { status: "held" };
        await wallet.release(chargeId, userId, undefined, submissionId);
        const terminal = await wallet.getCharge(chargeId, userId);
        return terminal.status === "reserved" ? { status: "held" } : { amount: terminal.amount, status: terminal.status, capped: terminal.capped };
      } catch (cause) {
        if (canRelease && missingOkay && (cause as { status?: number } | null)?.status === 404) return undefined;
        throw cause;
      }
    },
  };
}
