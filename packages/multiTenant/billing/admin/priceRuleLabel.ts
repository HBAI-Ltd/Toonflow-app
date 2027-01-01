import { t, translate } from "@toonflow/i18n/vue";
import { videoConditions, type PriceRuleCondition } from "../priceConfig";

export function weekdayName(day: number) {
  return translate(["周一", "周二", "周三", "周四", "周五", "周六", "周日"][day - 1]!);
}

export function weekdayLabel(weekdays?: number[]) {
  if (!weekdays || weekdays.length === 7) return translate("每天");
  const days = [...weekdays].sort((a, b) => a - b);
  if (days.length > 1 && days.at(-1)! - days[0]! === days.length - 1) {
    return t`${weekdayName(days[0]!)}至${weekdayName(days.at(-1)!)}`;
  }
  return days.map(weekdayName).join("、");
}

export function videoSpecLabel(conditions: PriceRuleCondition[]): string {
  if (!videoConditions(conditions)) return "";
  const resolution = conditions.find(c => c.field === "resolution")?.value;
  const duration = conditions.find(c => c.field === "duration")?.value;
  if (typeof resolution === "string" && !resolution.trim()) return "";
  return [resolution, typeof duration === "number" ? t`${duration} 秒` : ""].filter(Boolean).join(" · ");
}

const fields: Record<string, string> = {
  resolution: "分辨率", ratio: "画幅比例", size: "图片尺寸", duration: "时长（秒）", imageCount: "输入图片数", generateAudio: "生成音频",
};
const operators = { eq: "等于", neq: "不等于", gt: "大于", gte: "大于等于", lt: "小于", lte: "小于等于", in: "属于" };

function conditionText({ field, op, value }: PriceRuleCondition) {
  const label = field.startsWith("other.") ? field.slice("other.".length).trim() || translate("自定义参数") : translate(fields[field] ?? field);
  const values = Array.isArray(value) ? value : [value];
  const text = values.map(item => typeof item === "boolean" ? translate(item ? "是" : "否") : String(item).trim() || translate("未填写")).join("、");
  return `${label} ${translate(operators[op])} ${text || translate("未填写")}`;
}

export function ruleLabel(conditions: PriceRuleCondition[], video: boolean): string {
  if (!conditions.length) return translate("任意参数");
  return (video && videoSpecLabel(conditions)) || conditions.map(conditionText).join(translate(" 且 "));
}
