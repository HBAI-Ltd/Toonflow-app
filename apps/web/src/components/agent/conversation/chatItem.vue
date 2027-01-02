<template>
  <div class="t-chat__inner" :class="[role, `t-chat__text--variant--${variant}`]">
    <div class="t-chat__content t-chat__content--base">
      <span v-if="textLoading" class="chatLoading" role="status" aria-label="正在生成">
        <span class="chatLoadingDot" />
        <span class="chatLoadingDot" />
        <span class="chatLoadingDot" />
      </span>
      <div v-else class="t-chat__detail">
        <slot name="content" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
withDefaults(defineProps<{ role: "user" | "assistant"; variant?: "base" | "text"; textLoading?: boolean }>(), {
  variant: "text",
  textLoading: false,
});
</script>

<style scoped lang="scss">
.chatLoading {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 6px 2px;
}

.chatLoadingDot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--el-text-color-secondary);
  animation: chatLoadingBounce 1.2s ease-in-out infinite;

  &:nth-child(2) {
    animation-delay: 0.15s;
  }

  &:nth-child(3) {
    animation-delay: 0.3s;
  }
}

@keyframes chatLoadingBounce {
  0%,
  80%,
  100% {
    opacity: 0.35;
    transform: scale(0.85);
  }

  40% {
    opacity: 1;
    transform: scale(1);
  }
}

@media (prefers-reduced-motion: reduce) {
  .chatLoadingDot {
    animation: none;
    opacity: 0.7;
  }
}
</style>
