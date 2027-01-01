import { computed, onScopeDispose, ref, watch, type Ref } from "vue";
import formCreate, { type Rule } from "@form-create/element-ui";
import { findNodeModel, getNodeModelKey, useNodeModelMemory, type NodeMediaModel } from "@toonflow/nodes-scaffold/runtime";

// 只包住用户操作。节点的规格联动是同步的，初始化、协作和工具写入不触发提示。
export function useModelAdjustment(read: () => Record<string, string | undefined>) {
  const adjustment = ref("");
  let timer: ReturnType<typeof setTimeout> | undefined;
  onScopeDispose(() => clearTimeout(timer));

  function applySetting(change: () => void, manual?: string) {
    const before = read();
    change();
    const after = read();
    clearTimeout(timer);
    adjustment.value = Object.entries(before).flatMap(([key, value]) => {
      const next = after[key];
      return key !== manual && value && next && value !== next ? [`${value} → ${next}`] : [];
    }).join(" · ");
    if (adjustment.value) timer = setTimeout(() => { adjustment.value = ""; }, 3200);
  }
  return { adjustment, applySetting };
}

export function useModelForm(data: Ref<{ model: string; other: Record<string, unknown> }>, model: Ref<NodeMediaModel | undefined>) {
  let previousModel = data.value.model;

  watch([() => data.value.model, model], ([modelKey, selectedModel]) => {
    const sameModel = selectedModel && findNodeModel([selectedModel], previousModel);
    const values = modelKey === previousModel || sameModel ? data.value.other : {};
    previousModel = modelKey;
    if (!selectedModel) {
      if (values !== data.value.other) data.value.other = values;
      return;
    }
    const next = getModelFormValues(selectedModel, values);
    // 模型列表晚到时解析出的参数通常与已存的相同，换成新对象会让画布误以为节点改过。
    if (!sameValues(data.value.other, next)) data.value.other = next;
  }, { immediate: true, flush: "sync" });
}

function sameValues(current: Record<string, unknown> | undefined, next: Record<string, unknown>) {
  if (!current || typeof current !== "object") return false;
  const keys = Object.keys(next);
  return keys.length === Object.keys(current).length && keys.every(key => Object.hasOwn(current, key) && JSON.stringify(current[key]) === JSON.stringify(next[key]));
}

export function getModelFormValues(model: NodeMediaModel, values: Record<string, unknown>, updates: Record<string, unknown> = {}) {
  const fields = new Map<string, Rule>();
  collectFields(formCreate.copyRules(model.rules ?? []), fields);
  for (const [field, value] of Object.entries(updates)) {
    const rule = fields.get(field);
    if (!rule) throw new Error(`当前模型不支持自定义配置 ${field}，请查看 getConfig 返回的模型 rules`);
    assertFieldValue(field, rule, value);
  }
  const nextValues = { ...values, ...updates };
  return Object.fromEntries([...fields].map(([field, rule]) => [field, Object.hasOwn(nextValues, field) ? nextValues[field] : rule.value]));
}

const valueKinds: Record<string, string> = { input: "string", inputnumber: "number" };

function valueKind(value: unknown) {
  return Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
}

// 只校验调用方传入的新值，类型不对直接报错，不替调用方把 "1" 转成 1。
function assertFieldValue(field: string, rule: Rule, value: unknown) {
  const type = String(rule.type ?? "").toLowerCase();
  const options = type === "switch" ? [rule.props?.activeValue ?? true, rule.props?.inactiveValue ?? false]
    : Array.isArray(rule.options) ? rule.options.map(option => option?.value) : undefined;
  if (options) {
    const multiple = type === "checkbox" || rule.props?.multiple === true;
    if (multiple ? Array.isArray(value) && value.every(item => options.includes(item)) : options.includes(value)) return;
    throw new Error(`自定义配置 ${field} 须为${multiple ? "数组，元素取自" : "以下取值之一"}：${JSON.stringify(options)}，收到 ${JSON.stringify(value)}`);
  }
  // 清空的输入框、数字框取值为 null，允许传 null 清空。
  const expected = valueKinds[type] ?? (rule.value === undefined || rule.value === null ? undefined : valueKind(rule.value));
  if (expected && value !== null && valueKind(value) !== expected) throw new Error(`自定义配置 ${field} 须为 ${expected} 类型，收到 ${JSON.stringify(value)}`);
}

/** 新建节点沿用上次手动选择的模型和参数；fields 为要记住的参数，模型表单 other 一并记住。 */
export function useModelMemory<T extends { model: string; other: Record<string, unknown> }>(type: string, data: Ref<T>, fields: (keyof T & string)[]) {
  const memory = useNodeModelMemory(type);
  const values = data as unknown as Ref<Record<string, unknown>>;
  return {
    // 记住的模型已不可用时回退到 fallback 和节点默认参数。
    apply(models: readonly NodeMediaModel[], fallback?: NodeMediaModel) {
      const saved = memory.get();
      const choice = typeof saved.model === "string" ? findNodeModel(models, saved.model) : undefined;
      if (!choice) {
        data.value.model = fallback ? getNodeModelKey(fallback) : "";
        return;
      }
      // 先写参数再切模型，由节点按模型能力回退不支持的取值；切换模型会重置模型表单，之后再写回。
      for (const field of fields) if (Object.hasOwn(saved, field)) values.value[field] = saved[field];
      data.value.model = getNodeModelKey(choice);
      const other = saved.other;
      if (other && typeof other === "object" && !Array.isArray(other)) data.value.other = getModelFormValues(choice, other as Record<string, unknown>);
    },
    remember() {
      if (data.value.model) memory.set(Object.fromEntries(["model", "other", ...fields].map(field => [field, values.value[field]])));
    },
  };
}

export function useImageModelForm(data: Ref<{ model: string; other: Record<string, unknown>; size: string; ratio: string }>, model: Ref<NodeMediaModel | undefined>) {
  useModelForm(data, model);
  const sizeOptions = computed(() => model.value?.imageSizes?.length ? model.value.imageSizes : ["2K"]);
  const ratioOptions = computed(() => model.value?.imageRatios?.length ? model.value.imageRatios : ["16:9"]);
  watch(model, choice => {
    if (!choice) return;
    // ACT: 现有分辨率使用 K 单位；出现其他单位时再统一换算，未知名称排在数值选项之后。
    if (!sizeOptions.value.includes(data.value.size)) data.value.size = sizeOptions.value.toSorted((left, right) =>
      (Number.parseFloat(left) || Infinity) - (Number.parseFloat(right) || Infinity)
    )[0]!;
    if (!ratioOptions.value.includes(data.value.ratio)) data.value.ratio = ratioOptions.value.includes("16:9") ? "16:9" : ratioOptions.value[0]!;
    // 加载即校正，避免带上一个模型留下的非法尺寸/比例。
  }, { flush: "sync", immediate: true });
  return { sizeOptions, ratioOptions };
}

function collectFields(rules: unknown, fields: Map<string, Rule>) {
  if (!Array.isArray(rules)) return;
  for (const rule of rules) {
    if (!rule || typeof rule !== "object") continue;
    const item = rule as Rule;
    if (typeof item.field === "string") fields.set(item.field, item);
    collectFields(item.children, fields);
    if (Array.isArray(item.control)) {
      for (const control of item.control) collectFields(control?.rule, fields);
    }
  }
}
