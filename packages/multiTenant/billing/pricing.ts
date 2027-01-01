import { maxVideoImages, type ModelPrice, type ModelUsage, type PriceRuleCondition } from "./priceConfig";

function invalid(): never {
  throw Object.assign(new Error("模型计价参数无效"), { status: 400 });
}

function priceMicros(value: string) {
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/.test(value)) invalid();
  const [whole, fraction = ""] = value.split(".");
  const micros = BigInt(whole!) * 1000000n + BigInt(fraction.padEnd(6, "0"));
  if (micros > 1000000000000000n) invalid();
  return micros;
}

function quantity(value: number) {
  if (!Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) invalid();
  const [significand, exponent = "0"] = String(value).split("e");
  const [whole, fraction = ""] = significand!.split(".");
  const scale = fraction.length - Number(exponent);
  const digits = BigInt(`${whole}${fraction}`);
  return scale < 0
    ? { numerator: digits * 10n ** BigInt(-scale), denominator: 1n }
    : { numerator: digits, denominator: 10n ** BigInt(scale) };
}

function amount(numerator: bigint, denominator: bigint) {
  const micros = (numerator + denominator - 1n) / denominator;
  const whole = micros / 1000000n;
  const fraction = (micros % 1000000n).toString().padStart(6, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function readField(request: unknown, field: string) {
  let value: unknown = request;
  for (const key of field.split(".")) {
    if (!value || typeof value !== "object" || Array.isArray(value) || !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

// 视频报价和预占均使用宿主校验过的原请求。首尾帧是独立图片，提示词引用顺序和 mode 容量不计入数量。
function videoImageCount(request: unknown) {
  if (!request || typeof request !== "object" || Array.isArray(request)) return;
  const images = readField(request, "images");
  if (images !== undefined && (!Array.isArray(images) || images.length > maxVideoImages - 2)) return;
  const references: unknown[] = images ? [...images] : [];
  for (const key of ["firstFrame", "lastFrame"]) {
    const frame = readField(request, key);
    if (frame !== undefined) references.push(frame);
  }
  for (const reference of references) {
    const path = readField(reference, "path");
    const mimeType = readField(reference, "mimeType");
    if (typeof path !== "string" || !path.trim() || typeof mimeType !== "string" || !/^image\/[a-z0-9.+-]+$/i.test(mimeType)) return;
  }
  return references.length;
}

function matches(condition: PriceRuleCondition, actual: unknown) {
  if (actual == null || typeof actual === "object" || typeof actual === "string" && !actual.trim()) return undefined;
  const { op, value } = condition;
  if (op === "in") return Array.isArray(value) && value.some(item => typeof item === typeof actual) ? value.includes(actual as never) : undefined;
  if (typeof actual !== typeof value) return undefined;
  if (op === "eq") return actual === value;
  if (op === "neq") return actual !== value;
  if (typeof actual !== "number" || typeof value !== "number") return undefined;
  return op === "gt" ? actual > value : op === "gte" ? actual >= value : op === "lt" ? actual < value : actual <= value;
}

// 规则匹配：按请求参数选出这次的单价，转成按次或按秒；其他方式原样返回。没有任何方案匹配且没有兜底价时拒绝请求。
export function resolveModelPrice(price: ModelPrice, request: unknown, usage: ModelUsage): Exclude<ModelPrice, { mode: "rule" }> {
  if (price.mode !== "rule") return price;
  const imageCount = price.plans.some(plan => plan.conditions.some(c => c.field === "imageCount")) ? videoImageCount(request) : undefined;
  const plan = price.plans.find(item => {
    const results = item.conditions.map(condition => matches(condition, condition.field === "duration" ? usage.seconds
      : condition.field === "imageCount" ? imageCount : readField(request, condition.field)));
    if (results.includes(false)) return false;
    if (results.includes(undefined)) throw Object.assign(new Error("无法核实计价参数，请检查模型设置后重试"), { status: 400 });
    return true;
  });
  const amount = plan?.amount ?? price.fallback;
  if (amount === null) throw Object.assign(new Error("当前参数没有对应的价格，请调整参数后重试"), { status: 400 });
  return { mode: price.unit, amount };
}

export function calculateModelPrice(price: ModelPrice, usage: ModelUsage, phase: "reserve" | "settle"): { amount: string } | null {
  if (price.mode === "rule") invalid();
  if (price.mode === "perMillionTokens" || price.mode === "tieredTokens") {
    const { input, cacheRead, cacheWrite, output } = usage;
    if (input === undefined || cacheRead === undefined || cacheWrite === undefined || output === undefined) return null;
    const totalInput = input + cacheRead + cacheWrite;
    if ([input, cacheRead, cacheWrite, output, totalInput].some(count => !Number.isSafeInteger(count) || count < 0)) invalid();
    if (!totalInput && !output) return null;
    const tiers = price.mode === "tieredTokens" ? price.tiers : [{ ...price, upTo: null }];
    let maximum = 0n;
    for (const tier of tiers) {
      const limit = tier.upTo ?? totalInput;
      if (phase === "settle" && totalInput > limit) continue;
      // 阶梯允许降价。预占逐档比较，输入和缓存共用该档上限，先分配给单价高的项。
      let remaining = Math.min(totalInput, limit);
      let numerator = priceMicros(tier.output) * BigInt(output);
      const parts = [
        { count: input, rate: priceMicros(tier.input) },
        { count: cacheRead, rate: priceMicros(tier.cacheRead) },
        { count: cacheWrite, rate: priceMicros(tier.cacheWrite) },
      ];
      if (remaining < totalInput) parts.sort((left, right) => Number(right.rate - left.rate));
      for (const part of parts) {
        const count = Math.min(part.count, remaining);
        numerator += part.rate * BigInt(count);
        remaining -= count;
      }
      if (numerator > maximum) maximum = numerator;
      if (totalInput <= limit) break;
    }
    return { amount: amount(maximum, 1000000n) };
  }
  if (phase === "reserve" && price.mode === "perSecond" && price.reservation !== undefined) {
    return { amount: amount(priceMicros(price.reservation), 1n) };
  }
  const count = price.mode === "perRequest" ? usage.requests : usage.seconds;
  if (count === undefined || count <= 0) return null;
  if (price.mode === "perRequest" && !Number.isSafeInteger(count)) invalid();
  const value = quantity(count);
  return { amount: amount(priceMicros(price.amount) * value.numerator, value.denominator) };
}
