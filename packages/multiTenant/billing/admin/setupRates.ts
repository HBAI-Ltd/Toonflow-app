import { t, translate } from "@toonflow/i18n/vue";
import type { SetupProduct, SetupSelection } from "@toonflow/multi-tenant-scaffold/admin/types";
import { amount, micros } from "../config";
import { rateConfigured, unitsPerYuan } from "../unit";
import { officialCost, officialPrice, officialQuoteLabel } from "./officialPrice";
import { specAmount, type BaseRates } from "./baseRates";
import { tokenSchedule } from "./tokenSchedule";
import { activeModelPrice, formatModelPrice, lowestRuleAmount, modelAmountSchema, modelPriceSchema, type ModelPrice, type PricePlan, type ProductPrice, type ProductType, type VideoSpec } from "../priceConfig";

export type RateChoice = "default" | "keep" | "custom" | "markup" | "free" | "group";
export type Entry = SetupProduct & { saved?: ProductPrice; base?: BaseRates };
export type Adjustment = { mode: RateChoice; percent: string; plan: PricePlan; route: SetupSelection };
export type Sale = { item: Entry; price?: PricePlan; selected: boolean; pinned: boolean; usesBase: boolean };
export const categories: ProductType[] = ["text", "image", "video", "audio"];
export function category(type: ProductType) {
  return translate({ text: "文本模型", image: "图片模型", video: "视频模型", audio: "音频模型" }[type]);
}
export function blankRate(type: ProductType, value = ""): PricePlan {
  return type === "text" ? { mode: "perMillionTokens", input: value, output: value, cacheRead: value, cacheWrite: value }
    : { mode: "perRequest", amount: value };
}
// 沿用按秒的价格规则。只按分辨率分组，时长由网关预占和结算时计算。
export function resolutionPrice(specs?: VideoSpec[], amount = ""): Extract<ModelPrice, { mode: "rule" }> | undefined {
  if (!specs?.length || specs.some(row => !row.duration.length || !row.resolution.length)) return;
  const resolutions = [...new Set(specs.flatMap(row => row.resolution))];
  if (resolutions.length > 30) return;
  return {
    mode: "rule", unit: "perSecond", fallback: null,
    plans: resolutions.map(value => ({ conditions: [{ field: "resolution", op: "eq", value }], amount })),
  };
}
export function validPercent(value: string) {
  return /^-?\d{1,3}(?:\.\d{1,4})?$/.test(value) && Number(value) >= -90 && Number(value) <= 900;
}
export function quoteFor(item: Pick<SetupProduct, "type" | "upstreamPrice">) {
  const quote = item.upstreamPrice;
  if (!quote || quote.currency !== "CNY" || quote.mode === "byResolution" || quote.mode === "bySize") return;
  if (item.type === "text" ? quote.mode === "perMillionTokens" : quote.mode === "perRequest" || item.type === "video" && quote.mode === "perSecond") return quote;
}
type Rule = Extract<ModelPrice, { mode: "rule" }>;
type SpecField = "size" | "resolution";
function specField(item: SetupProduct): SpecField | undefined {
  return item.type === "image" ? "size" : item.type === "video" ? "resolution" : undefined;
}
function modelSpecs(item: SetupProduct) {
  return item.type === "image" ? item.imageSizes : item.videoResolutions ?? item.videoSpecs?.flatMap(row => row.resolution);
}
export function specQuote(item: SetupProduct, scale = (value: string) => value): Rule | undefined {
  const quote = item.upstreamPrice;
  if (item.multiple || quote?.currency !== "CNY") return;
  if (!(item.type === "video" && quote.mode === "byResolution" || item.type === "image" && quote.mode === "bySize")) return;
  return {
    mode: "rule", unit: quote.unit, fallback: null,
    plans: quote.rates.map(row => ({
      conditions: ["size" in row ? { field: "size", op: "eq", value: row.size } : { field: "resolution", op: "eq", value: row.resolution }],
      amount: scale(row.amount),
    })),
  };
}
export function referenceFee(item: SetupProduct) {
  const quote = item.upstreamPrice;
  const extras = item.officialQuote?.rule?.extra;
  const extra = extras?.length === 1 ? extras[0] : undefined;
  if (item.type === "image" && !item.multiple && extra?.field === "images" && extra.source === "request"
    && extra.calcMethod === "count" && !extra.filterOp && (extra.divisor ?? 1) === 1 && extra.unitPrice > 0) {
    return extra.freeCount ? t`前 ${extra.freeCount} 张参考图免费，之后每张增加 ${money(extra.unitPrice)} 成本`
      : t`每张参考图另加 ${money(extra.unitPrice)} 成本`;
  }
  if (item.type !== "image" || item.multiple || quote?.mode !== "bySize" || quote.currency !== "CNY") return "";
  const fee = Number(quote.referenceImageCost);
  return fee > 0 ? t`每张参考图另加 ${money(fee)} 成本` : "";
}
export function missingCache(item: SetupProduct) {
  const price = quoteFor(item);
  const billing = item.officialQuote;
  if (billing?.type === 3) return billing.cacheRead == null || billing.cacheWrite == null;
  if (billing?.type === 5) return billing.idleCacheRead == null || billing.idleCacheWrite == null;
  return price?.mode === "perMillionTokens" && (price.cacheRead == null || price.cacheWrite == null);
}
export function canMarkUp(item: Entry, unitsPerYuan: string) {
  return !!markedPrice(item, unitsPerYuan, "0");
}
export function markedPrice(item: Entry, unitsPerYuan: string, percent: string): PricePlan | undefined {
  const quote = quoteFor(item);
  if (item.multiple || (!item.upstreamPrice && !item.officialQuote) || !validPercent(percent)) return;
  // 图片参考费取决于实际输入张数，不能只按基础价自动开通。
  if (item.upstreamPrice?.mode === "bySize" && Number(item.upstreamPrice.referenceImageCost) > 0) return;
  // 上游最多 12 位小数，加价百分比最多 4 位。最终只向上舍入一次，不能把微小的正价误记为免费。
  const multiplier = micros(unitsPerYuan) * BigInt(1000000 + Math.round(Number(percent) * 10000));
  function scale(value: string) {
    const [whole, fraction = ""] = value.split(".");
    const numerator = BigInt(whole + fraction.padEnd(12, "0")) * multiplier;
    const denominator = 10n ** 18n;
    return amount((numerator + denominator - 1n) / denominator);
  }
  if (!quote) {
    if (item.base) {
      const { cost } = item.base;
      const plans = cost.plans.map(row => ({ ...row, amount: scale(row.amount) }));
      return modelPriceSchema.safeParse({ ...cost, plans }).data;
    }
    const plan = item.officialQuote ? officialPrice(item, scale) : modelPriceSchema.safeParse(specQuote(item, scale)).data;
    // 缺档时仍能核对手填售价的成本，但不自动替管理员关闭任何规格。
    const field = specField(item);
    if (field && plan?.mode === "rule" && bySpec(plan, field)
      && modelSpecs(item)?.some(value => specAmount(plan, field, value) === undefined)) return;
    return plan;
  }
  const result = modelPriceSchema.safeParse(quote.mode === "perMillionTokens"
    ? { mode: quote.mode, input: scale(quote.input), output: scale(quote.output),
        cacheRead: scale(quote.cacheRead ?? quote.input), cacheWrite: scale(quote.cacheWrite ?? quote.input) }
    : { mode: quote.mode, amount: scale(quote.amount) });
  return result.success ? result.data : undefined;
}
const yuanFormat = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 6 });
export function money(value: number) {
  if (value !== 0 && Math.abs(value) < 0.000001) return "< ¥0.000001";
  return "¥" + yuanFormat.format(value);
}

// 仅按已保存的比例展示参考金额，价格和结算仍使用管理员填写的站点单位。
export function yuanEquivalent(value: string) {
  if (!rateConfigured.value || !modelAmountSchema.safeParse(value.trim()).success) return "";
  const yuan = Number(value) / Number(unitsPerYuan.value);
  return yuan > 0 && yuan < 0.000001 ? money(yuan) : "≈ " + money(yuan);
}

export function yuanPrice(price: ModelPrice) {
  if (!rateConfigured.value || freeRate(price)) return "";
  if (price.mode === "perMillionTokens" || price.mode === "tieredTokens") {
    const row = price.mode === "tieredTokens" ? price.tiers[0]! : price;
    return `${translate("输入")} ${yuanEquivalent(row.input)} / ${translate("输出")} ${yuanEquivalent(row.output)}`;
  }
  const unit = price.mode === "rule" ? price.unit : price.mode;
  const amount = price.mode === "rule" ? lowestRuleAmount(price) : price.amount;
  const rate = yuanEquivalent(amount) + "/" + translate(unit === "perSecond" ? "秒" : "次");
  return price.mode === "rule" ? translate("{0} 起", { 0: rate }) : rate;
}
export function quoteLabel(item: Entry) {
  const price = item.upstreamPrice;
  if (item.base) {
    const { labels, cost, note } = item.base;
    const suffix = translate(cost.unit === "perSecond" ? "元/秒" : "元/次");
    const label = cost.plans.map((plan, i) => labels[i] + " " + plan.amount + " " + suffix).join(" · ");
    if (label.length + note.length < 505) return label + " · " + note;
  }
  if (!price && item.multiple) return translate("成本取决于实际调用的模型");
  if (!price && item.officialQuote) return officialQuoteLabel(item);
  if (!price && item.officialBillingType === 3) return translate("Toonflow 按输入和输出用量分档收费");
  if (!price && item.officialBillingType === 4) return translate("Toonflow 按任务参数和用量收费");
  if (!price && item.officialBillingType === 5) return translate("Toonflow 按时段和用量分档收费");
  if (!price && item.officialBillingType === 2) return translate("Toonflow 按秒收费，暂缺单价");
  if (!price) return translate("暂无供应商报价");
  const unit = price.currency === "CNY" ? translate("元") : price.currency;
  if (price.mode === "byResolution" || price.mode === "bySize") {
    const suffix = unit + "/" + translate(price.unit === "perSecond" ? "秒" : "次");
    const label = price.rates.map(row => ("size" in row ? row.size : row.resolution) + " " + row.amount + " " + suffix).join(" · ");
    const fee = referenceFee(item);
    if (label.length <= 512) return fee ? label + " · " + fee : label;
    // 超出定价助手的报价长度时，展示完整区间，不截断某一档的金额。
    const sorted = [...price.rates].sort((a, b) => Number(a.amount) - Number(b.amount));
    const heading = translate(price.mode === "bySize" ? "按尺寸计价" : "按分辨率计价");
    return heading + " · " + sorted[0]!.amount + "–" + sorted.at(-1)!.amount + " " + suffix + (fee ? " · " + fee : "");
  }
  if (price.mode === "perMillionTokens") return formatModelPrice({ ...price, cacheRead: price.cacheRead ?? "", cacheWrite: price.cacheWrite ?? "" }, translate, unit);
  return formatModelPrice({ mode: price.mode, amount: price.amount }, translate, unit);
}
export type TokenRates = Pick<Extract<ModelPrice, { mode: "perMillionTokens" }>, "input" | "output" | "cacheRead" | "cacheWrite">;

function freeTokens(rate: TokenRates) {
  return [rate.input, rate.output, rate.cacheRead, rate.cacheWrite].every(value => Number(value) === 0);
}

// 只有缓存、所有档位和所有时段都为零时才显示免费。
export function freeRate(price: PricePlan): boolean {
  if (price.mode === "scheduled") return freeRate(price.defaultPrice) && price.periods.every(part => freeRate(part.price));
  if (price.mode === "perMillionTokens") return freeTokens(price);
  if (price.mode === "tieredTokens") return price.tiers.every(freeTokens);
  if (price.mode === "rule") return price.plans.every(row => Number(row.amount) === 0) && (price.fallback === null || Number(price.fallback) === 0);
  return Number(price.amount) === 0;
}

export function priceLabel(plan: PricePlan, now: number, unit: string) {
  if (freeRate(plan)) return translate("免费");
  const label = formatModelPrice(activeModelPrice(plan, now), translate, unit);
  return plan.mode === "scheduled" ? `${translate("分时计价")} · ${label}` : label;
}

export type Gain = { text: string; tone: "profit" | "loss" | "even" };
export type UnitGain = { basis: string; fields: { label: string; values: Gain[] }[] };

export function gainText(revenue: number, cost: number): Gain {
  const profit = revenue - cost;
  if (Math.abs(profit) <= Number.EPSILON * Math.max(revenue, cost)) return { text: translate("持平"), tone: "even" };
  const description = translate(profit > 0 ? "预计赚" : revenue === 0 ? "预计承担" : "预计亏");
  return { text: description + " " + money(Math.abs(profit)), tone: profit > 0 ? "profit" : "loss" };
}

function gainRange(pairs: { revenue: number; cost: number }[]) {
  pairs.sort((a, b) => (a.revenue - a.cost) - (b.revenue - b.cost));
  const first = pairs[0]!;
  const last = pairs.at(-1)!;
  const low = gainText(first.revenue, first.cost);
  const high = gainText(last.revenue, last.cost);
  if (low.tone !== high.tone || (first.revenue === 0) !== (last.revenue === 0)) return [low, high];
  if (low.text === high.text) return [low];
  const smaller = low.tone === "profit" ? low : high;
  const larger = low.tone === "profit" ? last : first;
  if (Math.min(Math.abs(first.revenue - first.cost), Math.abs(last.revenue - last.cost)) < 0.000001) return [low, high];
  return [{ ...smaller, text: smaller.text + "–" + yuanFormat.format(Math.abs(larger.revenue - larger.cost)) }];
}

function costPlan(item: Entry): PricePlan | undefined {
  if (item.multiple) return;
  if (item.base) return item.base.cost;
  if (item.officialQuote) return officialCost(item);
  const quote = quoteFor(item);
  if (quote?.mode === "perMillionTokens") return { ...quote, cacheRead: quote.cacheRead ?? quote.input, cacheWrite: quote.cacheWrite ?? quote.input };
  return quote ?? specQuote(item);
}

function currentQuote(item: Entry, now: number) {
  const plan = costPlan(item);
  if (plan) return activeModelPrice(plan, now);
}

function bySpec(price: ReturnType<typeof currentQuote>, field: SpecField): price is Rule {
  return price?.mode === "rule" && price.plans.some(row => row.conditions.length)
    && price.plans.every(row => row.conditions.every(c => c.field === field));
}

function specRates(item: Entry, price: ModelPrice, quote: ReturnType<typeof currentQuote>) {
  const field = specField(item);
  if (!field || price.mode === "perMillionTokens" || price.mode === "tieredTokens") return;
  const base = item.base;
  if (base && price.mode === "rule" && price.unit === base.cost.unit && price.plans.length === base.cost.plans.length
    && price.plans.every((p, i) => JSON.stringify(p.conditions) === JSON.stringify(base.cost.plans[i]!.conditions))) {
    const rows = price.plans.map((p, i) => ({ label: base.labels[i]!, amount: p.amount, cost: base.cost.plans[i]!.amount }));
    return { basis: translate(price.unit === "perSecond" ? "每秒" : "每次"), rows, note: base.note };
  }
  if (price.mode === "rule" ? !bySpec(price, field) : !bySpec(quote, field)) return;
  const specs = new Set(modelSpecs(item));
  if (!specs.size) {
    const rule = price.mode === "rule" ? price : quote;
    if (!bySpec(rule, field) || rule.fallback !== null) return;
    for (const { conditions } of rule.plans) {
      const condition = conditions[0];
      if (conditions.length !== 1 || !condition || (condition.op !== "eq" && condition.op !== "in")) return;
      for (const value of [condition.value].flat()) if (typeof value === "string") specs.add(value);
    }
  }
  if (!specs.size) return;
  const saleUnit = price.mode === "rule" ? price.unit : price.mode;
  const costUnit = quote?.mode === "rule" ? quote.unit : quote?.mode;
  const tieredCost = bySpec(quote, field);
  const unit = freeRate(price) && tieredCost ? quote.unit : saleUnit;
  const rows = [...specs].map(label => {
    const amount = price.mode === "rule" ? specAmount(price, field, label) : price.amount;
    const cost = unit !== costUnit ? undefined : tieredCost ? specAmount(quote, field, label)
      : quote && "amount" in quote ? quote.amount : undefined;
    return { label, amount, cost };
  });
  const note = base?.note ?? referenceFee(item);
  const basis = note && !base ? translate("每次 · 无参考图") : translate(unit === "perSecond" ? "每秒" : "每次");
  return { basis, rows, note };
}

// 成员免费时，站点承担供应商单价。其他情况只比较同一计价单位、同一时段和相同条件下的价格。
export function unitGain(item: Entry, price: ModelPrice, perYuan: string, now: number, quote = currentQuote(item, now)): UnitGain | undefined {
  const rate = Number(perYuan);
  if (!Number.isFinite(rate) || rate <= 0 || item.multiple) return;
  if (price.mode === "perMillionTokens" || price.mode === "tieredTokens") {
    const first = price.mode === "tieredTokens" ? price.tiers[0]! : price;
    const cost = quote?.mode === "tieredTokens" ? quote.tiers[0] : quote?.mode === "perMillionTokens" ? quote : undefined;
    const tiered = price.mode === "tieredTokens" || quote?.mode === "tieredTokens";
    const timed = item.officialQuote?.type === 5 ? item.officialQuote : undefined;
    // 固定售价遇到无法转成本站时段的报价，按所有已知峰谷单价标出盈亏范围。
    const ranges = !cost && timed && !tiered ? [...(timed.idleSteps ?? []), ...(timed.periods ?? []).flatMap(p => p.steps)] : [];
    if (!cost && !ranges.length) return;
    const basis = translate(tiered ? "首档每百万 Token" : "每百万 Token");
    return {
      basis: timed ? translate(cost ? "当前时段" : "各时段") + " · " + basis : basis,
      fields: (["input", "output"] as const).map(key => {
        const revenue = Number(first[key]) / rate;
        const values = cost ? [gainText(revenue, Number(cost[key]))]
          : gainRange(ranges.map(row => ({ revenue, cost: key === "input" ? row.inputPrice : row.outputPrice })));
        return { label: translate(key === "input" ? "输入" : "输出"), values };
      }),
    };
  }
  if (!quote) {
    // 固定按次售价可与不同规格的按次成本比较，不能把附加费或用量乘数省掉。
    const rule = item.officialQuote?.rule;
    if (price.mode !== "perRequest" || !rule?.plans.length || rule.extra?.length || rule.multiply_by
      || rule.plans.some(plan => plan.extra?.length || plan.multiply_by)) return;
    const revenue = Number(price.amount) / rate;
    const values = gainRange(rule.plans.map(plan => ({ revenue, cost: plan.price })));
    return { basis: translate("每次"), fields: [{ label: "", values }] };
  }
  if (quote.mode === "perMillionTokens" || quote.mode === "tieredTokens") return;
  const specs = specRates(item, price, quote);
  if (specs) {
    const open = specs.rows.filter(row => row.amount !== undefined);
    if (!open.length || open.some(row => row.cost === undefined)) return;
    const values = gainRange(open.map(row => ({ revenue: Number(row.amount) / rate, cost: Number(row.cost) })));
    return { basis: item.base ? specs.basis + " · " + item.base.note : specs.basis, fields: [{ label: "", values }] };
  }
  const unit = quote.mode === "rule" ? quote.unit : quote.mode;
  if ((price.mode === "rule" ? price.unit : price.mode) !== unit && !freeRate(price)) return;
  // 不能把最便宜的规格成本与另一种规格的售价配对。
  if (price.mode === "rule" && quote.mode === "rule" &&
    (price.plans.length !== quote.plans.length || (price.fallback == null) !== (quote.fallback == null)
      || price.plans.some((row, i) => JSON.stringify(row.conditions) !== JSON.stringify(quote.plans[i]!.conditions)))) return;
  const values = (plan: { mode: "rule"; plans: { amount: string }[]; fallback: string | null } | { amount: string }) =>
    "plans" in plan ? [...plan.plans.map(row => row.amount), ...plan.fallback === null ? [] : [plan.fallback]] : [plan.amount];
  const sales = values(price);
  const costs = values(quote);
  const pairs = Array.from({ length: Math.max(sales.length, costs.length) }, (_, i) => ({
    revenue: Number(sales[i] ?? sales[0]) / rate, cost: Number(costs[i] ?? costs[0]),
  }));
  const basis = price.mode === "perSecond" && price.reservation !== undefined && !freeRate(price)
    ? translate("每秒（封顶前）") : translate(unit === "perSecond" ? "每秒" : "每次");
  return { basis, fields: [{ label: "", values: gainRange(pairs) }] };
}

export function cardPrice(item: Entry, plan: PricePlan, now: number, unit: string) {
  const active = activeModelPrice(plan, now);
  const cost = costPlan(item);
  const periods = item.type === "text" ? tokenSchedule(plan, now, cost) : undefined;
  if (periods?.length) {
    const rate = Number(unitsPerYuan.value);
    const groups = periods.map(({ label, time, current, rate: sale, costs }) => ({
      label, time, current,
      fields: (["input", "output"] as const).map(key => {
        const amount = sale[key];
        const gain = costs.length && rateConfigured.value && rate > 0
          ? gainRange(costs.map(row => ({ revenue: Number(amount) / rate, cost: Number(row[key]) }))) : undefined;
        return { label: translate(key === "input" ? "输入" : "输出"), amount: amount + " " + unit, yuan: yuanEquivalent(amount), gain };
      }),
    }));
    const basis = translate(periods.some(p => p.tiered) ? "首档每百万 Token" : "每百万 Token") + " · " + translate("北京时间");
    return { basis, groups, note: periods.some(p => !p.costs.length) ? translate("暂无可用成本价") : "" };
  }
  const quote = cost && activeModelPrice(cost, now);
  const specs = specRates(item, active, quote);
  if (specs) {
    const rate = Number(unitsPerYuan.value);
    const fields = specs.rows.map(({ label, amount, cost }) => ({
      label,
      amount: amount === undefined ? translate("未开放") : amount + " " + unit,
      yuan: amount === undefined ? "" : yuanEquivalent(amount),
      gain: amount !== undefined && cost !== undefined && rateConfigured.value && rate > 0
        ? [gainText(Number(amount) / rate, Number(cost))] : undefined,
    }));
    const basis = plan.mode === "scheduled" ? translate("当前时段") + " · " + specs.basis : specs.basis;
    return { basis, fields, note: specs.note };
  }
  const gain = unitGain(item, active, unitsPerYuan.value, now, quote);
  const free = freeRate(active);
  const byRule = active.mode === "rule";
  const note = active.mode === "perSecond" && active.reservation !== undefined && !free
    ? t`按成品时长结算，每次最多收 ${active.reservation} ${unit}`
    : gain ? "" : item.officialQuote || quote ? translate("盈亏取决于实际用量") : translate("暂无可用成本价");
  if (free && !gain) return { basis: translate(plan.mode === "scheduled" ? "当前时段免费" : "成员免费"), groups: [], note };
  function field(value: string, label = "", index = 0) {
    const price = value + " " + unit;
    const amount = free ? "" : byRule ? translate("{0} 起", { 0: price }) : price;
    const yuan = free ? "" : yuanEquivalent(value);
    return { label, amount, yuan: byRule && yuan ? translate("{0} 起", { 0: yuan }) : yuan, gain: gain?.fields[index]?.values };
  }
  let basis: string;
  let fields;
  if (active.mode === "perMillionTokens" || active.mode === "tieredTokens") {
    const rates = active.mode === "tieredTokens" ? active.tiers[0]! : active;
    basis = gain?.basis ?? translate(active.mode === "tieredTokens" ? "首档每百万 Token" : "每百万 Token");
    fields = [field(rates.input, translate("输入")), field(rates.output, translate("输出"), 1)];
  } else {
    const mode = active.mode === "rule" ? active.unit : active.mode;
    basis = gain?.basis ?? translate(mode === "perSecond" ? "每秒" : "每次");
    fields = [field(active.mode === "rule" ? lowestRuleAmount(active) : active.amount)];
  }
  if (plan.mode === "scheduled" && !(gain && item.officialQuote?.type === 5)) basis = translate("当前时段") + " · " + basis;
  if (free) basis = translate("成员免费") + " · " + basis;
  return { basis, groups: [{ label: "", time: "", current: false, fields }], note };
}
