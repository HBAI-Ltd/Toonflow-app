<template>
  <span class="gainText">
    <template v-if="!Array.isArray(value)">{{ value.basis }} · </template>
    <template v-for="(field, index) in fields" :key="index">
      <template v-if="index"> / </template>
      <template v-if="field.label">{{ field.label }} </template>
      <template v-for="(gain, position) in field.values" :key="position">
        <template v-if="position"> {{ translate("至") }} </template>
        <span :class="gain.tone">{{ gain.text }}</span>
      </template>
    </template>
  </span>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { translate } from "@toonflow/i18n/vue";
import type { Gain, UnitGain } from "./setupRates";

const props = defineProps<{ value: UnitGain | Gain[] }>();
const fields = computed(() => Array.isArray(props.value) ? [{ label: "", values: props.value }] : props.value.fields);
</script>

<style scoped lang="scss">
.gainText {
  font-variant-numeric: tabular-nums;
  > span { display: inline-block; max-width: 100%; font-weight: 600; }
  .profit { color: var(--el-color-success-dark-2); }
  .loss { color: var(--el-color-danger-dark-2); }
  .even { color: var(--el-text-color-regular); }
}
</style>
