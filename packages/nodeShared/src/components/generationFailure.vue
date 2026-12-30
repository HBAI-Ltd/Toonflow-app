<template>
  <div class="generationFailure">
    <div class="failureContent">
      <div class="failureHeading">
        <icon-alert-circle :size="15" aria-hidden="true" />
        生成失败
        <button type="button" class="closeButton nodrag nopan" aria-label="关闭错误提示" title="关闭"
          @pointerdown.stop @mousedown.stop @click.stop="emit('close')" @dblclick.stop @keydown.stop>
          <icon-x :size="15" aria-hidden="true" />
        </button>
      </div>
      <div :key="message" class="failureMessage nodrag nopan nowheel" tabindex="0" role="region" aria-label="错误信息"
        @pointerdown.stop @mousedown.stop @click.stop @dblclick.stop @keydown.stop>
        <span role="alert">{{ message }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { IconAlertCircle, IconX } from "@tabler/icons-vue";

defineProps<{ message: string }>();
const emit = defineEmits<{ close: [] }>();
</script>

<style scoped lang="scss">
.generationFailure {
  position: absolute;
  inset: 0;
  z-index: 2;
  container: failure / size;
  color: var(--el-text-color-primary);
  background: var(--el-bg-color);
  background-color: color-mix(in srgb, var(--el-bg-color) 88%, var(--el-color-danger));
  background-image: radial-gradient(ellipse 90% 64% at 0 0, #ff52522b, transparent);

  &::before {
    content: "";
    position: absolute;
    inset: 0 0 62%;
    pointer-events: none;
    background: repeating-linear-gradient(90deg, #b22d361c, transparent 2px, #ffffff12 4px, transparent 5px);
    mask-image: linear-gradient(#0009, transparent);
  }

  .failureContent {
    --contentGap: 7px;
    position: relative;
    display: flex;
    flex-direction: column;
    gap: var(--contentGap);
    height: 100%;
    box-sizing: border-box;
    padding: calc(var(--contentGap) + 4px) 14px calc(var(--contentGap) + 2px);

    .failureHeading {
      display: flex;
      align-items: center;
      gap: 5px;
      flex: none;
      font-size: 12px;
      font-weight: 600;
      line-height: 16px;
      color: color-mix(in srgb, var(--el-color-danger) 46%, var(--el-text-color-primary));

      .closeButton {
        display: grid;
        place-items: center;
        flex: none;
        width: 24px;
        height: 24px;
        margin-block: -4px;
        margin-inline: auto -4px;
        padding: 0;
        border: 0;
        border-radius: var(--el-border-radius-base);
        background: transparent;
        color: var(--el-text-color-regular);
        cursor: pointer;

        &:hover, &:active {
          background: color-mix(in srgb, var(--el-color-danger) 14%, transparent);
          color: var(--el-text-color-primary);
        }

        @media (pointer: coarse) {
          width: 32px;
          height: 32px;
          margin-block: -6px;
          margin-inline-end: -8px;
        }
      }
    }

    .failureMessage {
      min-width: 0;
      min-height: 0;
      margin-inline: 20px -7px;
      padding-inline-end: 7px;
      overflow-y: auto;
      overscroll-behavior: contain;
      touch-action: pan-y;
      cursor: text;
      user-select: text;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      text-align: start;
      color: color-mix(in srgb, var(--el-text-color-regular) 75%, var(--el-text-color-primary));
      font-size: 11px;
      line-height: 18px;
      &::-webkit-scrollbar { width: 3px; }
      &::-webkit-scrollbar-thumb { background: color-mix(in srgb, currentColor 22%, transparent); }
      @supports not selector(::-webkit-scrollbar) { scrollbar-width: thin; }
    }

    :focus-visible {
      outline: 2px solid var(--el-color-primary);
      outline-offset: 2px;
    }

    @supports (height: 1cqh) {
      --contentGap: clamp(7px, 10cqh - 6px, 10px);
      @media (pointer: coarse) { --contentGap: clamp(6px, 10cqh - 8px, 10px); }
    }

    @container failure (max-width: 200px) {
      padding-inline: 10px;
      .failureMessage { margin-inline-start: 0; }
    }
  }
}
</style>
