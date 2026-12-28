<template>
  <div class="clipPrompt" :class="{ inline }">
    <promptInput v-model="draft" :references="references" :disabled="disabled ?? ctx.busy"
      ariaLabel="分镜提示词" placeholder="输入提示词，按 @ 引用素材" @blur="onBlur" />
    <small v-if="ids.size >= referenceLimit" role="status">已达 {{ referenceLimit }} 项引用上限，可重复使用已引用的素材</small>
  </div>
</template>

<script setup lang="ts">
import { computed, shallowRef, watch } from "vue";
import { usePanel, type PanelPromptPart } from "@toonflow/panel-scaffold/runtime";
import { promptParts, referenceLimit } from "./mentions";
import type { StudioContext } from "./studioTypes";
import { usePromptReferences } from "./usePromptReferences";

const props = withDefaults(defineProps<{ ctx: StudioContext; prompt: string; initialDraft?: PanelPromptPart[]; inline?: boolean; disabled?: boolean }>(), {
  disabled: undefined,
});
const emit = defineEmits<{ save: [prompt: string] }>();
const { promptInput } = usePanel().components;
const source = computed(() => {
  const parts = promptParts(props.prompt);
  // 最后一个段落的结束标记不占用额外的编辑行。
  const last = parts.at(-1);
  if (typeof last === "string" && last.endsWith("\n")) {
    parts.pop();
    if (last.length > 1) parts.push(last.slice(0, -1));
  }
  return parts;
});
const draft = shallowRef<PanelPromptPart[]>(props.initialDraft ?? source.value);
const ids = computed<Set<string>>(previous => {
  const next = new Set(draft.value.flatMap(item => typeof item === "string" ? [] : [item.referenceId]));
  // 仅修改正文时保持候选列表不变，避免打断输入法或重置搜索菜单。
  return previous?.size === next.size && [...next].every(id => previous.has(id)) ? previous : next;
});
const references = usePromptReferences(ids);

watch(source, (value, previous) => {
  // 失焦保存会整理首尾空行。确认当前草稿已写回后跟随资产替换，同时保留写入期间继续输入的内容。
  if (!props.inline || JSON.stringify(draft.value) === JSON.stringify(previous) || read() === props.prompt) draft.value = value;
});

function readDraft() {
  return JSON.stringify(draft.value) === JSON.stringify(source.value) ? undefined : draft.value;
}

function read() {
  if (!readDraft()) return props.prompt;
  const body = draft.value.map(part => {
    if (typeof part === "string") return part.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    return "<m id='" + part.referenceId.replaceAll("&", "&amp;").replaceAll("'", "&#39;").replaceAll("<", "&lt;") + "'></m>";
  }).join("").trim();
  return body ? "<p>" + body.replaceAll("\n", "</p><p>") + "</p>" : "";
}

function onBlur() {
  if (!props.inline || (props.disabled ?? props.ctx.busy)) return;
  const prompt = read();
  if (prompt !== props.prompt) emit("save", prompt);
  else if (readDraft()) draft.value = source.value;
}
defineExpose({ read, readDraft });
</script>

<style scoped lang="scss">
.clipPrompt {
  display: flex; flex-direction: column; flex: 1; width: 100%; min-width: 0; min-height: 0; overflow: hidden;
  small { flex: none; padding: 4px 10px; font-size: 12px; line-height: 1.5; color: var(--el-text-color-secondary); }
  &:not(.inline) {
    border: 1px solid var(--el-border-color-lighter); border-radius: var(--ui-radius);
    background: var(--el-fill-color-lighter);
    &:hover { border-color: var(--el-border-color); }
    &:focus-within { border-color: var(--el-color-primary); }
  }
}
</style>
