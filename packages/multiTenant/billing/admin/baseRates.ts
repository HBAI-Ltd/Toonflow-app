import { t, translate } from "@toonflow/i18n/vue";
import type { SetupProduct } from "@toonflow/multi-tenant-scaffold/admin/types";
import type { ModelPrice, PriceRuleCondition } from "../priceConfig";
import { officialCost, quoteDecimal, quoteUnits } from "./officialPrice";
import { resolveModelPrice } from "../pricing";

type Quote = NonNullable<SetupProduct["officialQuote"]>;
type Rule = NonNullable<Quote["rule"]>;
type Plan = Rule["plans"][number];
type Condition = NonNullable<Plan["conditions"]>[number];
type Rates = Extract<ModelPrice, { mode: "rule" }>;
export type BaseRates = { cost: Rates; labels: string[]; note: string };

export function specAmount(price: Rates, field: "size" | "resolution", value: string) {
  try {
    const rate = resolveModelPrice(price, { [field]: value }, {});
    if ("amount" in rate) return rate.amount;
  } catch (cause) {
    // 未命中且没有兜底价的规格不能借用其他档的价格。
    if ((cause as { status?: number }).status !== 400) throw cause;
  }
}

// 这里只生成管理员可确认的基础售价。没有参考素材时，单独列出的超分费仍须合入秒价。
function baseCondition(c: Condition, resolution: string, seconds: number) {
  if (c.source === "response" || c.aggregate) return false;
  const { field, value, op } = c;
  if (field === "resolution") {
    return (op === "in" || op === "eq") && [value].flat().includes(resolution);
  }
  if (field === "reference.media_type" || field === "content.type") {
    return op === "not_in" && (value === "video" || value === "video_url");
  }
  if (field === "billing_duration") return op === "gt" && value === 0;
  if (field !== "duration" || typeof value !== "number") return false;
  return op === "eq" ? seconds === value : op === "gt" ? seconds > value : op === "gte" ? seconds >= value
    : op === "lt" ? seconds < value : op === "lte" && seconds <= value;
}

function secondCost(rule: Rule, plan: Plan, seconds: number) {
  let amount = quoteUnits(plan.price);
  if (!amount || plan.multiply_bySource === "response") return;
  const factor = plan.multiply_by ?? rule.multiply_by;
  if (!factor) {
    // 按整段定价时只用明确匹配当前秒数的总价，不能把每次费用当作每秒费用。
    if (!plan.conditions?.some(c => c.field === "duration" && c.op === "eq") || amount % BigInt(seconds)) return;
    amount /= BigInt(seconds);
  } else {
    // 多个乘数是按顺序查找的用量字段。只在回执字段均为总秒数、请求回退为时长时按秒估算。
    if (Array.isArray(factor)) {
      if (factor.at(-1) !== "duration" || factor.slice(0, -1).some(key => !key.endsWith(".total_seconds"))) return;
    } else if (factor !== "duration" && factor !== "billing_duration") return;
    if (!plan.multiply_by && (rule.multiply_divisor ?? 1) !== 1) return;
  }
  for (const extra of [...(rule.extra ?? []), ...(plan.extra ?? [])]) {
    if (extra.source !== "request") return;
    if (extra.field === "content" && extra.calcMethod === "count_per_item" && extra.filterField === "type"
      && extra.filterOp === "eq" && extra.filterValue === "image_url") continue;
    if (extra.field !== "duration" || extra.calcMethod !== "value" || extra.freeCount || (extra.divisor ?? 1) !== 1) return;
    const fee = quoteUnits(extra.unitPrice);
    if (fee === undefined) return;
    amount += fee;
  }
  return amount;
}

function estimatedSecond(quote: Quote, resolution: string, seconds: number[]) {
  const samples = quote.specEstimates?.filter(row => row.spec === resolution);
  if (!samples?.length || !samples.some(s => s.duration === seconds[0]) || !samples.some(s => s.duration === seconds.at(-1))) return;
  let rate: bigint | undefined;
  for (const { duration, total: value } of samples) {
    if (!duration || !seconds.includes(duration)) return;
    const total = quoteUnits(value);
    if (!total || total % BigInt(duration)) return;
    const amount = total / BigInt(duration);
    if (rate !== undefined && rate !== amount) return;
    rate = amount;
  }
  return rate;
}

function videoRates(item: SetupProduct, quote: Quote, rule: Rule): BaseRates | undefined {
  const specs = item.videoSpecs;
  if (!specs?.length || specs.some(row => !row.duration.length || !row.resolution.length)) return;
  const plans: Rates["plans"] = [];
  const labels: string[] = [];
  for (const spec of new Set(specs.flatMap(row => row.resolution))) {
    const seconds = [...new Set(specs.filter(row => row.resolution.includes(spec)).flatMap(row => row.duration))].sort((a, b) => a - b);
    if (seconds.some(s => !Number.isSafeInteger(s) || s <= 0 || s > 3600)) return;
    const candidates = rule.plans.filter(plan => plan.conditions?.some(c => c.field === "resolution" && baseCondition(c, spec, 0)));
    const estimate = estimatedSecond(quote, spec, seconds);
    const groups = new Map<bigint, number[]>();
    for (const duration of seconds) {
      const matches = candidates.filter(p => p.conditions!.every(c => baseCondition(c, spec, duration)));
      const costs = new Set(matches.map(plan => secondCost(rule, plan, duration)));
      if (costs.size > 1 || (costs.size && estimate && !costs.has(estimate))) return;
      const cost = estimate ?? costs.values().next().value;
      if (!cost) return;
      const group = groups.get(cost) ?? [];
      group.push(duration);
      groups.set(cost, group);
    }
    for (const [price, durations] of groups) {
      const conditions: PriceRuleCondition[] = [{ field: "resolution", op: "eq", value: spec }];
      let label = spec;
      if (groups.size > 1) {
        const first = durations[0]!;
        const last = durations.at(-1)!;
        if (last - first + 1 !== durations.length) return;
        conditions.push({ field: "duration", op: "gte", value: first }, { field: "duration", op: "lte", value: last });
        label += " · " + t`${first}–${last} 秒`;
      }
      labels.push(label);
      plans.push({ conditions, amount: quoteDecimal(price) });
    }
  }
  if (plans.length > 30) return;
  const ratio = quote.specEstimates?.[0]?.ratio;
  const note = rule.multiply_by === "total_tokens" ? translate("按无参考视频估算，实扣按 Token 结算")
    : rule.plans.some(p => p.extra?.some(e => e.filterValue === "image_url")) ? translate("按无参考素材估算，超额图片另计成本")
    : ratio ? t`按 ${ratio}、无参考素材估算`
    : translate("按无参考素材估算");
  return { cost: { mode: "rule", unit: "perSecond", plans, fallback: null }, labels, note };
}

export function baseRates(item: SetupProduct): BaseRates | undefined {
  const quote = item.officialQuote;
  if (item.multiple || item.upstreamPrice || quote?.type !== 4 || !quote.rule) return;
  const exact = officialCost(item);
  if (item.type === "video") return exact ? undefined : videoRates(item, quote, quote.rule);
  if (item.type !== "image" || !item.imageSizes?.length || !quote.specEstimates?.length) return;
  const plans: Rates["plans"] = [];
  for (const size of item.imageSizes) {
    const row = quote.specEstimates.find(s => s.spec === size && !s.duration);
    const price = row && quoteUnits(row.total);
    const amount = price ? quoteDecimal(price)
      : exact?.mode === "rule" && exact.unit === "perRequest" ? specAmount(exact, "size", size) : undefined;
    if (!amount) return;
    plans.push({ conditions: [{ field: "size", op: "eq", value: size }], amount });
  }
  const ratio = quote.specEstimates[0]!.ratio;
  const note = ratio ? t`按 ${ratio}、无参考图估算` : translate("按无参考图估算");
  return { cost: { mode: "rule", unit: "perRequest", plans, fallback: null }, labels: item.imageSizes, note };
}
