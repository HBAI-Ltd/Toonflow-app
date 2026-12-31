<template>
  <el-card class="projectLaunchCard" :class="{ withImport: showImport || separateActions }" shadow="never" :bodyStyle="{ padding: '0', height: '100%' }">
    <button class="projectLaunch" type="button" :disabled="disabled || loading" :aria-busy="loading"
      :title="publicWeb || createOnly ? '新建一个项目' : '选择空文件夹新建，或打开已有项目'"
      @click="emit('create', $event.currentTarget as HTMLElement)">
      <span class="launchIcon">
        <icon-loader-2 v-if="loading" class="isLoading" :size="24" aria-hidden="true" />
        <icon-plus v-else :size="24" aria-hidden="true" />
      </span>
      <span class="launchText">
        <span class="launchTitle">新建项目</span>
        <span v-if="!createOnly && !separateActions" class="launchDescription">或打开已有项目</span>
      </span>
    </button>
    <el-button v-if="separateActions" class="chooseProject" text type="primary" :disabled="disabled || loading"
      @click="onChoose?.($event.currentTarget as HTMLElement)">打开已有项目</el-button>
    <projectImport v-if="showImport" :disabled="disabled || loading" @open="emit('open', $event)" />
  </el-card>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { publicWeb } from "@/stores/multiTenant";
import type { Project } from "@/stores/workspace";
import projectImport from "./projectImport.vue";

const props = defineProps<{ disabled?: boolean; loading?: boolean; createOnly?: boolean; showImport?: boolean; onChoose?: (trigger: HTMLElement) => void }>();
const emit = defineEmits<{ create: [trigger: HTMLElement]; open: [project: Project] }>();
const separateActions = computed(() => publicWeb.value && !props.createOnly && !!props.onChoose);
</script>

<style lang="scss" scoped>
.projectLaunchCard {
  position: relative;
  border-radius: calc(var(--ui-radius) * 2.5);
  border-color: var(--el-border-color-lighter);
  background: color-mix(in srgb, var(--el-bg-color-overlay) 70%, transparent);
  box-shadow: var(--el-box-shadow-lighter);

  .chooseProject { position: relative; min-height: 40px; }

  &.withImport {
    :deep(.el-card__body) {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: var(--projectCardMinHeight, 240px);
    }

    .projectLaunch {
      height: auto;
      min-height: 0;
      padding-bottom: 0;

      // 两个按钮各自可聚焦，卡片空白处仍可点击新建。
      &::after { content: ""; position: absolute; inset: 0; }
    }
  }

  .projectLaunch {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    width: 100%;
    height: 100%;
    min-height: var(--projectCardMinHeight, 240px);
    padding: 20px;
    border: 0;
    border-radius: calc(var(--ui-radius) * 2.5);
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: center;
    cursor: pointer;

    &:focus-visible {
      outline: none;

      .launchTitle { text-decoration: underline 2px; text-underline-offset: 2px; }
    }
    &:disabled { cursor: wait; opacity: 0.6; }
    @media (prefers-reduced-motion: no-preference) {
      .launchIcon { transition: scale 140ms var(--pressEase); }
      &:enabled:active:not(:focus-visible) .launchIcon {
        scale: 0.9;
        transition: scale 45ms ease-out;
      }
    }

    .launchIcon {
      display: grid;
      place-items: center;
      width: 36px;
      height: 36px;
      border-radius: 50%;
      background: var(--el-color-primary);
      color: var(--el-color-white);

      .isLoading { animation: launchSpin 1.5s linear infinite; }

      @media (prefers-reduced-motion: reduce) {
        .isLoading { animation: none; }
      }
    }

    .launchText {
      display: flex;
      flex-direction: column;
      gap: 6px;

      .launchTitle { font-size: 15px; font-weight: 500; line-height: 1.8; }
      .launchDescription { color: var(--el-text-color-regular); font-size: 13px; line-height: 1.6; }
    }
  }
}
@keyframes launchSpin {
  to { transform: rotate(360deg); }
}
</style>
