<template>
  <span class="assetName" :title="name">
    <span>{{ suffix ? name.slice(0, -suffix.length) : name }}</span><span v-if="suffix" class="suffix">{{ suffix }}</span>
  </span>
</template>

<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{ name: string }>();
// 缩略图相同的副本靠末尾编号区分，空间不足时只截断前面的名称。
const suffix = computed(() => props.name.match(/ 副本(?: \d+)?$/)?.[0]);
</script>

<style scoped lang="scss">
.assetName {
  display: flex; min-width: 0; align-items: baseline;
  > span:first-child { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .suffix { flex: none; white-space: pre; font-variant-numeric: tabular-nums; }
}
</style>
