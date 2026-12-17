<template>
  <el-segmented :modelValue="active" class="panelSwitcher" :options="panelOptions" size="small" aria-label="切换面板" @change="switchPanel">
    <template #default="{ item }">
      <span class="panelOption" :title="item.label">
        <component :is="item.icon" :size="16" role="img" :aria-label="item.label" />
      </span>
    </template>
  </el-segmented>
</template>

<script setup lang="ts">
import { inject, type Ref } from "vue";
import { IconVector, IconFileText } from "@tabler/icons-vue";

const { active, switch: switchWorkspacePanel } = inject<{ active: Ref<"canvas" | "document">; switch: (value: string | number | boolean) => Promise<boolean> }>("workspacePanel")!;
const panelOptions = [
  { label: "画布", value: "canvas", icon: IconVector },
  { label: "文档", value: "document", icon: IconFileText },
];

// 画布和文档面板各显示一份切换按钮，切换后原来那份随面板隐藏。焦点还在它上面（或已经落空）时接到新显示的那一份，键盘可以接着切回去；
// 隐藏的那几份不接受焦点，全部调用一遍只有显示中的会聚焦。
async function switchPanel(value: string | number | boolean) {
  if (!await switchWorkspacePanel(value)) return;
  const focused = document.activeElement;
  if (focused !== document.body && !focused?.closest(".panelSwitcher")) return;
  for (const input of document.querySelectorAll<HTMLElement>(".panelSwitcher input:checked")) input.focus();
}
</script>

<style scoped lang="scss">
.panelSwitcher {
  --el-segmented-color: var(--el-text-color-secondary);
  --el-segmented-item-selected-color: var(--el-text-color-primary);
  --el-segmented-item-selected-bg-color: var(--el-fill-color-dark);
  --el-segmented-item-hover-bg-color: var(--el-fill-color-light);
  --el-segmented-item-active-bg-color: var(--el-fill-color);
  padding: 2px 4px;
  border: 1px solid var(--el-border-color-light);
  border-radius: var(--ui-radius-large);

  :deep(.el-segmented__group) { gap: 2px; }

  :deep(.el-segmented__item) { padding: 0; }

  :deep(.el-segmented__item),
  :deep(.el-segmented__item-selected) {
    border-radius: var(--el-border-radius-base);
  }

  // 选中块是灰底，键盘焦点的描边仍用主色，否则看不清。
  :deep(.el-segmented__item-selected.is-focus-visible::before) { outline-color: var(--el-color-primary); }

  .panelOption {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
  }
}
</style>
