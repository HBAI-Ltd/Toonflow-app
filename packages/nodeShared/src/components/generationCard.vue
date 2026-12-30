<template>
  <el-card class="promptCard" shadow="never">
    <teleport :to="editor?.headerTarget || 'body'" :disabled="!editor?.headerTarget">
      <slot name="header" />
    </teleport>
    <slot />
    <teleport :to="editor?.footerTarget || 'body'" :disabled="!editor?.footerTarget">
      <div class="promptFooter">
        <slot name="footer" />
      </div>
    </teleport>
  </el-card>
</template>

<script setup lang="ts">
import { ElCard } from "element-plus";
import type promptInput from "./promptInput.vue";

defineProps<{ editor?: InstanceType<typeof promptInput> }>();
</script>

<style scoped lang="scss">
.promptCard {
  container: generationCard / inline-size;
  :deep(> .el-card__body) {
    max-height: calc(var(--nodePanelHeight, 100vh) - 2px);
    overflow: auto;
    padding: 14px 16px 12px;
    --promptMaxHeight: clamp(28px, var(--nodePanelHeight, 100vh) - 88px, 180px);
    --promptMinHeight: min(70px, var(--promptMaxHeight));
  }
}

.promptFooter {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 12px;

  :deep(.modelSelect) {
    flex: 1 1 132px;
    max-width: 280px;
    min-width: min(132px, 100%);

    .el-select__wrapper {
      gap: 6px;
      padding: 0;
      box-shadow: none;
      background: transparent;
    }
  }

  :deep(.generationActions) {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
    margin-inline-start: auto;
  }
}

@container generationCard (max-width: 540px) {
  .promptCard :deep(> .el-card__body) {
    padding: 5px 10px;
    --promptMaxHeight: clamp(28px, var(--nodePanelHeight, 100vh) - 86px, 70px);
    --promptMinHeight: min(46px, var(--promptMaxHeight));
    --promptMargin: 0 0 6px;
  }
  .promptFooter {
    gap: 4px 8px;
    :deep(.modelSelect) { flex-basis: 40%; min-width: min(110px, 100%); }
    :deep(.settingsButton) { max-width: 48%; min-width: 0; }
    :deep(.generationActions) { flex-basis: 100%; }
  }
}
</style>
