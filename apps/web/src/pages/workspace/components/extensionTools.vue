<template>
  <el-popover v-if="items.length" v-model:visible="open" trigger="click" :placement="side ? 'right' : 'top'"
    :showArrow="false" :persistent="false" width="min(310px, calc(100vw - 32px))">
    <template #reference>
      <el-button class="toolButton" text :title="title" :aria-label="title" :aria-expanded="open" :type="open ? 'primary' : 'default'">
        <icon-adjustments v-if="properties" :size="16" aria-hidden="true" />
        <icon-puzzle v-else :size="16" aria-hidden="true" />
      </el-button>
    </template>
    <section class="extensionTools nodrag nopan nowheel" @keydown.stop @keydown.esc="open = false" @pointerdown.stop>
      <strong>{{ title }}</strong>
      <template v-for="item in items" :key="item.key">
        <component v-if="item.component" :is="item.component" />
        <el-button v-else class="extensionAction" text :disabled="item.disabled" @click="run(item)">{{ item.label }}</el-button>
      </template>
    </section>
  </el-popover>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { IconAdjustments, IconPuzzle } from "@tabler/icons-vue";
import { translate } from "@toonflow/i18n/vue";
import { useTenantItems } from "@/pages/multiTenant/tenantUi";
import type { WorkspaceTarget } from "../tenantTarget";

const props = defineProps<{ point: "workspace.toolbar" | "node.properties"; context: WorkspaceTarget; side?: boolean }>();
const properties = props.point === "node.properties";
const title = computed(() => properties ? translate("节点属性") : translate("工作区扩展"));
const items = useTenantItems(props.point, () => props.context);
const open = ref(false);
onBeforeUnmount(() => { open.value = false; });
watch(() => items.value.length, count => { if (!count) open.value = false; });

function run(item: (typeof items.value)[number]) {
  if (!open.value || item.disabled || !items.value.includes(item)) return;
  open.value = false;
  void item.run();
}
</script>

<style scoped lang="scss">
.toolButton.el-button {
  width: 24px;
  height: 24px;
  flex-shrink: 0;
  margin: 0;
  padding: 0;
  @media (any-pointer: coarse) { width: 36px; height: 36px; }
}
.extensionTools {
  display: grid;
  gap: 6px;
  max-height: min(56vh, 460px);
  overflow: auto;
  overflow-wrap: anywhere;
  strong { font-size: 13px; padding: 4px 8px; }
  .extensionAction {
    justify-content: flex-start;
    height: auto;
    min-height: 30px;
    padding: 6px 8px;
    margin: 0;
    white-space: normal;
    text-align: start;
    line-height: 1.5;
  }
}
</style>
