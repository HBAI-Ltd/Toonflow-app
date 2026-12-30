import { translate } from "@toonflow/i18n/vue";
import { specificationPlan, type PriceAction, type PriceSuggestion } from "../priceAssistant";
import { activeModelPrice, savePriceSchema, type PricePlan } from "../priceConfig";
import { billingUnit, unitsPerYuan } from "../unit";
import { videoSpecLabel } from "./priceRuleLabel";
import { blankRate, markedPrice, priceLabel, unitGain, type Adjustment, type Entry, type Sale, type UnitGain } from "./setupRates";

export type ProposedRate = {
  item: Entry;
  change: Pick<Adjustment, "mode" | "plan" | "percent">;
  before: string;
  after: string;
  gain?: UnitGain;
  replacesRules: boolean;
};

function planFor(item: Entry, action: PriceAction): PricePlan | undefined {
  if (action.mode === "markup") return markedPrice(item, unitsPerYuan.value, String(action.percent));
  if (action.mode === "free") return blankRate(item.type, "0");
  if (action.mode === "perMillionTokens") {
    return { ...action, cacheRead: action.cacheRead ?? action.input, cacheWrite: action.cacheWrite ?? action.input };
  }
  if (action.mode !== "spec" && action.mode !== "videoSpec") return action;
  return specificationPlan(action, item.type, item.type === "image" ? item.imageSizes : item.videoResolutions, item.videoSpecs);
}

function detail(plan: PricePlan, now: number) {
  const unit = billingUnit.value;
  const label = priceLabel(plan, now, unit);
  if (plan.mode === "perMillionTokens") {
    return label + " · " + translate("缓存读写") + " " + plan.cacheRead + " / " + plan.cacheWrite;
  }
  if (plan.mode !== "rule") return label;
  const suffix = unit + "/" + translate(plan.unit === "perSecond" ? "秒" : "次");
  const rates = plan.plans.map(rate => {
    const spec = videoSpecLabel(rate.conditions) || String(rate.conditions[0]!.value);
    return spec + " · " + rate.amount + " " + suffix;
  });
  return [...rates, plan.fallback === null ? translate("其他规格不可用") : translate("其他规格") + " " + plan.fallback + " " + suffix].join("\n");
}

// 先核对整份建议。任一条无效都不应用，保留原来的价格和路由草稿。
export function proposeRates(rows: Sale[], suggestion: PriceSuggestion, now: number) {
  const changes = new Map<number, ProposedRate>();
  for (const { targets, action } of suggestion.changes) {
    for (const index of targets) {
      const row = rows[index - 1];
      if (changes.has(index) || !row?.selected || !row.item.enabled) throw new Error(translate("建议中有重复或未选中的模型，请让 AI 重新定价。"));
      const { item, price } = row;
      const plan = planFor(item, action);
      const checked = savePriceSchema.safeParse({ routeId: item.id, type: item.type, price: plan, expectedRevision: item.saved?.revision ?? 0 });
      if (!checked.success) throw new Error(translate("部分模型缺少报价或不支持建议的计价方式，请调整要求后重试。"));
      const next = checked.data.price;
      changes.set(index, {
        item, before: price ? priceLabel(price, now, billingUnit.value) : translate("未定价"),
        after: detail(next, now), gain: unitGain(item, activeModelPrice(next, now), unitsPerYuan.value, now),
        replacesRules: price?.mode === "scheduled" || price?.mode === "rule" || price?.mode === "tieredTokens",
        change: {
          mode: action.mode === "markup" || action.mode === "free" ? action.mode : "custom",
          percent: action.mode === "markup" ? String(action.percent) : "", plan: next,
        },
      });
    }
  }
  return [...changes.values()];
}
