import formCreate from "@form-create/element-ui";
import type { Api, Options, Rule } from "@form-create/element-ui";
import { computed, ref, shallowRef, toRaw, type Ref } from "vue";
import {
  ElForm, ElFormItem, ElRow, ElCol, ElInput, ElInputNumber, ElSwitch,
  ElSelect, ElOption, ElCheckbox, ElCheckboxGroup, ElRadio, ElRadioGroup,
} from "element-plus";
import "element-plus/es/components/form/style/css";
import "element-plus/es/components/form-item/style/css";
import "element-plus/es/components/row/style/css";
import "element-plus/es/components/col/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/input-number/style/css";
import "element-plus/es/components/switch/style/css";
import "element-plus/es/components/select/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/checkbox/style/css";
import "element-plus/es/components/checkbox-group/style/css";
import "element-plus/es/components/radio/style/css";
import "element-plus/es/components/radio-group/style/css";

for (const [name, component] of Object.entries({
  "el-form": ElForm, "el-form-item": ElFormItem, "el-row": ElRow, "el-col": ElCol,
  "el-input": ElInput, "el-input-number": ElInputNumber, "el-switch": ElSwitch,
  "el-select": ElSelect, "el-option": ElOption, "el-checkbox": ElCheckbox,
  "el-checkbox-group": ElCheckboxGroup, "el-radio": ElRadio, "el-radio-group": ElRadioGroup,
})) formCreate.component(name, component);

export type { Api, Options, Rule };
export default formCreate;

// 校验失败时由表单显示字段提示。提交前先验证同一个表单实例，再读出本次配置。
export async function readValidatedForm(api?: Api): Promise<Record<string, unknown> | undefined> {
  if (!api) return;
  try { if (await api.validate() === false) return; }
  catch { return; }
  return { ...api.formData() };
}

export type DriverRule = Record<string, unknown> & { field?: string; props?: Record<string, unknown> };
type SavedFields = { config: Record<string, unknown>; secrets: readonly string[] };

export function useDriverForm(busy: Readonly<Ref<boolean>>) {
  const formApi = shallowRef<Api>();
  const formRules = shallowRef<ReturnType<typeof formCreate.copyRules>>([]);
  const formValues = ref<Record<string, unknown>>({});
  const formOptions = computed<Options>(() => ({ form: { labelPosition: "top", size: "small", disabled: busy.value }, submitBtn: false, resetBtn: false }));

  function resetForm(rules: readonly DriverRule[] | undefined, saved: SavedFields | undefined, secretHint: string) {
    formApi.value = undefined;
    const secrets = new Set(saved?.secrets);
    // 已保存的密钥留空表示保持原值。首次配置仍使用驱动声明的必填、格式和默认值。
    const copies = formCreate.copyRules([...(rules ?? [])] as Rule[]) as Rule[];
    const values = structuredClone(toRaw(saved?.config ?? {}));
    for (const rule of copies) {
      if (!rule.field || !secrets.has(rule.field)) continue;
      rule.validate = [];
      rule.required = false;
      rule.effect = { ...rule.effect, required: false };
      rule.props = { ...rule.props, placeholder: secretHint };
      rule.value = "";
      values[rule.field] = "";
    }
    formRules.value = copies;
    formValues.value = values;
  }

  async function readForm() {
    const api = formApi.value;
    const values = await readValidatedForm(api);
    if (api === formApi.value) return values;
  }

  return { formApi, formRules, formValues, formOptions, resetForm, readForm };
}

export type DriverDescription = {
  name: string; displayName: string; version: string; description: string; builtin: boolean;
  secretFields: string[]; configRules: DriverRule[];
};

export type ShownDriver = { driver: string; displayName: string; summary: string; config: Record<string, unknown>; secrets: string[] };
