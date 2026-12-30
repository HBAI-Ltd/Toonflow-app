import formCreate, { type Options, type Rule } from "@toonflow/forms";

export function providerFormOptions(disabled: boolean): Options {
  const form = { labelPosition: "top", disabled, scrollToError: true, scrollIntoViewOptions: { block: "center" } };
  return { form, submitBtn: false, resetBtn: false };
}

export function copyProviderRules(provider?: { id: string; rules?: readonly Record<string, unknown>[] }) {
  const rules = formCreate.copyRules([...(provider?.rules ?? [])] as Rule[]) as Rule[];
  for (const rule of rules) {
    if (!rule.field) continue;
    if (provider?.id === "apiMart" && rule.field === "isOverseas" && rule.type === "input") {
      // ACT: 只修复旧版地区字段，保留用户原有值和其余表单配置。
      rule.type = "select";
      rule.title = "请求地区";
      rule.value ??= "1";
      rule.options = [{ label: "国内", value: "1" }, { label: "海外", value: "2" }];
    }
    rule.effect = { ...rule.effect, required: rule.effect?.required ?? rule.required ?? true };
  }
  return rules;
}
