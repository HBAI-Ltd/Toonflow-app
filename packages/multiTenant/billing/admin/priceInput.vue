<template>
  <span class="priceInput" :class="{ inline }">
    <el-input v-model="amount" :disabled="disabled" inputmode="decimal" :maxlength="18" :aria-label="ariaLabel"
      :aria-describedby="equivalent ? hintId : undefined">
      <template v-if="suffix !== ''" #suffix>{{ suffix ?? billingUnit }}</template>
    </el-input>
    <small :id="hintId" aria-live="polite">{{ equivalent }}</small>
  </span>
</template>

<script setup lang="ts">
import { computed, useId } from "vue";
import { ElInput } from "element-plus";
import { billingUnit } from "../unit";
import { yuanEquivalent } from "./setupRates";
import "element-plus/es/components/input/style/css";

defineProps<{ disabled?: boolean; ariaLabel?: string; suffix?: string; inline?: boolean }>();
const amount = defineModel<string>({ required: true });
const hintId = useId();
const equivalent = computed(() => yuanEquivalent(amount.value));
</script>

<style scoped lang="scss">
.priceInput {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px 12px;
  min-width: 0;
  &.inline {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    .el-input { width: min(100%, 280px); }
    small { font-size: 14px; }
  }
  small {
    color: var(--el-text-color-regular);
    font-size: 12px;
    line-height: 1.5;
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
    &:empty { display: none; }
  }
}
</style>
