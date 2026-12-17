import { z } from "zod";

export const modelAmountSchema = z.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,6})?$/).pipe(z.string()
  .refine(value => BigInt(value.split(".")[0]!) < 1000000000n
    || BigInt(value.split(".")[0]!) === 1000000000n && /^0*$/.test(value.split(".")[1] ?? ""), "模型价格不能超过 1000000000"));

const tokenRates = { input: modelAmountSchema, output: modelAmountSchema, cacheRead: modelAmountSchema, cacheWrite: modelAmountSchema };
// 规则匹配可用的请求参数：分辨率、比例、尺寸、时长、是否生成音频，以及供应商自定义参数（other.字段名）。
export const priceRuleFieldSchema = z.string().regex(/^(?:resolution|ratio|size|duration|generateAudio|other\.[a-zA-Z][a-zA-Z0-9]{0,63})$/);
const ruleScalarSchema = z.union([z.string().max(128), z.number().finite(), z.boolean()]);
export const priceRuleConditionSchema = z.strictObject({
  field: priceRuleFieldSchema,
  op: z.enum(["eq", "neq", "gt", "gte", "lt", "lte", "in"]),
  value: z.union([ruleScalarSchema, z.array(ruleScalarSchema).min(1).max(50)]),
});

// 价格以 Credits 计，不分币种。计价方式参考 TF-Router：按量（每百万 Token）、阶梯（按本次输入 Token 数分档）、按次、按秒、规则匹配（按请求参数选价）。
export const modelPriceSchema = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("perMillionTokens"), ...tokenRates }),
  z.strictObject({
    mode: z.literal("tieredTokens"),
    // 每档的 upTo 是输入 Token 上限（含缓存读写），最后一档不设上限。
    tiers: z.array(z.strictObject({ upTo: z.number().int().min(1).max(100000000).nullable(), ...tokenRates })).min(2).max(10)
      .refine(tiers => tiers.every((tier, index) => index === tiers.length - 1 ? tier.upTo === null
        : tier.upTo !== null && (index === 0 || tier.upTo > tiers[index - 1]!.upTo!)), "阶梯须按输入 Token 上限从小到大排列，最后一档不设上限"),
  }),
  z.strictObject({ mode: z.literal("perRequest"), amount: modelAmountSchema }),
  z.strictObject({ mode: z.literal("perSecond"), amount: modelAmountSchema }),
  z.strictObject({
    mode: z.literal("rule"),
    // 从上到下取第一条全部条件都满足的方案；都不满足时用 fallback，没有 fallback 就拒绝请求。
    unit: z.enum(["perRequest", "perSecond"]),
    plans: z.array(z.strictObject({ conditions: z.array(priceRuleConditionSchema).max(10), amount: modelAmountSchema })).min(1).max(30),
    fallback: modelAmountSchema.nullable(),
  }),
]);

export type ModelPrice = z.infer<typeof modelPriceSchema>;
export type PriceRuleCondition = z.infer<typeof priceRuleConditionSchema>;

export const maxPricePeriods = 24;
const priceTime = z.iso.time({ precision: -1, abort: true, error: "请填写完整的开始和结束时间" });
const pricePeriodSchema = z.strictObject({ start: priceTime, end: priceTime, price: modelPriceSchema })
  .refine(period => period.start !== period.end, { abort: true, error: "开始和结束时间不能相同" });
export type PricePeriod = z.infer<typeof pricePeriodSchema>;

// HH:mm 固定为两位小时和分钟。开始时刻生效，结束时刻交给下一段，结束早于开始表示跨午夜。
function inPeriod({ start, end }: PricePeriod, time: string) {
  return start < end ? start <= time && time < end : start <= time || time < end;
}

const pricePlanSchema = z.discriminatedUnion("mode", [
  ...modelPriceSchema.options,
  z.strictObject({
    mode: z.literal("scheduled"),
    defaultPrice: modelPriceSchema,
    periods: z.array(pricePeriodSchema).min(1).max(maxPricePeriods).superRefine((periods, context) => {
      // ACT: 每天最多 24 段，逐对检查两个起点，跨午夜也按同一规则判断。
      for (let index = 1; index < Math.min(periods.length, maxPricePeriods); index++) {
        const period = periods[index]!;
        if (periods.slice(0, index).some(other => inPeriod(other, period.start) || inPeriod(period, other.start))) {
          context.addIssue({ code: "custom", path: [index], message: "计价时段不能重叠" });
          return;
        }
      }
    }),
  }),
]);
export type PricePlan = z.infer<typeof pricePlanSchema>;

const priceClock = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Shanghai", hourCycle: "h23", hour: "2-digit", minute: "2-digit" });
export function activeModelPrice(plan: PricePlan, now: number): ModelPrice {
  if (plan.mode !== "scheduled") return plan;
  const time = priceClock.format(now);
  return plan.periods.find(period => inPeriod(period, time))?.price ?? plan.defaultPrice;
}

export const productTypeSchema = z.enum(["text", "image", "video", "audio"]);
export type ProductType = z.infer<typeof productTypeSchema>;
function supportsPrice(type: ProductType, price: ModelPrice) {
  if (type === "text") return price.mode === "perMillionTokens" || price.mode === "tieredTokens";
  if (price.mode === "rule") return price.unit === "perRequest" || type === "video";
  return price.mode === "perRequest" || type === "video" && price.mode === "perSecond";
}
export const savePriceSchema = z.strictObject({
  routeId: z.uuid(), type: productTypeSchema, price: pricePlanSchema, expectedRevision: z.number().int().min(0).max(2147483646),
}).refine(({ type, price }) => price.mode === "scheduled"
  ? supportsPrice(type, price.defaultPrice) && price.periods.every(period => supportsPrice(type, period.price))
  : supportsPrice(type, price), "所选计价方式不适用于该模型类型");
export type SavePrice = z.infer<typeof savePriceSchema>;
export type Product = { id: string; type: ProductType; label: string; publicId: string; enabled: boolean };
export type ProductPrice = Product & { revision: number; price?: PricePlan };
export type ModelUsage = { input?: number; output?: number; cacheRead?: number; cacheWrite?: number; requests?: number; seconds?: number };

export function formatModelPrice(price: ModelPrice, translate: (value: string, values?: Record<string, unknown>) => string, priceUnit: string) {
  if (price.mode === "perMillionTokens") return `${translate("输入")} ${price.input} / ${translate("输出")} ${price.output} ${priceUnit}/1M Token`;
  // 阶梯允许降价，首档不一定是最低价。
  if (price.mode === "tieredTokens") return `${translate("首档")} ${translate("输入")} ${price.tiers[0]!.input} / ${translate("输出")} ${price.tiers[0]!.output} ${priceUnit}/1M Token`;
  if (price.mode === "rule") {
    const lowest = [...price.plans.map(plan => plan.amount), ...price.fallback === null ? [] : [price.fallback]].sort((left, right) => Number(left) - Number(right))[0]!;
    return translate("{0} {1}/{2} 起", { 0: lowest, 1: priceUnit, 2: translate(price.unit === "perRequest" ? "次" : "秒") });
  }
  return `${price.amount} ${priceUnit}/${translate(price.mode === "perRequest" ? "次" : "秒")}`;
}
