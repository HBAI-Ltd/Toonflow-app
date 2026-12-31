<template>
  <vue-draggable
    v-model="items"
    class="referenceList"
    aria-label="输入引用"
    :animation="180"
    direction="horizontal"
    ghostClass="referenceGhost"
    filter=".removeButton, .swapButton"
    :preventOnFilter="false">
    <div v-for="(item, index) in items" :key="JSON.stringify([item.source, item.sourceHandle])" class="referenceEntry">
      <referenceCard
        :item="item"
        :index="index + 1"
        :frame="frames?.[index]"
        tabindex="0"
        aria-keyshortcuts="Alt+Enter Alt+ArrowLeft Alt+ArrowRight"
        @keydown.alt.left.stop.prevent="moveReference(index, index - 1)"
        @keydown.alt.right.stop.prevent="moveReference(index, index + 1)"
        @preview="url => emit('preview', item, url)"
        @remove="emit('remove', item)" />
      <button v-if="frames?.[index] === 'firstFrame' && frames.includes('lastFrame')" type="button"
        class="swapButton nodrag nopan" title="交换首尾帧" aria-label="交换首尾帧" :disabled="swapDisabled"
        @pointerdown.stop @mousedown.stop @dblclick.stop @click.stop="swapFrames($event, index)">
        <icon-switch-horizontal :size="16" aria-hidden="true" />
      </button>
    </div>
  </vue-draggable>
</template>

<script setup lang="ts">
import { nextTick } from "vue";
import { IconSwitchHorizontal } from "@tabler/icons-vue";
import { VueDraggable } from "vue-draggable-plus";
import type { NodeInputValue } from "@toonflow/nodes-scaffold/values";
import referenceCard from "./referenceCard.vue";

const props = defineProps<{ frames?: ("firstFrame" | "lastFrame" | undefined)[]; swapDisabled?: boolean }>();
const items = defineModel<NodeInputValue[]>({ required: true });
const emit = defineEmits<{ remove: [item: NodeInputValue]; preview: [item: NodeInputValue, url: string] }>();

async function swapFrames(event: MouseEvent, first: number) {
  const last = props.frames?.indexOf("lastFrame") ?? -1;
  if (props.swapDisabled || last < 0 || props.frames?.[first] !== "firstFrame") return;
  const next = [...items.value];
  if (next[first]?.dataType !== "IMAGE" || next[last]?.dataType !== "IMAGE") return;
  const list = (event.currentTarget as HTMLElement).closest(".referenceList");
  [next[first], next[last]] = [next[last], next[first]];
  items.value = next;
  await nextTick();
  if (!event.detail) list?.querySelector<HTMLButtonElement>(".swapButton")?.focus({ preventScroll: true });
}

function moveReference(from: number, index: number) {
  const item = items.value[from];
  if (!item || from === index || index < 0 || index >= items.value.length) return;
  const next = [...items.value];
  next.splice(from, 1);
  next.splice(index, 0, item);
  items.value = next;
}
</script>

<style scoped lang="scss">
.referenceList {
  display: flex;
  flex: 1;
  gap: 8px;
  min-width: 0;
  min-height: 48px;
  overflow-x: auto;

  .referenceEntry {
    display: flex;
    align-items: center;
    gap: 8px;

    &.referenceGhost { opacity: 0.35; }

    .swapButton {
      display: grid;
      place-items: center;
      width: 28px;
      height: 32px;
      padding: 0;
      border: 0;
      border-radius: var(--el-border-radius-base);
      background: transparent;
      color: var(--el-text-color-regular);
      cursor: pointer;

      &:enabled:is(:hover, :focus-visible) {
        background: var(--el-fill-color);
        color: var(--el-text-color-primary);
      }
      &:disabled { cursor: not-allowed; opacity: 0.5; }
    }
  }
}
</style>
