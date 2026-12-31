<template>
  <section class="generalGroup" :aria-label="title">
    <header class="groupHeader">
      <h3>{{ title }}</h3>
      <slot name="action" />
    </header>
    <el-card class="infoCard" shadow="never" bodyClass="groupList">
      <slot />
    </el-card>
  </section>
</template>

<script setup lang="ts">
defineProps<{ title: string }>();
</script>

<style lang="scss" scoped>
.generalGroup {
  min-width: 0;
  container: generalGroup / inline-size;

  .groupHeader {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px 12px;
    margin: 0 4px 8px;
    color: var(--el-text-color-secondary);
    font-size: 12px;
    line-height: 1.5;

    h3 {
      margin: 0;
      font-size: 13px;
      font-weight: 600;
      color: var(--el-text-color-regular);
    }
  }

  .infoCard {
    min-width: 0;
    border-radius: var(--ui-radius);
    --iconSpace: 28px;

    :deep(.groupList) {
      padding: 0 14px;

      > :not(:first-child),
      > details > .preferenceRow:not(:first-child) {
        position: relative;
        &::before {
          content: "";
          position: absolute;
          inset: 0 0 auto;
          inset-inline-start: var(--iconSpace);
          border-block-start: 1px solid var(--el-border-color-lighter);
          pointer-events: none;
        }
      }

      > details > .preferenceRow:not(:first-child) {
        margin-inline-start: var(--iconSpace);
        @container generalGroup (max-width: 600px) { margin-inline-start: 0; }
      }
    }
  }
}
</style>
