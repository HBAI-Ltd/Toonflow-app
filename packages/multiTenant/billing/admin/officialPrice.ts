import { t, translate } from "@toonflow/i18n/vue";
import type { SetupProduct } from "@toonflow/multi-tenant-scaffold/admin/types";
import { maxPricePeriods, pricePeriodConflict, savePriceSchema, type ModelPrice, type PricePlan, type PriceRuleCondition } from "../priceConfig";

type Quote = NonNullable<SetupProduct["officialQuote"]>;
type Rule = NonNullable<Quote["rule"]>;
type Plan = Rule["plans"][number];
type Condition = NonNullable<Plan["conditions"]>[number];
type Scale = (yuan: string) => string;

const decimal = new Intl.NumberFormat("en-US", { useGrouping: false, maximumSignificantDigits: 21 });
// 先把科学计数法还原成十进制。超出换算精度的报价不截断，也不按零元处理。
export function quoteUnits(value: number) {
  if (!Number.isFinite(value) || value < 0) return;
  const text = decimal.format(value);
  if (!/^\d{1,16}(?:\.\d{1,12})?$/.test(text)) return;
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole + fraction.padEnd(12, "0"));
}

export function quoteDecimal(value: bigint) {
  const raw = value.toString().padStart(13, "0");
  return (raw.slice(0, -12) + "." + raw.slice(-12)).replace(/\.?0+$/, "");
}

function scaled(value: number, scale: Scale, divisor = 1) {
  const price = quoteUnits(value);
  const base = quoteUnits(divisor);
  if (price === undefined || !base || price * 1000000000000n % base) return "";
  return scale(quoteDecimal(price * 1000000000000n / base));
}

// 本站只按输入总量（含缓存）选档。同一输入区间下的输出分档须连续、无重叠并且完全同价。
function tokenPrice(item: SetupProduct, scale: Scale, steps: Quote["steps"], read?: number, write?: number): ModelPrice | undefined {
  const { contextWindow, maxOutputTokens } = item;
  if (!contextWindow || !maxOutputTokens || !steps?.length) return;
  const rows = steps.filter(step => step.inputMinTokens <= contextWindow && step.outputMinTokens <= maxOutputTokens)
    .sort((a, b) => a.inputMinTokens - b.inputMinTokens || a.outputMinTokens - b.outputMinTokens);
  const bands: { inputPrice: number; outputPrice: number; end: number }[] = [];
  for (let i = 0; i < rows.length;) {
    const { inputMinTokens, inputMaxTokens, inputPrice, outputPrice } = rows[i]!;
    const previous = bands.at(-1);
    if (inputMinTokens !== (previous ? previous.end + 1 : 0)) return;
    const end = Math.min(inputMaxTokens, contextWindow);
    let outputEnd = -1;
    while (rows[i]?.inputMinTokens === inputMinTokens) {
      const row = rows[i++]!;
      if (Math.min(row.inputMaxTokens, contextWindow) !== end || row.outputMinTokens !== outputEnd + 1
        || row.inputPrice !== inputPrice || row.outputPrice !== outputPrice) return;
      outputEnd = row.outputMaxTokens;
    }
    if (outputEnd < maxOutputTokens) return;
    if (previous && previous.inputPrice === inputPrice && previous.outputPrice === outputPrice) previous.end = end;
    else bands.push({ inputPrice, outputPrice, end });
  }
  // 官方区间两端均包含。末档仅在覆盖整个模型窗口时才能改为无上限。
  if (bands.at(-1)?.end !== contextWindow) return;
  const rates = ({ inputPrice, outputPrice }: typeof bands[number]) => ({
    input: scaled(inputPrice, scale), output: scaled(outputPrice, scale),
    cacheRead: scaled(read ?? inputPrice, scale), cacheWrite: scaled(write ?? inputPrice, scale),
  });
  const prices = bands.map(rates);
  if (prices.some(row => !row.input || !row.output || !row.cacheRead || !row.cacheWrite)) return;
  if (prices.length === 1) return { mode: "perMillionTokens", ...prices[0]! };
  return { mode: "tieredTokens", tiers: prices.map((rate, i) => ({ ...rate, upTo: i === prices.length - 1 ? null : bands[i]!.end })) };
}

function textPrice(item: SetupProduct, quote: Quote, scale: Scale): PricePlan | undefined {
  if (quote.type === 3) return tokenPrice(item, scale, quote.steps, quote.cacheRead, quote.cacheWrite);
  if (quote.type !== 5 || !quote.periods) return;
  const defaultPrice = tokenPrice(item, scale, quote.idleSteps, quote.idleCacheRead, quote.idleCacheWrite);
  if (!defaultPrice || !quote.periods.length) return defaultPrice;
  // 只合并时段、官方原价和缓存价格都相同的记录，避免加价舍入后掩盖不同的成本。
  const groups = new Map<string, { start: string; end: string; price: ModelPrice; days: Set<number> }>();
  for (const period of quote.periods) {
    const { startTime: start, endTime: end, steps } = period;
    const read = period.cacheRead ?? quote.idleCacheRead;
    const write = period.cacheWrite ?? quote.idleCacheWrite;
    const key = JSON.stringify([start, end, steps, read, write]);
    let group = groups.get(key);
    if (!group) {
      const price = tokenPrice(item, scale, steps, read, write);
      if (!price) return;
      group = { start, end, price, days: new Set<number>() };
      groups.set(key, group);
    }
    for (const day of period.weekdays) group.days.add(day);
  }
  const periods = Array.from(groups.values(), ({ days, ...period }) =>
    days.size === 7 ? period : { ...period, weekdays: [...days].sort((a, b) => a - b) });
  return { mode: "scheduled", defaultPrice, periods };
}

function conditions(item: SetupProduct, condition: Condition): PriceRuleCondition[] | undefined {
  const { op, value } = condition;
  const field = item.type === "image" && condition.field === "resolution" ? "size" : condition.field;
  // 自动来源优先看响应，不能假设它与请求一致。仅接受网关能核实的同名标量。
  if (condition.aggregate || condition.source !== "request" || value === undefined) return;
  const values = Array.isArray(value) ? value : [value];
  if (!values.length || values.some(v => typeof v !== typeof values[0])) return;
  if (item.type === "image" && condition.field === "resolution") {
    // 图像网关以 size 传递档位。只认模型声明中完全相同的尺寸，不从像素或宽高比猜测档位。
    if (op !== "in" && op !== "eq") return;
    const sizes = item.imageSizes?.filter(size => values.includes(size));
    if (!sizes?.length) return;
    return [sizes.length === 1 ? { field, op: "eq", value: sizes[0]! } : { field, op: "in", value: sizes }];
  }
  if (field === "duration" || field === "resolution" || field === "generateAudio") {
    if (item.type !== "video" || field === "duration" && (!item.videoSpecs?.length || item.videoSpecs.some(row => !row.duration.length))) return;
    const kind = field === "duration" ? "number" : field === "generateAudio" ? "boolean" : "string";
    if (typeof values[0] !== kind) return;
  } else if (field === "size" || field === "ratio") {
    if (typeof values[0] !== "string" || item.type !== "image" && !(field === "ratio" && item.type === "video")) return;
  } else if (!field.startsWith("other.")) return;
  if (op === "not_in") return values.map(v => ({ field, op: "neq", value: v }));
  if (op === "in") return [{ field, op, value: values }];
  if (!Array.isArray(value) && (op === "eq" || op === "neq" || op === "gt" || op === "gte" || op === "lt" || op === "lte")) {
    return [{ field, op, value }];
  }
}

function multiplier(rule: Rule, plan: Plan) {
  if (plan.multiply_by !== undefined) return { field: plan.multiply_by, divisor: 1 };
  const fields = rule.multiply_by;
  if (Array.isArray(fields) && fields.length !== 1) return;
  return { field: Array.isArray(fields) ? fields[0] : fields, divisor: rule.multiply_divisor ?? 1 };
}

// 只有“成品时长 × 单价，未知时长暂按固定金额”这一完整组合能自动换算音频售价。
function audioDurationPrice(rule: Rule, scale: Scale): ModelPrice | undefined {
  const [rate, hold] = rule.plans;
  if (rule.plans.length !== 2 || !rate || !hold || rule.multiply_by !== undefined || (rule.multiply_divisor ?? 1) !== 1
    || rate.extra?.length || hold.extra?.length || rate.price <= 0 || hold.price <= 0
    || rate.multiply_by !== "duration" || rate.multiply_bySource !== "response" || rate.conditions?.length !== 1
    || hold.multiply_by !== undefined || hold.conditions?.length) return;
  const condition = rate.conditions[0]!;
  if (condition.aggregate || condition.field !== "duration" || condition.source !== "response"
    || condition.op !== "gt" || condition.value !== 0) return;
  const amount = scaled(rate.price, scale);
  const reservation = scaled(hold.price, scale);
  if (amount && reservation) return { mode: "perSecond", amount, reservation };
}

function mediaPrice(item: SetupProduct, rule: Rule, scale: Scale): ModelPrice | undefined {
  if (rule.extra?.length) return;
  if (item.type === "audio" && rule.plans.some(plan => plan.multiply_bySource === "response")) return audioDurationPrice(rule, scale);
  // 无乘数的无条件方案必定命中，其后的方案不会生效。全都同价时无需在本站重建条件。
  const end = rule.multiply_by ? -1 : rule.plans.findIndex(plan => !plan.conditions?.length && !plan.multiply_by);
  const applicable = end < 0 ? rule.plans : rule.plans.slice(0, end + 1);
  if (end >= 0 && applicable.every(plan => !plan.multiply_by && !plan.extra?.length && plan.price === applicable[0]!.price)) {
    const amount = scaled(applicable[0]!.price, scale);
    return amount ? { mode: "perRequest", amount } : undefined;
  }
  const plans = [];
  let unit: "perRequest" | "perSecond" | undefined;
  let fallback = null;
  for (const plan of applicable) {
    const factor = multiplier(rule, plan);
    if (!factor || plan.extra?.length || plan.multiply_bySource === "response") return;
    if (factor.field !== undefined && (item.type !== "video" || factor.field !== "duration"
      || !item.videoSpecs?.length || item.videoSpecs.some(row => !row.duration.length))) return;
    const mode = factor.field === undefined ? "perRequest" : "perSecond";
    if (unit && unit !== mode || mode === "perRequest" && factor.divisor !== 1) return;
    unit = mode;
    const amount = scaled(plan.price, scale, factor.divisor);
    if (!amount) return;
    if (!plan.conditions?.length) {
      if (plan !== applicable.at(-1)) return;
      fallback = amount;
      continue;
    }
    const checks = [];
    for (const condition of plan.conditions) {
      const mapped = conditions(item, condition);
      if (!mapped) return;
      checks.push(...mapped);
    }
    plans.push({ conditions: checks, amount });
  }
  if (!unit) return;
  if (!plans.length && fallback !== null) return { mode: unit, amount: fallback };
  return { mode: "rule", unit, plans, fallback };
}

function officialPlan(item: SetupProduct, scale: Scale) {
  const quote = item.officialQuote;
  if (!quote || item.multiple) return;
  if (item.type === "text") return textPrice(item, quote, scale);
  if (quote.type === 4 && quote.rule) return mediaPrice(item, quote.rule, scale);
}

// 成本保留供应商的精度。只有换算成站点单位后的售价才受六位小数限制。
export function officialCost(item: SetupProduct) {
  const plan = officialPlan(item, yuan => yuan);
  if (plan?.mode === "scheduled") {
    const { periods } = plan;
    if (periods.length > maxPricePeriods || periods.some((p, index) => p.start === p.end ||
      periods.slice(0, index).some(other => pricePeriodConflict(p, other)))) return;
  }
  return plan;
}

export function officialPrice(item: SetupProduct, scale: Scale): PricePlan | undefined {
  const price = officialPlan(item, scale);
  if (!price) return;
  return savePriceSchema.safeParse({ routeId: item.id, type: item.type, price, expectedRevision: 0 }).data?.price;
}

function range(values: number[]) {
  const min = values.reduce((a, b) => Math.min(a, b));
  const max = values.reduce((a, b) => Math.max(a, b));
  return min === max ? decimal.format(min) : `${decimal.format(min)}–${decimal.format(max)}`;
}

function ruleUnit(rule: Rule) {
  // 单价的单位相同即可展示，即使用量只能从任务回执读取，不能自动套价。
  const factors = rule.plans.flatMap(plan => {
    if (!plan.multiply_by && Array.isArray(rule.multiply_by)) {
      return rule.multiply_by.map(field => ({ field, divisor: rule.multiply_divisor ?? 1 }));
    }
    return [multiplier(rule, plan)];
  });
  if (factors.every(f => f && !f.field && f.divisor === 1)) return translate("元/次");
  if (factors.every(f => f?.field && /(?:^|\.)(?:duration|total_seconds|billing_duration)$/.test(f.field) && f.divisor === 1)) return translate("元/秒");
  if (factors.every(f => f?.field && /(?:^|\.)total_tokens?$/.test(f.field) && f.divisor === 1000000)) return translate("元/百万 Token");
  return translate("元，按实际用量计算");
}

export function officialQuoteLabel(item: SetupProduct): string {
  const quote = item.officialQuote;
  if (quote?.type === 0 && quote.inputPrice != null && quote.outputPrice != null) {
    return t`输入 ${decimal.format(quote.inputPrice)} / 输出 ${decimal.format(quote.outputPrice)} 元/百万 Token`;
  }
  if (quote?.fixedPrice != null) {
    const unit = translate(quote.type === 2 ? "秒" : "次");
    return t`${decimal.format(quote.fixedPrice)} 元/${unit}`;
  }
  if (quote?.basePriceRange) {
    const { min, max } = quote.basePriceRange;
    return t`基础单价 ${range([min, max])} 元，按实际规则计费`;
  }
  if (quote?.type === 3 || quote?.type === 5) {
    const rows = quote.type === 3 ? quote.steps : [...(quote.idleSteps ?? []), ...(quote.periods ?? []).flatMap(period => period.steps)];
    if (rows?.length) {
      const name = translate(quote.type === 3 ? "阶梯价" : "分时价");
      return t`${name} · 输入 ${range(rows.map(row => row.inputPrice))} / 输出 ${range(rows.map(row => row.outputPrice))} 元/百万 Token`;
    }
  }
  const rule = quote?.rule;
  if (rule?.plans.length) {
    if (item.type === "audio") {
      const rate = rule.plans.find(plan => plan.multiply_bySource === "response" && plan.multiply_by === "duration");
      if (rate) return t`按成品时长结算 · ${decimal.format(rate.price)} 元/秒`;
    }
    const extras = [...(rule.extra ?? []), ...rule.plans.flatMap(plan => plan.extra ?? [])];
    const label = t`基础价 ${range(rule.plans.map(plan => plan.price))} ${ruleUnit(rule)}`;
    if (!extras.length) return label;
    if (extras.every(extra => extra.calcMethod !== "value" && (extra.divisor ?? 1) === 1 && !extra.freeCount)) {
      return label + t`，附加费 ${range(extras.map(extra => extra.unitPrice))} 元/项`;
    }
    return label + translate("，另有附加费");
  }
  return translate("报价暂不可用");
}

export function manualPriceReason(item: SetupProduct) {
  const quote = item.officialQuote;
  if (quote?.basePriceRange) return translate("这条报价还有其他计费条件，请单独设置成员售价。");
  if (!quote || !quote.rule && !quote.steps && !quote.idleSteps && quote.fixedPrice == null && quote.inputPrice == null) {
    return translate("未取得完整的计费规则，请手动设置售价。");
  }
  if (quote.type === 2 && !item.videoSpecs?.some(row => row.duration.length)) {
    return translate("无法核对计费时长，请手动设置售价。");
  }
  if (item.type === "audio" && quote.rule?.plans.some(p => p.multiply_bySource === "response" && p.multiply_by === "duration")) {
    return translate("无法自动确定每秒售价和单次上限，请手动设置。");
  }
  if (quote.type === 3 || quote.type === 5) {
    if (!item.contextWindow || !item.maxOutputTokens) return translate("缺少模型的 Token 上限，无法确认报价是否覆盖所有用量。");
    return translate(quote.type === 5 ? "无法完整套用供应商的时段和用量档位，请手动设置售价。" : "无法只按输入量确定所有档位，请手动设置售价。");
  }
  if (quote.rule?.extra?.length || quote.rule?.plans.some(plan => plan.extra?.length)) {
    return translate("基础价之外还会按用量加收费用，请手动设置售价。");
  }
  return translate("这条报价的计费条件无法完整套用，请单独设置成员售价。");
}
