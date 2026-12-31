<template>
  <mediaSizePicker v-model:size="size" v-model:ratio="ratio" label="图片" :suffix="translate('1张')" :sizes="sizes" :ratios="ratios" :disabled="disabled" :adjustment="adjustment">
    <modelForm v-model="other" :rules="model?.rules" :disabled="disabled" />
  </mediaSizePicker>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import type { NodeMediaModel } from "@toonflow/nodes-scaffold/runtime";
import mediaSizePicker from "./mediaSizePicker.vue";
import modelForm from "./modelForm.vue";

defineProps<{ sizes: string[]; ratios: string[]; model?: NodeMediaModel; disabled?: boolean; adjustment?: string }>();
const size = defineModel<string>("size", { required: true });
const ratio = defineModel<string>("ratio", { required: true });
const other = defineModel<Record<string, unknown>>("other", { required: true });
</script>
