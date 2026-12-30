<template>
  <div class="driverList" :aria-label="label">
    <el-card v-for="item in items" :key="item.name" class="driverCard" :class="{ current: item.current }" shadow="never" role="group" :aria-label="item.displayName" :data-driver="item.name">
      <div class="driverHeader">
        <div class="driverHeading">
          <h3 class="driverName">
            <component :is="item.icon" :size="18" aria-hidden="true" />
            <span class="driverTitle">{{ item.displayName }}</span>
          </h3>
          <span class="driverId" :title="item.name">{{ item.name }}</span>
        </div>
        <div v-if="item.builtin" class="driverTags">
          <el-tag type="info" size="small" effect="plain">内置</el-tag>
        </div>
      </div>
      <p v-if="item.description" class="driverDescription">{{ item.description }}</p>
      <div v-if="item.summary || item.version" class="driverMeta">
        <span class="driverSummary" dir="ltr" :title="item.summary">{{ item.summary }}</span>
        <span v-if="item.version" class="driverVersion">v{{ item.version }}</span>
      </div>
      <div class="driverFooter">
        <div class="driverState">
          <el-tag v-if="item.current" type="success" size="small">使用中</el-tag>
          <el-tag v-else-if="item.saved" type="warning" size="small" effect="plain">重启后生效</el-tag>
          <span v-else>未使用</span>
        </div>
        <div v-if="!locked" class="driverActions">
          <slot v-if="!item.builtin" name="actions" :item="item" />
          <el-popconfirm v-if="!item.builtin" :title="`确定卸载“${item.displayName}”吗？`" width="240" confirmButtonText="卸载" cancelButtonText="取消" @confirm="emit('uninstall', item.name)">
            <template #reference>
              <el-button class="uninstallButton" size="small" :loading="removing === item.name" :disabled="!!removing">卸载</el-button>
            </template>
          </el-popconfirm>
          <el-button class="configButton" size="small" :type="item.saved ? undefined : 'primary'" :plain="!item.saved" :disabled="!!removing || disabled" @click="emit('configure', item.name)">
            {{ item.actionLabel }}
          </el-button>
        </div>
      </div>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import type { Component } from "vue";

// 驱动卡片列表：驱动管理页面共用。每张卡片是一个可选项，显示是否正在使用、是否重启后生效，以及配置、卸载按钮。
export type DriverCard = {
  name: string; displayName: string; description: string; version: string; builtin: boolean; summary: string;
  current: boolean; saved: boolean; icon: Component; actionLabel: string;
};
defineProps<{ items: DriverCard[]; label: string; locked: boolean; removing: string; disabled: boolean }>();
const emit = defineEmits<{ configure: [name: string]; uninstall: [name: string] }>();
</script>

<style lang="scss" scoped>
.driverList {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr));
  gap: 16px;

  .driverCard {
    min-width: 0;

    &.current { border-color: var(--el-color-primary-light-5); }
    :deep(.el-card__body) {
      display: flex;
      flex-direction: column;
      height: 100%;
      padding: 12px;
      box-sizing: border-box;
    }

    .driverHeader {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;

      .driverHeading {
        min-width: 0;

        .driverName {
          display: flex;
          align-items: center;
          gap: 6px;
          min-width: 0;
          margin: 0;
          font-size: 14px;
          font-weight: 600;
          overflow-wrap: anywhere;

          .driverTitle { min-width: 0; }
          svg { flex-shrink: 0; }
        }
        .driverId {
          display: block;
          margin-top: 6px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          font-size: 12px;
          line-height: 1.5;
          color: var(--el-text-color-placeholder);
        }
      }
      .driverTags {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: 4px;
        flex-shrink: 0;
        max-width: 50%;
      }
    }
    .driverDescription {
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 3;
      overflow: hidden;
      margin: 10px 0 0;
      font-size: 13px;
      line-height: 1.6;
      color: var(--el-text-color-regular);
      overflow-wrap: anywhere;
    }
    .driverMeta {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px 12px;
      margin-top: 12px;
      font-size: 12px;
      line-height: 1.5;
      color: var(--el-text-color-secondary);

      .driverSummary {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .driverVersion {
        flex-shrink: 0;
        margin-left: auto;
      }
    }
    .driverFooter {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 12px 8px;
      margin-top: auto;
      padding-top: 12px;

      &::before {
        flex: 0 0 100%;
        border-top: 1px solid var(--el-border-color-lighter);
        content: "";
      }
      .driverState {
        display: flex;
        align-items: center;
        min-height: 24px;
        color: var(--el-text-color-secondary);
        font-size: 12px;
      }
      .driverActions {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: 8px;
        margin-left: auto;

        .el-button { margin-left: 0; }
      }
    }
  }
}
</style>
