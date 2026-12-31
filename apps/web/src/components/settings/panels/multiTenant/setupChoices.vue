<template>
  <div class="choices" role="radiogroup" :aria-label="label">
    <label v-for="option in options" :key="String(option.value)" class="choice">
      <input v-model="selected" type="radio" :name="groupId" :value="option.value" :disabled="busy" @click="emit('pick')" />
      <span class="choiceIcon" aria-hidden="true"><component :is="option.icon" :size="25" stroke="1.6" /></span>
      <span class="choiceText">
        <strong>{{ option.title }}</strong>
        <span v-if="option.hint">{{ option.hint }}</span>
      </span>
      <icon-circle-check-filled v-if="selected === option.value" class="check" :size="20" aria-hidden="true" />
      <span v-else class="emptyCheck" aria-hidden="true" />
    </label>
  </div>
</template>

<script setup lang="ts" generic="T extends string | boolean">
import { useId, type Component } from "vue";
import { IconCircleCheckFilled } from "@tabler/icons-vue";

defineProps<{ label: string; options: { value: T; title: string; hint?: string; icon: Component }[]; busy: boolean }>();
const selected = defineModel<T>({ required: true });
const emit = defineEmits<{ pick: [] }>();
const groupId = useId();
</script>

<style lang="scss" scoped>
.choices {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;

  .choice {
    position: relative;
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 16px;
    cursor: pointer;
    border: 1px solid var(--el-border-color);
    border-radius: var(--ui-radius-large, 12px);
    transition: background 160ms, border-color 160ms;
    input { position: absolute; opacity: 0; width: 1px; height: 1px; }
    &:has(:focus-visible) { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
    &:hover { border-color: var(--el-color-primary-light-5); }
    &:has(:checked) {
      border-color: var(--el-color-primary);
      background: color-mix(in srgb, var(--el-color-primary) 7%, var(--el-bg-color-overlay));
      .choiceIcon { color: var(--el-color-primary); background: color-mix(in srgb, var(--el-color-primary) 12%, transparent); }
    }
    .choiceIcon {
      display: grid;
      place-items: center;
      flex: none;
      width: 42px;
      height: 42px;
      border-radius: 12px;
      color: var(--el-text-color-regular);
      background: var(--el-fill-color);
    }
    .choiceText {
      display: grid;
      gap: 3px;
      strong { font-size: 16px; font-weight: 600; line-height: 1.5; }
      span { color: var(--el-text-color-regular); font-size: 13px; line-height: 1.65; }
    }
    .check, .emptyCheck { flex: none; margin-inline-start: auto; color: var(--el-color-primary); }
    .emptyCheck { box-sizing: border-box; width: 18px; height: 18px; margin-inline-end: 2px; border-radius: 50%; border: 1px solid var(--el-border-color-darker); }
  }
  @media (min-width: 801px) and (max-height: 800px) {
    gap: 10px;
    .choice { padding-block: 10px; }
  }
  @media (max-width: 540px) {
    gap: 10px;
    .choice {
      gap: 10px;
      padding: 12px;
      .choiceText strong { font-size: 15px; }
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .choice { transition: none; }
  }
}
</style>
