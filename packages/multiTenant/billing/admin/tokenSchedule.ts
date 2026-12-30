import { translate } from "@toonflow/i18n/vue";
import { activeModelPrice, modelPriceAt, type ModelPrice, type PricePlan } from "../priceConfig";
import { weekdayLabel } from "./priceRuleLabel";

function tokenRate(price: ModelPrice) {
  if (price.mode === "perMillionTokens") return price;
  if (price.mode === "tieredTokens") return price.tiers[0];
}

function timeLabel(start: string, end: string, days?: number[]) {
  const prefix = days && days.length < 7 ? weekdayLabel(days) + " " : "";
  return prefix + start + "–" + (end < start && end !== "00:00" ? translate("次日") : "") + (end === "00:00" ? "24:00" : end);
}

// 成员只看售价时段。管理员统一售价时，仍按供应商时段分别计算盈亏。
export function tokenSchedule(plan: PricePlan, now: number, cost?: PricePlan) {
  const schedule = plan.mode === "scheduled" ? plan : cost;
  if (schedule?.mode !== "scheduled") return;
  const active = activeModelPrice(schedule, now);
  const { periods, defaultPrice } = schedule;
  const single = periods.length === 1 ? periods[0] : undefined;
  const rest = single && (!single.weekdays || single.weekdays.length === 7)
    ? timeLabel(single.end, single.start) : translate("其余时段");
  const slots = [
    ...periods.map(p => ({ time: timeLabel(p.start, p.end, p.weekdays), price: p.price })),
    { time: rest, price: defaultPrice },
  ];

  // 每个变价点到下一个变价点之间的价格恒定。按整周取交集，避免把其他时段的成本算进来。
  const times = new Set(["00:00"]);
  const costPeriods = cost?.mode === "scheduled" && cost !== schedule ? cost.periods : [];
  for (const p of [...periods, ...costPeriods]) {
    times.add(p.start);
    times.add(p.end);
  }
  const matches = new Map<ModelPrice, Set<ModelPrice>>();
  for (let day = 1; day <= 7; day++) {
    for (const time of times) {
      const price = modelPriceAt(schedule, day, time);
      const costs = matches.get(price) ?? new Set<ModelPrice>();
      if (cost) costs.add(modelPriceAt(cost, day, time));
      matches.set(price, costs);
    }
  }
  const rows = slots.flatMap(({ time, price }) => {
    const costs = matches.get(price);
    const sale = plan.mode === "scheduled" ? price : plan;
    const rate = tokenRate(sale);
    const basis = tokenRate(price);
    if (!costs || !rate || !basis) return [];
    const quotes = [...costs];
    const tiered = sale.mode === "tieredTokens" || quotes.some(c => c.mode === "tieredTokens");
    return [{ time, current: price === active, sale, rate, tiered, costs: quotes.flatMap(c => tokenRate(c) ?? []), basis }];
  });

  // 自定义时段可能是优惠价，输入和输出涨跌方向也可能不同，不能直接把默认价叫作低谷。
  return rows.map(({ basis, ...row }) => {
    const higher = rows.some(r => Number(r.basis.input) > Number(basis.input) || Number(r.basis.output) > Number(basis.output));
    const lower = rows.some(r => Number(r.basis.input) < Number(basis.input) || Number(r.basis.output) < Number(basis.output));
    const label = higher === lower ? "" : translate(higher ? "低谷" : "高峰");
    return { ...row, label };
  });
}
