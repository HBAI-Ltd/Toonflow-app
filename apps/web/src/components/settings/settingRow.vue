<template>
  <component
    :is="tag ?? 'section'"
    class="preferenceRow"
    :class="{ wide, actionable: tag }"
    :type="tag === 'button' ? 'button' : undefined"
    :aria-labelledby="tag ? undefined : titleId">
    <component :is="icon" class="rowIcon" :size="19" aria-hidden="true" />
    <span class="rowInfo">
      <span :id="titleId" class="rowTitle" :role="tag ? undefined : 'heading'" :aria-level="tag ? undefined : 4">{{ title }}</span>
      <span v-if="description || $slots.description" class="rowDescription"><slot name="description">{{ description }}</slot></span>
    </span>
    <component :is="tag ? 'span' : 'div'" v-if="$slots.default" class="rowControl"><slot /></component>
    <icon-chevron-right v-if="tag" class="rowChevron" :size="16" aria-hidden="true" />
    <div v-if="$slots.extra" class="rowExtra"><slot name="extra" /></div>
  </component>
</template>

<script setup lang="ts">
import type { Component } from "vue";
import { IconChevronRight } from "@tabler/icons-vue";

defineProps<{
  title: string;
  titleId: string;
  description?: string;
  icon: Component;
  tag?: "summary" | "button";
  wide?: boolean;
}>();
</script>

<style lang="scss" scoped>
.preferenceRow {
  display: grid;
  grid-template-columns: var(--iconSpace) minmax(0, 1fr) auto auto;
  align-items: center;
  min-width: 0;
  min-height: 54px;
  padding: 14px 0;
  color: var(--el-text-color-primary);
  font-size: 14px;
  line-height: 1.5;
  text-align: start;

  .rowIcon { color: var(--el-text-color-regular); }

  .rowInfo {
    min-width: 0;
    overflow-wrap: anywhere;

    .rowTitle { display: block; font-weight: 600; }
    .rowDescription {
      display: block;
      margin-top: 3px;
      font-size: 12px;
      color: color-mix(in srgb, var(--el-text-color-regular) 35%, var(--el-text-color-secondary));
    }
  }

  .rowControl {
    grid-column: 3;
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    margin-inline-start: 20px;
    color: var(--el-text-color-regular);
    font-size: 13px;
    font-variant-numeric: tabular-nums;

    :deep(.el-segmented) {
      --el-segmented-bg-color: color-mix(in srgb, var(--el-text-color-primary) 7%, transparent);
      --el-segmented-item-selected-bg-color: var(--el-bg-color-overlay);
      --el-segmented-item-selected-color: var(--el-text-color-primary);
      min-height: 36px;
      font-size: 13px;

      .el-segmented__item-selected { box-shadow: var(--el-box-shadow-lighter); }
      .el-segmented__item-selected.is-focus-visible::before { outline-color: var(--el-color-primary); }
      .el-segmented__item {
        flex: 1 1 auto;
        min-width: 0;
        padding: 6px 10px;
        @container generalGroup (max-width: 540px) { padding-inline: 6px; }
        @container generalGroup (max-width: 224px) { padding-inline: 2px; }
      }
    }
  }

  .rowExtra {
    grid-column: 2 / -1;
    margin-top: 8px;
    min-width: 0;
  }

  &.actionable {
    width: 100%;
    border: 0;
    background: transparent;
    font-family: inherit;
    list-style: none;
    cursor: pointer;

    &::-webkit-details-marker { display: none; }
    &:hover .rowTitle { color: var(--el-color-primary); }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; border-radius: var(--ui-radius); }
    .rowChevron {
      grid-column: 4;
      margin-inline-start: 8px;
      color: var(--el-text-color-secondary);
      &:dir(rtl) { transform: rotate(180deg); }
    }
  }

  @container generalGroup (max-width: 540px) {
    .rowInfo {
      display: contents;
      .rowTitle { grid-area: 1 / 2; }
      .rowDescription { grid-column: 2 / -1; }
    }
    .rowControl, .rowChevron { grid-row: 1; }
    .rowControl { margin-inline-start: 8px; }
    &.wide .rowControl, .rowExtra {
      grid-row: auto;
      grid-column: 1 / -1;
      margin: 10px 0 0;
    }
    &.wide .rowInfo .rowTitle { grid-column-end: -1; }
  }

  @container generalGroup (max-width: 340px) {
    .rowInfo .rowDescription { grid-column-start: 1; margin-top: 6px; }
  }

  @container generalGroup (max-width: 280px) {
    &.actionable {
      .rowInfo .rowTitle { grid-column-end: 4; }
      .rowControl {
        grid-row: auto;
        grid-column: 2 / -1;
        margin: 6px 0 0;
        overflow-wrap: anywhere;
      }
    }
  }
}

details[open] > .preferenceRow .rowChevron { transform: rotate(90deg); }
</style>
