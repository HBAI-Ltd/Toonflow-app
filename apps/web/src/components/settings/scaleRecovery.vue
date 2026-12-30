<template>
  <teleport to="body">
    <dialog ref="confirmation" class="scaleConfirmation" aria-labelledby="scaleQuestion" aria-describedby="scaleTimeout"
      @cancel.prevent="finish()" @keydown.stop @keydown.esc.prevent="finish()">
      <h2 id="scaleQuestion">保留 {{ previewScale }}% 的界面缩放吗？</h2>
      <p id="scaleTimeout">{{ seconds }} 秒后自动恢复原来的大小。画布缩放不受影响。</p>
      <div class="actions">
        <button type="button" autofocus @click="finish()">取消</button>
        <button type="button" @click="finish(100)">恢复 100%</button>
        <button type="button" class="keepScale" @click="finish(previewScale)">保留缩放</button>
      </div>
    </dialog>
    <button v-if="showReset" class="scaleReset" type="button" aria-keyshortcuts="Control+Alt+0"
      title="恢复界面缩放到 100%（Ctrl + Alt + 0）" @click="finish(100)">恢复 100%</button>
  </teleport>
</template>

<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from "vue";
import { needsScalePreview, scaleField } from "@/lib/appearance";
import { previewScale, uiSettings, updateUiSettings } from "@/stores/settings";

const confirmation = ref<HTMLDialogElement>();
const showReset = computed(() => previewScale.value === undefined && needsScalePreview(uiSettings.value[scaleField]));
const seconds = ref(15);

function finish(value?: number) {
  if (value !== undefined) updateUiSettings({ [scaleField]: value });
  previewScale.value = undefined;
  confirmation.value?.close();
}

watch(previewScale, (value, _, onCleanup) => {
  if (value === undefined) return;
  const deadline = Date.now() + 15000;
  seconds.value = 15;
  confirmation.value?.showModal();
  const timer = window.setInterval(() => {
    seconds.value = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    if (!seconds.value) finish();
  }, 250);
  onCleanup(() => window.clearInterval(timer));
}, { flush: "post" });

function resetWithKeyboard(event: KeyboardEvent) {
  if (!showReset.value && previewScale.value === undefined) return;
  if (event.ctrlKey && event.altKey && !event.shiftKey && !event.metaKey && ["Digit0", "Numpad0"].includes(event.code)) {
    event.preventDefault();
    event.stopImmediatePropagation();
    finish(100);
  }
}
function cancelPreview() {
  if (previewScale.value !== undefined) finish();
}
window.addEventListener("keydown", resetWithKeyboard, true);
window.addEventListener("pagehide", cancelPreview);
onScopeDispose(() => {
  cancelPreview();
  window.removeEventListener("keydown", resetWithKeyboard, true);
  window.removeEventListener("pagehide", cancelPreview);
});
</script>

<style scoped lang="scss">
.scaleConfirmation, .scaleReset {
  zoom: calc(1 / var(--uiZoom, 1) / var(--viewportScale, 1));
  background: var(--el-bg-color-overlay);
  color: var(--el-text-color-primary);
  border: 1px solid var(--el-border-color);
  border-radius: 12px;
  box-shadow: var(--el-box-shadow);
  font-family: inherit;
  font-size: 14px;
  line-height: 1.6;
}
.scaleConfirmation {
  box-sizing: border-box;
  margin: auto;
  width: min(390px, calc(100vw * var(--viewportScale, 1) - 24px));
  max-width: none;
  padding: 20px;
  &::backdrop { background: rgb(0 0 0 / 52%); }
  h2 { margin: 0; font-size: 18px; }
  p { margin: 10px 0 20px; line-height: 1.6; }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    justify-content: flex-end;
    button {
      border: 1px solid var(--el-border-color);
      border-radius: 7px;
      background: var(--el-fill-color-light);
      color: inherit;
      font-size: 14px;
      padding: 9px 12px;
      cursor: pointer;
      &.keepScale { background: var(--el-color-primary); color: var(--el-color-white); }
    }
  }
}
.scaleReset {
  position: fixed;
  z-index: 9999;
  bottom: max(12px, env(safe-area-inset-bottom));
  right: 12px;
  cursor: pointer;
  padding: 9px 14px;
  font-size: 14px;
}
</style>
