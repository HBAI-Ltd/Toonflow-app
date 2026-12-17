<template>
  <template v-if="context">
    <el-dropdown-item v-for="(item, index) in items" :key="item.key" :command="item" :divided="index === 0"
      :disabled="blocked || item.disabled" @click="run(item)">{{ item.label }}</el-dropdown-item>
  </template>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount } from "vue";
import { useTenantItems } from "@/pages/multiTenant/tenantUi";
import type { WorkspaceTarget } from "../tenantTarget";

const props = defineProps<{ point: "canvas.context" | "node.context"; target: () => WorkspaceTarget | undefined; blocked?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const context = computed(() => props.target());
const items = useTenantItems(props.point, () => context.value ?? {});
let mounted = true;
onBeforeUnmount(() => { mounted = false; });

function run(item: (typeof items.value)[number]) {
  // 弹出后可能已经撤下扩展，或撤销、切换画布使原节点失效。
  if (!mounted || props.blocked || !context.value || item.disabled || !items.value.includes(item)) return;
  emit("close");
  void item.run();
}
</script>
