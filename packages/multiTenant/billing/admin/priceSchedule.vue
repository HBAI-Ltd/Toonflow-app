<template>
  <section class="priceSchedule">
    <strong v-if="periods.length" class="defaultLabel">{{ translate("默认价") }}</strong>
    <priceEditor ref="baseEditor" v-model="defaultPrice" :type="type" :disabled="disabled" :imageSizes="imageSizes" :videoResolutions="videoResolutions" :videoSpecs="videoSpecs" />
    <div class="scheduleSection">
      <el-button class="scheduleToggle" text :icon="expanded ? IconChevronDown : IconChevronRight" :disabled="disabled"
        :aria-expanded="expanded" :aria-controls="panelId" @click="expanded = !expanded">
        {{ periods.length ? t`分时计价 · ${periods.length} 个时段` : translate("分时计价") }}
      </el-button>
      <div v-show="expanded" :id="panelId">
        <div class="scheduleHeader">
          <span>{{ translate("按北京时间计价，跨午夜按开始日算。其余时间使用默认价。") }}</span>
          <el-button size="small" :icon="IconPlus" :disabled="disabled || periods.length >= maxPricePeriods" @click="addPeriod">{{ translate("添加时段") }}</el-button>
        </div>
        <el-tabs v-if="periods.length" v-model="activePeriod">
          <el-tab-pane v-for="(period, index) in periods" :key="periodKey(period)" :name="index" lazy
            :label="periodLabel(period, index)">
            <div class="periodRow">
              <el-select multiple :modelValue="period.weekdays ?? [0]" :disabled="disabled" :ariaLabel="t`计价日期，${weekdayLabel(period.weekdays)}`"
                @update:modelValue="setWeekdays(period, $event)">
                <template #tag>
                  <span class="weekdayLabel" :title="weekdayLabel(period.weekdays)">{{ weekdayLabel(period.weekdays) }}</span>
                </template>
                <el-option :value="0" :label="translate('每天')" />
                <el-option v-for="day in 7" :key="day" :value="day" :label="weekdayName(day)" />
              </el-select>
              <el-input v-model="period.start" type="time" required :disabled="disabled" :aria-label="translate('开始时间')"
                :aria-invalid="!!timeErrors[index]" :aria-describedby="timeErrors[index] ? panelId + index : undefined" />
              <span>{{ translate("至") }}</span>
              <el-input v-model="period.end" type="time" required :disabled="disabled" :aria-label="translate('结束时间')"
                :aria-invalid="!!timeErrors[index]" :aria-describedby="timeErrors[index] ? panelId + index : undefined" />
              <span v-if="period.end && period.end < period.start">{{ translate("次日") }}</span>
              <el-button text type="danger" :icon="IconTrash" :disabled="disabled" @click="removePeriod(index)">{{ translate("移除时段") }}</el-button>
            </div>
            <p v-if="timeErrors[index]" :id="panelId + index" class="periodError" role="alert">{{ timeErrors[index] }}</p>
            <priceEditor :ref="el => setPeriodEditor(period, el)" v-model="period.price" :type="type" :disabled="disabled" :imageSizes="imageSizes" :videoResolutions="videoResolutions" :videoSpecs="videoSpecs" />
          </el-tab-pane>
        </el-tabs>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, toRaw, useId, watch } from "vue";
import { t, translate } from "@toonflow/i18n/vue";
import { IconChevronDown, IconChevronRight, IconPlus, IconTrash } from "@tabler/icons-vue";
import { ElButton, ElInput, ElOption, ElSelect, ElTabPane, ElTabs } from "element-plus";
import { maxPricePeriods, pricePeriodConflict, supportsVideoSpec, type ModelPrice, type PricePeriod, type PricePlan, type ProductType, type VideoSpec } from "../priceConfig";
import { weekdayLabel, weekdayName } from "./priceRuleLabel";
import priceEditor from "./priceEditor.vue";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/select/style/css";
import "element-plus/es/components/tabs/style/css";

const props = defineProps<{ type: ProductType; disabled?: boolean; imageSizes?: string[]; videoResolutions?: string[]; videoSpecs?: VideoSpec[] }>();
const plan = defineModel<PricePlan>({ required: true });
const emit = defineEmits<{ change: [] }>();
const panelId = useId();
const expanded = ref(false);
const activePeriod = ref(0);
type Editor = InstanceType<typeof priceEditor>;
const baseEditor = ref<Editor>();
const periodEditors = new WeakMap<PricePeriod, Editor>();
function setPeriodEditor(period: PricePeriod, el: unknown) {
  if (el) periodEditors.set(period, el as Editor);
  else periodEditors.delete(period);
}
const defaultPrice = computed<ModelPrice>({
  get: () => plan.value.mode === "scheduled" ? plan.value.defaultPrice : plan.value,
  set: value => { plan.value = plan.value.mode === "scheduled" ? { ...toRaw(plan.value), defaultPrice: value } : value; },
});
const periods = computed(() => plan.value.mode === "scheduled" ? plan.value.periods : []);
watch(plan, () => emit("change"), { deep: true });
const timeErrors = computed(() => periods.value.map((period, index) => {
  if (!period.start || !period.end) return "";
  if (period.start === period.end) return t`时段 ${index + 1} 的开始和结束时间不能相同`;
  for (const [position, other] of periods.value.entries()) {
    if (index === position) continue;
    const conflict = pricePeriodConflict(period, other);
    if (!conflict) continue;
    const label = `${weekdayLabel(other.weekdays)} ${other.start}–${other.end}`;
    return conflict.overnight
      ? t`时段 ${index + 1} 与时段 ${position + 1}（${label}）在${weekdayName(conflict.day)}跨日重叠`
      : t`时段 ${index + 1} 与时段 ${position + 1}（${label}）在${weekdayName(conflict.day)}重叠`;
  }
  return "";
}));
function periodLabel(period: PricePeriod, index: number) {
  const time = period.start && period.end ? ` ${weekdayLabel(period.weekdays)} ${period.start}–${period.end}` : "";
  return t`时段 ${index + 1}` + time + (timeErrors.value[index] ? translate("（有误）") : "");
}
function setWeekdays(period: PricePeriod, selection: number[]) {
  if (props.disabled) return;
  // 0 只表示下拉框的“每天”。选中具体星期时取消每天，恢复每天时不写入星期限制。
  const days = selection.filter(day => day !== 0);
  if (selection.at(-1) === 0 || !days.length || days.length === 7) delete period.weekdays;
  else period.weekdays = days.sort((a, b) => a - b);
}

// 编辑器按时段保留各计价方式的草稿，删除前一个时段后不能串到下一项。
const periodKeys = new WeakMap<PricePeriod, number>();
let nextKey = 0;
function periodKey(period: PricePeriod) {
  if (!periodKeys.has(period)) periodKeys.set(period, ++nextKey);
  return periodKeys.get(period)!;
}
watch(() => periods.value.length, count => {
  if (activePeriod.value >= count) activePeriod.value = Math.max(0, count - 1);
});

function showPeriod(index: number) {
  expanded.value = true;
  activePeriod.value = index;
}
function showIssue(path: PropertyKey[]) {
  const periodIndex = path[1] === "periods" && typeof path[2] === "number" ? path[2] : -1;
  const period = periods.value[periodIndex];
  if (period) showPeriod(periodIndex);
  const planIndex = path.indexOf("plans");
  const index = path[planIndex + 1];
  if (planIndex < 0 || typeof index !== "number") return;
  void nextTick(() => (period ? periodEditors.get(period) : baseEditor.value)?.showPlan(index));
}
// 复用其他模型或时段的价格时，同样检查分辨率、时长是否能在当前模型上一起使用。
function checkVideoSpecs() {
  if (props.type !== "video" || !props.videoSpecs?.length) return true;
  function supported(price: ModelPrice) {
    if (price.mode !== "rule") return true;
    return price.plans.every(({ conditions }) => {
      const resolution = conditions.find(c => c.field === "resolution" && c.op === "eq")?.value;
      const duration = conditions.find(c => c.field === "duration" && c.op === "eq")?.value;
      return supportsVideoSpec(props.videoSpecs, typeof resolution === "string" ? resolution : undefined, typeof duration === "number" ? duration : undefined);
    });
  }
  if (!supported(defaultPrice.value)) return false;
  const index = periods.value.findIndex(period => !supported(period.price));
  if (index !== -1) showPeriod(index);
  return index === -1;
}
defineExpose({ showIssue, checkVideoSpecs, openAdvanced: () => baseEditor.value?.openAdvanced() });

function addPeriod() {
  if (props.disabled || periods.value.length >= maxPricePeriods) return;
  const base = toRaw(defaultPrice.value);
  const next = [...toRaw(periods.value), { start: "", end: "", price: structuredClone(base) }];
  plan.value = { mode: "scheduled", defaultPrice: base, periods: next };
  showPeriod(next.length - 1);
}

function removePeriod(index: number) {
  if (props.disabled || plan.value.mode !== "scheduled") return;
  const base = toRaw(defaultPrice.value);
  const next = toRaw(periods.value).filter((_, position) => position !== index);
  plan.value = next.length ? { mode: "scheduled", defaultPrice: base, periods: next } : base;
  activePeriod.value = Math.max(0, index - 1);
}
</script>

<style lang="scss" scoped>
.priceSchedule {
  min-width: 0;
  .defaultLabel { display: block; margin-bottom: 10px; font-size: 13px; }
  .scheduleSection {
    .periodError { color: var(--el-color-danger); font-size: 13px; line-height: 1.6; margin: 6px 0; }
    margin-top: 16px;
    padding-top: 8px;
    border-top: 1px solid var(--el-border-color-lighter);
    .scheduleToggle { margin-inline-start: -8px; min-height: 36px; color: var(--el-text-color-regular); }
    .scheduleHeader, .periodRow {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      color: var(--el-text-color-regular);
      font-size: 13px;
      .el-button { margin-inline-start: auto; }
    }
    .scheduleHeader { margin-block: 8px; }
    .periodRow {
      margin-bottom: 16px;
      .el-select { width: min(160px, 100%); }
      .weekdayLabel { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .el-input { width: 124px; }
    }
  }
}
</style>
