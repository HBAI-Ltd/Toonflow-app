<template>
  <div class="editorBody">
    <div class="scriptEditor">
      <div ref="mirror" aria-hidden="true" class="mirror"><template v-for="(part, index) in parts" :key="index"><mark v-if="part.marked">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template>{{ '\n' }}</div>
      <textarea ref="input" :value="content" :disabled="disabled" :aria-label="label" spellcheck="false"
        @input="update" @select="select" @click="select" @keyup="select" @scroll="scroll" />
    </div>
    <div v-if="!disabled && (selected || replacing || highlight)" class="replaceBar" @keydown.esc.stop="reset">
      <el-button v-if="highlight" text type="danger" @click="undo(highlight)">取消高光</el-button>
      <template v-else-if="replacing">
        <el-input ref="replaceInput" v-model="replacement" aria-label="替换为" @keydown.enter.prevent="replace" />
        <el-button type="primary" :disabled="!replacement.trim()" @click="replace">确定</el-button>
        <el-button @click="reset">取消</el-button>
      </template>
      <el-button v-else type="primary" text title="替换本集所有相同的原文" @click="start">全局替换</el-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { ElButton, ElInput } from "element-plus";

defineProps<{ disabled?: boolean; label: string }>();
const content = defineModel<string>({ required: true });
const input = ref<HTMLTextAreaElement>();
const mirror = ref<HTMLDivElement>();
const selected = ref("");
const replacement = ref("");
const replacing = ref(false);
const replaceInput = ref<InstanceType<typeof ElInput>>();
type Change = { start: number; end: number; original: string };
const changes = ref<Change[]>([]);
const highlight = ref<Change>();

const parts = computed(() => {
  const result: { text: string; marked: boolean }[] = [];
  let start = 0;
  for (const change of changes.value) {
    result.push({ text: content.value.slice(start, change.start), marked: false });
    result.push({ text: content.value.slice(change.start, change.end), marked: true });
    start = change.end;
  }
  result.push({ text: content.value.slice(start), marked: false });
  return result;
});

function scroll() {
  if (mirror.value && input.value) mirror.value.scrollTop = input.value.scrollTop;
}

function reset() {
  selected.value = replacement.value = "";
  replacing.value = false;
  highlight.value = undefined;
}

function select() {
  const el = input.value;
  if (!el) return;
  reset();
  const { selectionStart: start, selectionEnd: end } = el;
  if (start === end) highlight.value = changes.value.find(item => start >= item.start && start < item.end);
  else if (el.value.slice(start, end).trim()) selected.value = el.value.slice(start, end);
}

function update() {
  const value = input.value!.value;
  const before = content.value;
  let start = 0;
  while (start < before.length && before[start] === value[start]) start++;
  let end = before.length;
  const delta = value.length - before.length;
  while (end > start && end + delta > start && before[end - 1] === value[end + delta - 1]) end--;
  // 手工修改后，只撤销与编辑范围相交的标记。
  changes.value = changes.value.filter(item => item.end <= start || item.start >= end);
  for (const item of changes.value) {
    if (item.start >= end) { item.start += delta; item.end += delta; }
  }
  content.value = value;
  reset();
  void nextTick(scroll);
}

async function start() {
  replacing.value = true;
  await nextTick();
  replaceInput.value?.focus();
}

function replace() {
  const original = selected.value;
  const text = replacement.value.trim();
  if (!original || !text) return;
  const source = content.value;
  const next: Change[] = [];
  let pos = 0;
  let offset = 0;
  let marker = 0;
  for (let index = source.indexOf(original); index >= 0; index = source.indexOf(original, pos)) {
    while (marker < changes.value.length && changes.value[marker].start < index + original.length) {
      const item = changes.value[marker++];
      if (item.end <= index) next.push({ ...item, start: item.start + offset, end: item.end + offset });
    }
    next.push({ start: index + offset, end: index + offset + text.length, original });
    pos = index + original.length;
    offset += text.length - original.length;
  }
  for (const item of changes.value.slice(marker)) next.push({ ...item, start: item.start + offset, end: item.end + offset });
  changes.value = next;
  content.value = source.split(original).join(text);
  reset();
  void nextTick(scroll);
}

function undo(target: Change) {
  const source = content.value;
  let value = "";
  let pos = 0;
  const next: Change[] = [];
  for (const item of changes.value) {
    value += source.slice(pos, item.start);
    if (item.original === target.original) value += item.original;
    else {
      next.push({ ...item, start: value.length, end: value.length + item.end - item.start });
      value += source.slice(item.start, item.end);
    }
    pos = item.end;
  }
  content.value = value + source.slice(pos);
  changes.value = next;
  reset();
  void nextTick(scroll);
}


watch(content, () => {
  if (input.value && content.value !== input.value.value) {
    reset();
    void nextTick(scroll);
  }
});
</script>

<style scoped lang="scss">
.editorBody {
  container-type: inline-size;
  height: max(144px, min(65dvh, calc(var(--appContentHeight, 100dvh) - 256px)));
  display: flex; flex-direction: column; gap: 8px;
  .scriptEditor {
    position: relative;
    flex: 1; min-height: 96px;
    border-radius: var(--ui-radius);
    background: var(--el-fill-color-lighter);
    textarea, .mirror {
      margin: 0; padding: 14px; position: absolute; inset: 0;
      box-sizing: border-box; width: 100%; height: 100%;
      border: 1px solid transparent; border-radius: inherit;
      white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; font-size: 14px; line-height: 1.7;
      overflow-y: scroll;
    }
    textarea {
      resize: none; background: transparent; color: var(--el-text-color-primary);
      border-color: var(--el-border-color-lighter);
      &:enabled:hover:not(:focus) { border-color: var(--el-border-color-hover); }
      &:focus { outline: 0; border-color: var(--el-color-primary); }
      &:disabled { cursor: not-allowed; color: var(--el-text-color-secondary); }
    }
    .mirror {
      pointer-events: none; color: transparent;
      mark { background: var(--el-color-warning-light-7); color: transparent; }
    }
  }
  .replaceBar {
    display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
    .el-input { flex: 1; min-width: 0; }
    .el-button { margin: 0; }
    @container (max-width: 268px) {
      .el-input { flex-basis: 100%; }
    }
  }
}
</style>
