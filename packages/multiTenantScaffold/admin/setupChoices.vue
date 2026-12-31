<template>
  <div class="choiceCards" role="group">
    <button v-for="option in options" :key="String(option.id)" type="button" :aria-pressed="value === option.id" :disabled="disabled" @click="value = option.id">
      <component :is="option.icon" :size="29" stroke="1.6" aria-hidden="true" />
      <span><b>{{ option.title }}</b><small>{{ option.hint }}</small></span>
      <icon-circle-check-filled v-if="value === option.id" :size="18" class="activeCheck" aria-hidden="true" />
    </button>
  </div>
</template>

<script setup lang="ts" generic="T extends string | boolean">
import type { Component } from "vue";
import { IconCircleCheckFilled } from "@tabler/icons-vue";

defineProps<{ options: { id: T; icon: Component; title: string; hint: string }[]; disabled: boolean }>();
const value = defineModel<T>({ required: true });
</script>

<style scoped lang="scss">
.choiceCards {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px;
  button {
    font: inherit; color: inherit; cursor: pointer;
    &:disabled { cursor: default; }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
    background: var(--el-bg-color-overlay); border: 1px solid var(--el-border-color); border-radius: 14px;
    display: flex; align-items: center; min-height: 80px; position: relative; gap: 13px; padding: 14px 26px 14px 18px; text-align: start;
    > svg:first-child { color: var(--el-color-warning); flex-shrink: 0; }
    &:last-child > svg:first-child { color: var(--secondIcon, var(--el-color-danger)); }
    b { font-size: 16px; font-weight: 600; }
    small { display: block; margin-top: 6px; font-size: 13px; color: var(--el-text-color-regular); }
    &[aria-pressed="true"] { background: var(--el-color-primary-light-9); border-color: var(--el-color-primary); }
    &:enabled:hover { border-color: var(--el-color-primary); }
    @container setupFlow (max-width: 520px) { padding: 15px 8px; gap: 8px; flex-direction: column; text-align: center; b { font-size: 15px; } }
    .activeCheck { position: absolute; top: 10px; right: 10px; color: var(--el-color-primary); }
  }
}
</style>
