<template>
  <el-dropdown v-if="button.items" trigger="click" :disabled="disabled" @command="selectItem">
    <el-button text :icon="button.action.icon" :disabled="disabled" :loading="loading" :aria-busy="loading" @click.stop>
      {{ button.action.label }}<icon-chevron-down :size="14" aria-hidden="true" />
    </el-button>
    <template #dropdown>
      <el-dropdown-menu>
        <el-dropdown-item v-for="item in button.items" :key="item.id" :command="item.id" :disabled="disabled || item.disabled" :icon="item.icon">
          {{ item.label }}
        </el-dropdown-item>
      </el-dropdown-menu>
    </template>
  </el-dropdown>
  <el-button v-else text :icon="button.action.icon" :disabled="disabled" :loading="loading" :aria-busy="loading" @click.stop="controls.run(button)">
    {{ button.action.label }}
  </el-button>
</template>

<script setup lang="ts">
import { computed, inject, onErrorCaptured, provide } from "vue";
import { ElButton, ElDropdown, ElDropdownItem, ElDropdownMenu } from "element-plus";
import { IconChevronDown } from "@tabler/icons-vue";
import { slotControlsKey, type SlotButton } from "./nodeSlots";

const props = defineProps<{ button: SlotButton }>();
// 插槽图标来自外部插件，不能继承目标节点的数据访问权限。
provide("nodePluginDB", undefined);
const controls = inject(slotControlsKey)!;
const loading = computed(() => controls.busy.value === props.button.key);
const disabled = computed(() => props.button.disabled || !!controls.busy.value);

function selectItem(id: string) {
  void controls.run(props.button, id);
}

onErrorCaptured(error => {
  console.error(`渲染节点按钮 ${props.button.key} 失败`, error);
  return false;
});
</script>
