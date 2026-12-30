<template>
  <div class="videoDimensions">
    <label>
      <span>{{ translate("分辨率") }}</span>
      <el-select v-if="resolutions?.length" v-model="resolution" clearable :disabled="disabled" :placeholder="any" :aria-label="translate('分辨率')">
        <el-option v-for="value in resolutions" :key="value" :value="value" :disabled="!supportsVideoSpec(specs, value, duration)" />
      </el-select>
      <el-input v-else v-model="resolution" :disabled="disabled" clearable :maxlength="64" :placeholder="any" :aria-label="translate('分辨率')" />
    </label>
    <label>
      <span>{{ translate("时长（秒）") }}</span>
      <el-select v-if="specs" v-model="duration" clearable :disabled="disabled || (!durations.length && duration == null)"
        :placeholder="durations.length ? any : translate('未提供')" :aria-label="translate('时长（秒）')">
        <el-option v-for="seconds in durations" :key="seconds" :value="seconds" :label="t`${seconds} 秒`" />
      </el-select>
      <el-input-number v-else v-model="duration" :disabled="disabled" :controls="false" :placeholder="any" :aria-label="translate('时长（秒）')" />
    </label>
  </div>
</template>

<script setup lang="ts">
import { computed, toRaw } from "vue";
import { ElInput, ElInputNumber, ElOption, ElSelect } from "element-plus";
import { t, translate } from "@toonflow/i18n/vue";
import { supportsVideoSpec, type PriceRuleCondition, type VideoSpec } from "../priceConfig";

const props = defineProps<{ specs?: VideoSpec[]; resolutions?: string[]; disabled?: boolean }>();
const conditions = defineModel<PriceRuleCondition[]>({ required: true });
const any = computed(() => translate("不限"));
const resolution = computed({
  get: () => String(conditions.value.find(c => c.field === "resolution")?.value ?? ""),
  set: (value: string | undefined) => setField("resolution", value?.trim()),
});
const durations = computed(() => {
  const rows = props.specs?.filter(row => !resolution.value || !row.resolution.length || row.resolution.includes(resolution.value));
  return [...new Set(rows?.flatMap(row => row.duration))].sort((a, b) => a - b);
});
const duration = computed({
  get() {
    const value = conditions.value.find(c => c.field === "duration")?.value;
    return typeof value === "number" ? value : undefined;
  },
  set: (value: number | null | undefined) => setField("duration", value),
});

function setField(field: "resolution" | "duration", value: string | number | null | undefined) {
  const next = toRaw(conditions.value).filter(c => c.field !== field && c.value !== "");
  if (value != null && value !== "") next.push({ field, op: "eq", value });
  // 空白草稿必须拦在保存前，不能把清空规格解释为匹配所有请求。
  conditions.value = next.length ? next : [{ field: "resolution", op: "eq", value: "" }];
}
</script>

<style scoped lang="scss">
.videoDimensions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  min-width: 0;
  gap: 10px;
  label {
    display: grid;
    min-width: 0;
    gap: 5px;
    font-size: 13px;
    .el-input-number { width: 100%; }
  }
  @container priceEditor (max-width: 570px) { grid-column: 1 / -1; }
  @container priceEditor (max-width: 300px) { grid-template-columns: minmax(0, 1fr); }
}
</style>
