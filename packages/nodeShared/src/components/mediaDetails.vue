<template>
  <el-button :icon="IconInfoCircle" text title="详细信息" aria-label="详细信息" @click.stop="openDetails" />
  <el-dialog v-if="opened" ref="dialog" v-model="visible" :title="`${mediaType === 'image' ? '图片' : '视频'}详细信息`" :transition="dialogTransition" width="min(420px, calc(100vw - 32px))" alignCenter draggable appendToBody destroyOnClose>
    <div class="nodrag nopan nowheel" @pointerdown.stop @mousedown.stop @dblclick.stop @keydown.stop>
      <mediaFileInfo v-if="visible" v-bind="$props" />
    </div>
    <template v-if="mediaType === 'video'" #footer><el-button @click="visible = false">关闭</el-button></template>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { ElButton, ElDialog } from "element-plus";
import { IconInfoCircle } from "@tabler/icons-vue";
import type { NodeMediaValue } from "@toonflow/nodes-scaffold/values";
import mediaFileInfo from "./mediaFileInfo.vue";

defineProps<{ mediaType: "image" | "video"; file: NodeMediaValue; src: string; playerVersion?: string | File; playerDuration?: number; playerDurationPreview?: boolean; previewSourceVersion?: string }>();
const opened = ref(false);
const visible = ref(false);
const dialog = ref<InstanceType<typeof ElDialog>>();
const dialogTransition = { name: "mediaDetailsFade" };

function openDetails() {
  opened.value = true;
  dialog.value?.resetPosition();
  visible.value = true;
}
</script>

<style scoped>
:global(.mediaDetailsFade-enter-active),
:global(.mediaDetailsFade-leave-active) { transition: opacity var(--el-transition-duration); }
:global(.mediaDetailsFade-enter-from),
:global(.mediaDetailsFade-leave-to) { opacity: 0; }
</style>
