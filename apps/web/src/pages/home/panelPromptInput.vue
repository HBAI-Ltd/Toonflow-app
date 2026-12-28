<template>
  <promptInput embedded :modelValue="model" :references="references" :referenceOptions="options"
    :ariaLabel="ariaLabel" :placeholder="placeholder" :disabled="disabled" @update:modelValue="update" @blur="emit('blur')" />
</template>

<script setup lang="ts">
import { computed, shallowRef, watch } from "vue";
import promptInput from "@toonflow/node-shared/promptInput";
import { getPromptText } from "@toonflow/node-shared/promptText";
import type { PanelPromptInputProps, PanelPromptPart } from "@toonflow/panel-scaffold/runtime";

type PromptModel = NonNullable<InstanceType<typeof promptInput>["$props"]["modelValue"]>;
const props = defineProps<Omit<PanelPromptInputProps, "onBlur" | "onUpdate:modelValue">>();
const emit = defineEmits<{ "update:modelValue": [parts: PanelPromptPart[]]; blur: [] }>();
const references = computed(() => props.references.map(item => ({ ...item, value: "@" + item.name })));
// 分类内保留暂不可选的素材，避免到达引用上限时整个分类消失。失效的历史引用只在正文中展示。
const options = computed(() => references.value.filter(item => !item.unavailable || item.category));
const model = shallowRef<PromptModel>([]);

// 面板只提供文本和引用 ID，名称、缩略图和标签结构由共享编辑器按当前参考重新生成。
function toModel(parts: PanelPromptPart[]): PromptModel {
  const rows: PromptModel = [[]];
  for (const part of parts) {
    if (typeof part === "string") {
      for (const [index, text] of part.split(/\r?\n/).entries()) {
        if (index) rows.push([]);
        rows.at(-1)!.push({ type: "Write", text });
      }
    } else {
      const tag = document.createElement("span");
      tag.className = "imageReference";
      tag.dataset.referenceId = part.referenceId;
      rows.at(-1)!.push({ type: "Custom", html: tag.outerHTML });
    }
  }
  return rows;
}

function toParts(rows: PromptModel) {
  const parts: PanelPromptPart[] = [];
  let text = "";
  for (const [index, row] of rows.entries()) {
    if (index) text += "\n";
    for (const tag of row) {
      if (tag.type === "Write") {
        text += tag.text;
        continue;
      }
      const plain = getPromptText([[tag]], id => {
        if (text) parts.push(text);
        text = "";
        parts.push({ referenceId: id });
        return "";
      });
      text += plain;
    }
  }
  if (text) parts.push(text);
  return parts;
}

watch(() => props.modelValue, value => {
  if (JSON.stringify(value) !== JSON.stringify(toParts(model.value))) model.value = toModel(value);
}, { immediate: true });

function update(value: PromptModel) {
  model.value = value;
  const parts = toParts(value);
  if (JSON.stringify(parts) !== JSON.stringify(props.modelValue)) emit("update:modelValue", parts);
}
</script>
