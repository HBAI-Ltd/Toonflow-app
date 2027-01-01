import { z } from "zod";

export const modelAmountSchema = z.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,6})?$/).pipe(z.string()
  .refine(value => BigInt(value.split(".")[0]!) < 1000000000n
    || BigInt(value.split(".")[0]!) === 1000000000n && /^0*$/.test(value.split(".")[1] ?? ""), "模型价格不能超过 1000000000"));

const tokenRates = { input: modelAmountSchema, output: modelAmountSchema, cacheRead: modelAmountSchema, cacheWrite: modelAmountSchema };
// 视频请求最多携带 64 张参考图以及各一张首帧、尾帧。图片数只从实际请求推导。
export const maxVideoImages = 66;
export const priceRuleFieldSchema = z.string().regex(/^(?:resolution|ratio|size|duration|imageCount|generateAudio|other\.[a-zA-Z][a-zA-Z0-9]{0,63})$/);
const ruleScalarSchema = z.union([z.string().max(128), z.number().finite(), z.boolean()]);
export const priceRuleConditionSchema = z.strictObject({
  field: priceRuleFieldSchema,
  op: z.enum(["eq", "neq", "gt", "gte", "lt", "lte", "in"]),
  value: z.union([ruleScalarSchema, z.array(ruleScalarSchema).min(1).max(50)]),
});

// 价格以站点单位计。按量（每百万 Token）、阶梯（按本次输入 Token 数分档）、按次、按秒或按请求参数匹配。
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
  // 音频在交付前没有可信时长，单独冻结每次预占额。视频按请求时长预占。
  z.strictObject({ mode: z.literal("perSecond"), amount: modelAmountSchema, reservation: modelAmountSchema.optional() })
    .refine(({ amount, reservation }) => reservation === undefined || (Number(amount) === 0) === (Number(reservation) === 0),
      { path: ["reservation"], message: "按秒收费时请设置大于零的单次上限，免费时上限也应为零。" }),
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
const everyDay = [1, 2, 3, 4, 5, 6, 7];
const priceTime = z.iso.time({ precision: -1, abort: true, error: "请填写完整的开始和结束时间" });
const priceWeekdays = z.array(z.int().min(1).max(7)).min(1).max(7)
  .refine(days => new Set(days).size === days.length, "计价日期不能重复");
const pricePeriodSchema = z.strictObject({ weekdays: priceWeekdays.optional(), start: priceTime, end: priceTime, price: modelPriceSchema })
  .refine(period => period.start !== period.end, { abort: true, error: "开始和结束时间不能相同" });
export type PricePeriod = z.infer<typeof pricePeriodSchema>;

// 星期按北京时间的起始日计算。跨午夜后到结束前仍检查前一天，周一的前一天是周日。
function inPeriod({ weekdays = everyDay, start, end }: PricePeriod, day: number, time: string) {
  if (start < end) return weekdays.includes(day) && start <= time && time < end;
  return weekdays.includes(day) && start <= time || weekdays.includes(day === 1 ? 7 : day - 1) && time < end;
}

function startsDuring(period: PricePeriod, other: PricePeriod) {
  const day = (period.weekdays ?? everyDay).find(day => inPeriod(other, day, period.start));
  if (day) return { day, overnight: other.start > other.end && period.start < other.end };
}

export function pricePeriodConflict(period: PricePeriod, other: PricePeriod) {
  if (!period.start || !period.end || period.start === period.end || !other.start || !other.end || other.start === other.end) return;
  return startsDuring(period, other) ?? startsDuring(other, period);
}

const pricePlanSchema = z.discriminatedUnion("mode", [
  ...modelPriceSchema.options,
  z.strictObject({
    mode: z.literal("scheduled"),
    defaultPrice: modelPriceSchema,
    periods: z.array(pricePeriodSchema).min(1).max(maxPricePeriods).superRefine((periods, context) => {
      // 最多 24 条时段规则，逐对检查双方的起点，结束时刻允许紧接下一段。
      for (let index = 1; index < Math.min(periods.length, maxPricePeriods); index++) {
        const period = periods[index]!;
        if (periods.slice(0, index).some(other => pricePeriodConflict(period, other))) {
          context.addIssue({ code: "custom", path: [index], message: "计价时段不能重叠" });
          return;
        }
      }
    }),
  }),
]);
export type PricePlan = z.infer<typeof pricePlanSchema>;

const priceClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "numeric", day: "numeric", hourCycle: "h23", hour: "2-digit", minute: "2-digit",
});
export function activeModelPrice(plan: PricePlan, now: number): ModelPrice {
  if (plan.mode !== "scheduled") return plan;
  const { year, month, day, hour, minute } = Object.fromEntries(priceClock.formatToParts(now).map(part => [part.type, part.value]));
  const weekday = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))).getUTCDay() || 7;
  return modelPriceAt(plan, weekday, `${hour}:${minute}`);
}

export function modelPriceAt(plan: PricePlan, weekday: number, time: string): ModelPrice {
  if (plan.mode !== "scheduled") return plan;
  return plan.periods.find(period => inPeriod(period, weekday, time))?.price ?? plan.defaultPrice;
}

export const productTypeSchema = z.enum(["text", "image", "video", "audio"]);
export type ProductType = z.infer<typeof productTypeSchema>;
function supportsPrice(type: ProductType, price: ModelPrice) {
  if (type === "text") return price.mode === "perMillionTokens" || price.mode === "tieredTokens";
  if (price.mode === "rule") return type === "video" || price.unit === "perRequest"
    && !price.plans.some(plan => plan.conditions.some(condition => condition.field === "imageCount"));
  if (price.mode === "perSecond") return price.reservation === undefined ? type === "video" : type === "audio";
  return price.mode === "perRequest";
}
export const storedPriceSchema = z.strictObject({
  routeId: z.uuid(), type: productTypeSchema, price: pricePlanSchema, expectedRevision: z.number().int().min(0).max(2147483646),
}).refine(({ type, price }) => price.mode === "scheduled"
  ? supportsPrice(type, price.defaultPrice) && price.periods.every(period => supportsPrice(type, period.price))
  : supportsPrice(type, price), "所选计价方式不适用于该模型类型");

export type VideoSpec = { duration: number[]; resolution: string[] };
export function supportsVideoSpec(specs: VideoSpec[] | undefined, resolution?: string, duration?: number) {
  if (!specs?.length) return duration === undefined;
  return specs.some(row => (!resolution || !row.resolution.length || row.resolution.includes(resolution))
    && (duration === undefined || row.duration.includes(duration)));
}

export function videoConditions(conditions: PriceRuleCondition[]) {
  return conditions.length > 0 && new Set(conditions.map(c => c.field)).size === conditions.length
    && conditions.every(c => c.op === "eq" && (c.field === "resolution" ? typeof c.value === "string"
      : c.field === "duration" && typeof c.value === "number"));
}

// 新规格不能被前面的宽泛价格完全遮挡。高级编辑器仍可按先后顺序设置特例与通用价。
export function specificationIssue(price: ModelPrice, ordered = false) {
  if (price.mode !== "rule") return;
  const previous: PriceRuleCondition[][] = [];
  for (const { conditions } of price.plans) {
    // 旧站已保存的计费快照继续按原价结算，新定价不再接受图片数量条件。
    if (conditions.some(c => c.field === "imageCount")) return "该价格含已停用的条件，请移除旧条件后再保存。";
    const image = conditions.length === 1 && conditions[0]!.field === "size" && conditions[0]!.op === "eq";
    if (!image && !videoConditions(conditions)) continue;
    if (conditions.some(c => typeof c.value === "string" && !c.value.trim())) return "请为每个价格至少选择一项规格。";
    if (conditions.some(c => c.field === "duration" && (Number(c.value) <= 0 || Number(c.value) > 3600))) return "时长必须大于 0 且不超过 3600 秒。";
    for (const earlier of previous) {
      if (earlier.every(a => conditions.some(b => b.field === a.field && b.value === a.value))) {
        return earlier.length === conditions.length ? "同一规格只能设置一个价格。" : "前面的价格已包含这一规格，请先设置具体规格。";
      }
      if (!ordered && !earlier.some(a => conditions.some(b => b.field === a.field && b.value !== a.value))) {
        return "有些规格会同时匹配多个价格，请区分规格或在自定义条件中调整顺序。";
      }
    }
    previous.push(conditions);
  }
}

export const savePriceSchema = storedPriceSchema.superRefine(({ price }, context) => {
  function validate(rate: ModelPrice, path: (string | number)[]) {
    if (rate.mode !== "rule") return;
    for (const [index, plan] of rate.plans.entries()) {
      for (const condition of plan.conditions) {
        const { field, op, value } = condition;
        const values = Array.isArray(value) ? value : [value];
        const numeric = field === "duration" || ["gt", "gte", "lt", "lte"].includes(op);
        let message = "";
        if (values.some(item => typeof item === "string" && !item.trim())) message = "请填写完整的条件值。";
        else if ((op === "in") !== Array.isArray(value)) message = "请检查条件的比较方式和值。";
        else if (numeric && values.some(item => typeof item !== "number")) message = "时长和大小比较需要填写数字。";
        else if (field === "generateAudio" && values.some(item => typeof item !== "boolean")) message = "请选择是否生成音频。";
        if (message) {
          context.addIssue({ code: "custom", path: [...path, "plans", index, "conditions"], message });
          return;
        }
      }
    }
    const message = specificationIssue(rate, true);
    if (message) context.addIssue({ code: "custom", path, message });
  }
  if (price.mode !== "scheduled") return validate(price, ["price"]);
  validate(price.defaultPrice, ["price", "defaultPrice"]);
  price.periods.forEach((period, index) => validate(period.price, ["price", "periods", index, "price"]));
});
export type SavePrice = z.infer<typeof savePriceSchema>;
// 仅保留售价的模型也要在发布时核对版本，避免成员预览展示此前的缓存价格。
const keepPriceSchema = z.strictObject({
  routeId: z.uuid(), type: productTypeSchema, expectedRevision: z.number().int().positive().max(2147483647),
});
export const batchPriceSchema = z.strictObject({
  expectedUnitRevision: z.number().int().nonnegative().max(2147483647),
  items: z.array(z.union([savePriceSchema, keepPriceSchema])).min(1).max(500)
    .refine(items => new Set(items.map(item => item.routeId)).size === items.length, "同一模型不能重复定价"),
});
export type BatchPrice = z.infer<typeof batchPriceSchema>;
export type Product = { id: string; type: ProductType; label: string; publicId: string; enabled: boolean };
export type ProductPrice = Product & { revision: number; price?: PricePlan };
export type ModelUsage = { input?: number; output?: number; cacheRead?: number; cacheWrite?: number; requests?: number; seconds?: number };

export function lowestRuleAmount(price: Extract<ModelPrice, { mode: "rule" }>) {
  const lowest = price.plans.reduce((left, right) => Number(left.amount) <= Number(right.amount) ? left : right).amount;
  return price.fallback !== null && Number(price.fallback) < Number(lowest) ? price.fallback : lowest;
}

export function formatModelPrice(price: ModelPrice, translate: (value: string, values?: Record<string, unknown>) => string, priceUnit: string) {
  if (price.mode === "perMillionTokens") return `${translate("输入")} ${price.input} / ${translate("输出")} ${price.output} ${priceUnit}/1M Token`;
  // 阶梯允许降价，首档不一定是最低价。
  if (price.mode === "tieredTokens") return `${translate("首档")} ${translate("输入")} ${price.tiers[0]!.input} / ${translate("输出")} ${price.tiers[0]!.output} ${priceUnit}/1M Token`;
  if (price.mode === "rule") {
    return translate("{0} {1}/{2} 起", { 0: lowestRuleAmount(price), 1: priceUnit, 2: translate(price.unit === "perRequest" ? "次" : "秒") });
  }
  const label = `${price.amount} ${priceUnit}/${translate(price.mode === "perRequest" ? "次" : "秒")}`;
  if (price.mode !== "perSecond" || price.reservation === undefined) return label;
  return label + " · " + translate("每次最多收取 {0} {1}", { 0: price.reservation, 1: priceUnit });
}
