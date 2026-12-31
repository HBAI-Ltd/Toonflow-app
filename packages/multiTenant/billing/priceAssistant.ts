import { z } from "zod";
import { modelAmountSchema, specificationIssue, supportsVideoSpec, type ModelPrice, type PriceRuleCondition, type ProductType, type VideoSpec } from "./priceConfig";

// 只接受当前勾选列表中的序号和有限的定价操作。AI 无权指定路由、供应商、兑换比例或发布动作。
const amount = z.union([z.number().finite().transform(String), z.string()]).pipe(modelAmountSchema);
const specification = z.string().trim().min(1).max(128);
const videoRate = z.strictObject({
  resolution: specification.optional(),
  duration: z.number().positive().optional(),
  amount,
}).refine(rate => rate.resolution !== undefined || rate.duration !== undefined);
const action = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("markup"), percent: z.number().min(-90).max(900).refine(value => /^-?\d{1,3}(\.\d{1,4})?$/.test(String(value))) }),
  z.strictObject({ mode: z.literal("free") }),
  z.strictObject({ mode: z.enum(["perRequest", "perSecond"]), amount }),
  z.strictObject({ mode: z.literal("perMillionTokens"), input: amount, output: amount, cacheRead: amount.optional(), cacheWrite: amount.optional() }),
  z.strictObject({
    mode: z.literal("spec"), unit: z.enum(["perRequest", "perSecond"]),
    rates: z.array(z.strictObject({ value: specification, amount })).min(1).max(30),
    fallback: amount.nullable(),
  }),
  z.strictObject({
    mode: z.literal("videoSpec"), unit: z.enum(["perRequest", "perSecond"]),
    rates: z.array(videoRate).min(1).max(30),
    fallback: amount.nullable(),
  }),
]);

export const suggestionSchema = z.strictObject({
  reply: z.string().trim().min(1).max(2000),
  changes: z.array(z.strictObject({
    targets: z.array(z.number().int().min(1).max(500)).min(1).max(500),
    action,
  })).max(500),
}).refine(({ changes }) => {
  const ids = changes.flatMap(change => change.targets);
  return new Set(ids).size === ids.length;
});
export type PriceSuggestion = z.infer<typeof suggestionSchema>;
export type PriceAction = z.infer<typeof action>;

// 返回给管理员前和应用预览前，都按同一份模型能力核对建议。
export function specificationPlan(
  action: Extract<PriceAction, { mode: "spec" | "videoSpec" }>, type: ProductType, specs?: string[],
  videoSpecs?: VideoSpec[],
) {
  if (type !== "video" && type !== "image") return;
  if (type === "image" && (action.mode === "videoSpec" || action.unit === "perSecond")) return;
  const plan: Extract<ModelPrice, { mode: "rule" }> = { mode: "rule", unit: action.unit, fallback: action.fallback, plans: [] };
  if (action.mode === "spec") {
    for (const { value, amount } of action.rates) {
      if (specs?.length && !specs.includes(value)) return;
      if (type === "video" && !supportsVideoSpec(videoSpecs, value)) return;
      plan.plans.push({ conditions: [{ field: type === "image" ? "size" : "resolution", op: "eq", value }], amount });
    }
  } else {
    for (const { resolution, duration, amount } of action.rates) {
      if (resolution && specs?.length && !specs.includes(resolution)) return;
      if (!supportsVideoSpec(videoSpecs, resolution, duration)) return;
      const conditions: PriceRuleCondition[] = [];
      if (resolution) conditions.push({ field: "resolution", op: "eq", value: resolution });
      if (duration !== undefined) conditions.push({ field: "duration", op: "eq", value: duration });
      plan.plans.push({ conditions, amount });
    }
  }
  if (!specificationIssue(plan)) return plan;
}
