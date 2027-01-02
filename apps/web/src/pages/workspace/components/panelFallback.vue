<template>
  <div
    class="panelFallback"
    :class="{ failed: !!error }"
    :role="error ? 'alert' : 'status'"
    :aria-live="error ? 'assertive' : 'polite'">
    <template v-if="error">
      <p class="panelFallbackTitle">面板加载失败</p>
      <p class="panelFallbackDesc">可能是网络中断或应用版本已更新，请重新加载页面。</p>
      <el-button type="primary" size="small" @click="reloadPage">重新加载页面</el-button>
    </template>
    <p v-else class="panelFallbackDesc">正在加载面板…</p>
  </div>
</template>

<script setup lang="ts">
defineProps<{ error?: Error }>();

function reloadPage() {
  window.location.reload();
}
</script>

<style scoped lang="scss">
.panelFallback {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  width: 100%;
  height: 100%;
  min-height: 240px;
  box-sizing: border-box;
  padding: 72px 16px 24px;
  text-align: center;
  color: var(--el-text-color-secondary);
}

.panelFallbackTitle {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--el-text-color-primary);
}

.panelFallbackDesc {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
}
</style>
