<template>
  <div class="sourceForm">
    <div class="sourceLabel">来源平台</div>
    <div class="platformList" role="group" aria-label="来源平台">
      <button v-for="item in platforms" :key="item.id" type="button" class="platformCard"
        :aria-pressed="platform === item.id" :disabled="disabled" @click="platform = item.id">
        <platformFavicon :platform="loadIcons ? item : undefined" :size="40" />
        <span dir="auto">{{ item.name }}</span>
        <span v-if="platform === item.id" class="selectedMark"><icon-check :size="11" stroke="3" aria-hidden="true" /></span>
      </button>
    </div>
    <p class="sourceHint" role="status">
      <icon-info-circle :size="16" aria-hidden="true" />
      {{ platform === "other" ? "在必应搜索平台名称，进入官网并打开画布。" : "打开画布后，点击「检测画布」。" }}
    </p>
    <p class="platformNotice">第三方平台名称和图标仅用于标识画布来源，不代表 Toonflow 与相关平台存在合作或授权关系。</p>
  </div>
</template>

<script setup lang="ts">
import { IconCheck, IconInfoCircle } from "@tabler/icons-vue";
import type { ImportPlatform } from "@toonflow/contracts/canvasImport";
import { platforms } from "./platforms";
import platformFavicon from "./platformFavicon.vue";

defineProps<{ disabled: boolean; loadIcons: boolean }>();
const platform = defineModel<ImportPlatform>("platform");
</script>

<style lang="scss" scoped>
.sourceForm {
  container-type: inline-size;

  .sourceLabel {
    margin-bottom: 12px;
    color: var(--el-text-color-primary);
    font-size: 14px;
    font-weight: 500;
    line-height: 1.45;
  }

  .platformList {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px;
    @container (max-width: 468px) { grid-template-columns: repeat(2, minmax(0, 1fr)); }

    .platformCard {
      position: relative;
      display: flex;
      flex-direction: column;
      justify-content: center;
      align-items: center;
      box-sizing: border-box;
      gap: 11px;
      min-width: 0;
      padding: 18px 8px;
      border: 1px solid var(--el-border-color-light);
      border-radius: var(--ui-radius-large);
      background: var(--el-fill-color-extra-light);
      color: var(--el-text-color-primary);
      font: 500 13px/1.4 var(--el-font-family, sans-serif);
      overflow-wrap: anywhere;
      cursor: pointer;

      .selectedMark {
        position: absolute;
        inset-block-start: 6px;
        inset-inline-end: 6px;
        display: grid;
        place-items: center;
        width: 16px;
        height: 16px;
        border-radius: 50%;
        color: white;
        background: var(--el-color-primary);
      }
      &:enabled:not([aria-pressed="true"]):hover { background: var(--el-fill-color-light); border-color: var(--el-color-primary-light-5); }
      &[aria-pressed="true"] {
        background: color-mix(in srgb, var(--el-color-primary) 11%, transparent);
        border-color: var(--el-color-primary);
        box-shadow: inset 0 0 0 1px var(--el-color-primary);
      }
      &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
      &:disabled { cursor: not-allowed; opacity: 0.65; }
      @media (prefers-reduced-motion: no-preference) {
        transition: border-color 140ms, background-color 140ms;
        .platformIcon { transition: transform 140ms var(--pressEase); }
        &:enabled:hover .platformIcon { transform: translateY(-2px); }
      }
      @container (max-width: 530px) { padding: 12px 4px; gap: 8px; }
    }
  }

  .sourceHint {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    margin: 15px 0 0;
    color: var(--el-text-color-regular);
    font: 400 13px/1.6 var(--el-font-family, sans-serif);
    svg { flex: none; margin-top: 2px; color: var(--el-color-primary); }
  }
  .platformNotice {
    margin: 6px 0 0;
    color: var(--el-text-color-secondary);
    font-size: 12px;
    line-height: 1.6;
  }
}
</style>
