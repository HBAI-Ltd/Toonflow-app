<template>
  <div class="messageActions" :class="{ touchScreen }">
    <div v-if="active && userMessage && !touchScreen" class="actionStrip" role="group" aria-label="消息操作"><slot /></div>
    <el-popover v-if="active" trigger="click" role="dialog" placement="bottom" width="auto" :showArrow="false" :persistent="false"
      :popperStyle="{ padding: '4px', minWidth: '0' }" focusOnShow>
      <template #reference>
        <el-button class="moreActions" text circle :icon="IconDots" aria-label="消息操作" title="消息操作" />
      </template>
      <template #default="{ hide }">
        <div class="actionStrip popupActions" role="group" aria-label="消息操作" @click="hide"><slot /></div>
      </template>
    </el-popover>
  </div>
</template>

<script setup lang="ts">
import { IconDots } from "@tabler/icons-vue";
import { touchScreen } from "@/lib/platform";

defineProps<{ active: boolean; userMessage: boolean }>();
</script>

<style lang="scss" scoped>
.messageActions {
  container: messageActions / inline-size;
  display: flex;
  justify-content: flex-end;
  min-width: 26px;

  .moreActions {
    width: 26px;
    height: 26px;
    padding: 0;
    color: var(--el-text-color-secondary);
  }

  &.touchScreen {
    min-width: 36px;
    .moreActions { width: 36px; height: 36px; }
  }

  // 以气泡旁实际剩余空间为准，给最多五个操作和气泡之间留出间距。
  .actionStrip { display: none; }
  @container messageActions (min-width: 140px) {
    .actionStrip { display: flex; }
    .actionStrip + .moreActions { display: none; }
  }
}

.actionStrip {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--el-border-color);
  border-radius: var(--ui-radius);
  background: var(--el-bg-color-overlay);
  box-shadow: var(--el-box-shadow-lighter);

  :slotted(.el-button) {
    width: 24px;
    height: 24px;
    margin: 0;
    padding: 0;
    color: var(--el-text-color-regular);
  }

  &.popupActions {
    padding: 0;
    border: none;
    box-shadow: none;
    :slotted(.el-button) { width: 36px; height: 36px; }
  }
}
</style>
