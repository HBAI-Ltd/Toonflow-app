import type { ModelPrice } from "../priceConfig";

function trimAmount(value: string) { return value.trim(); }
export function trimPrice(price: ModelPrice): ModelPrice {
  const rates = <T extends { input: string; output: string; cacheRead: string; cacheWrite: string }>(value: T): T => ({ ...value, input: trimAmount(value.input), output: trimAmount(value.output), cacheRead: trimAmount(value.cacheRead), cacheWrite: trimAmount(value.cacheWrite) });
  if (price.mode === "perMillionTokens") return rates(price);
  if (price.mode === "tieredTokens") return { ...price, tiers: price.tiers.map(rates) };
  if (price.mode === "rule") return { ...price, plans: price.plans.map(plan => ({ ...plan, amount: trimAmount(plan.amount) })), fallback: price.fallback === null ? null : trimAmount(price.fallback) };
  return { ...price, amount: trimAmount(price.amount) };
}
